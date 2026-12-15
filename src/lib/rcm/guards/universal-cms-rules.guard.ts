// src/lib/rcm/guards/universal-cms-rules.guard.ts
import { resolveCptByDescriptorAndSize } from "./turso-grounding";

export async function applyUniversalCmsRules(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  sourceNote: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  procedures: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  corrections: any[],
  blockingIssues: string[],
  dosIso?: string
) {
  if (!turso?.execute) return;
  const normSource = sourceNote.toLowerCase().replace(/\s+/g, " ");
  const dosCompact = String(dosIso || new Date().toISOString().slice(0, 10)).replace(/-/g, "");

  for (const proc of procedures) {
    const code = String(proc.cpt || proc.hcpcs || "").trim().toUpperCase();
    if (!code) continue;
    const units = Number(proc.units?.value ?? 1);

    // 1. UNIVERSAL HCPCS TERMINATION & FUZZY-INGREDIENT AUTO-REPLACEMENT (via `hcpcs_codes`)
    if (proc.hcpcs) {
      try {
        const hRes = await turso.execute({
          sql: `SELECT hcpcs, short_description, long_description, term_date FROM hcpcs_codes WHERE hcpcs = ? LIMIT 1`,
          args: [proc.hcpcs],
        });
        if ((hRes.rows ?? []).length > 0) {
          const row = hRes.rows[0];
          const termDate = String(row.term_date || "").trim();
          if (termDate && termDate < dosCompact) {
            const longDesc = String(row.long_description || "");
            const shortDesc = String(row.short_description || "");
            const drugPrefix = longDesc.split(/\s+/).slice(0, 2).join(" ");

            const activeMatch = await turso.execute({
              sql: `SELECT hcpcs, long_description FROM hcpcs_codes 
                    WHERE (long_description = ? OR short_description = ? OR (LENGTH(?) >= 12 AND long_description LIKE ?))
                      AND (term_date IS NULL OR term_date = '' OR term_date >= ?)
                    ORDER BY hcpcs DESC
                    LIMIT 1`,
              args: [longDesc, shortDesc, drugPrefix, `${drugPrefix}%`, dosCompact],
            });
            if ((activeMatch.rows ?? []).length > 0) {
              const oldHcpcs = proc.hcpcs;
              proc.hcpcs = String(activeMatch.rows[0].hcpcs);
              if (proc.cpt === oldHcpcs) proc.cpt = proc.hcpcs;
              proc.description = String(activeMatch.rows[0].long_description || proc.description);
              corrections.push({
                line: proc.line_number,
                code: proc.hcpcs,
                before: oldHcpcs,
                after: proc.hcpcs,
                rule_ref: "CMS HCPCS Active Date Rule",
                reason: `Auto-replaced terminated HCPCS ${oldHcpcs} (ended ${termDate}) with active code ${proc.hcpcs}.`,
                applied_by: "RuleEngine",
                timestamp: new Date().toISOString(),
              });
            } else {
              blockingIssues.push(`Terminated HCPCS ${proc.hcpcs} (ended ${termDate}) has no active match in CMS HCPCS file.`);
            }
          }
        }
      } catch {
        // Safe fallback
      }
    }

    // 2. UNIVERSAL CPT STATUS & DESCRIPTOR-DRIVEN RULES (via `cpt_codes`)
    if (proc.cpt && !proc.hcpcs) {
      try {
        const cRes = await turso.execute({
          sql: `SELECT hcpcs, description, status_code, glob_days, mult_proc FROM cpt_codes WHERE hcpcs = ? AND (mod IS NULL OR mod = '') LIMIT 1`,
          args: [proc.cpt],
        });
        if ((cRes.rows ?? []).length > 0) {
          const cRow = cRes.rows[0];
          const status = String(cRow.status_code || "").trim();
          const officialDesc = String(cRow.description || "").toLowerCase();
          const multProc = String(cRow.mult_proc || "").trim();

          if (status === "D" || status === "I") {
            blockingIssues.push(`CPT ${proc.cpt} has CMS status '${status}' (Deleted/Invalid for Medicare).`);
          }

          // General CMS PFS `mult_proc` Indicator Guard:
          // CMS PFS mult_proc === '0' means NO multiple procedure reduction applies (e.g., vaccines, E/M, add-ons).
          if (multProc === "0" && Array.isArray(proc.modifiers)) {
            const had51 = proc.modifiers.some((m: any) => String(m.code) === "51");
            if (had51) {
              proc.modifiers = proc.modifiers.filter((m: any) => String(m.code) !== "51");
              corrections.push({
                line: proc.line_number,
                code: proc.cpt,
                before: `${proc.cpt}-51`,
                after: proc.cpt,
                rule_ref: "CMS PFS Multiple Procedure Indicator (mult_proc = 0)",
                reason: `Removed Modifier 51 from ${proc.cpt} because CMS PFS indicator mult_proc=0 prohibits multiple-procedure reduction.`,
                applied_by: "RuleEngine",
                timestamp: new Date().toISOString(),
              });
            }
          }

          const quoteLower = String(proc.evidence_quote || "").toLowerCase();

          // 2a. General Wound Repair Descriptor & Size-Range Verification against Turso `cpt_codes`
          if (officialDesc.includes("repair of")) {
            const isSimpleDoc =
              /\bsimple\b/.test(quoteLower) ||
              (/\bsimple\s+repair\b/.test(normSource) && !/\b(deep\s+layer|fascia|muscle\s+closure|subcutaneous\s+sutures)\b/.test(normSource));
            const isFaceSite = /\b(face|forehead|eyebrow|eyelid|cheek|chin|nose|nasal|lip|ear|mucous\s+membrane)\b/.test(quoteLower);
            const sizeMatch = /(\d+(?:\.\d+)?)\s*cm\b/.exec(quoteLower);
            const sizeCm = sizeMatch ? parseFloat(sizeMatch[1]!) : null;

            const complexityKw = isSimpleDoc ? "simple repair" : officialDesc.includes("complex") ? "complex repair" : "intermediate repair";
            const siteKw = isFaceSite ? "face" : "extremities";

            const dbMatch = await resolveCptByDescriptorAndSize(turso, {
              requiredKeywords: [complexityKw, siteKw],
              sizeCm,
            });

            if (dbMatch && dbMatch.hcpcs !== proc.cpt) {
              const oldCpt = proc.cpt;
              proc.cpt = dbMatch.hcpcs;
              proc.description = dbMatch.description;
              corrections.push({
                line: proc.line_number,
                code: proc.cpt,
                before: oldCpt,
                after: proc.cpt,
                rule_ref: "CMS CPT Official Descriptor & Size-Range Match",
                reason: `Matched documented "${complexityKw}" (${siteKw}${sizeCm ? `, ${sizeCm} cm` : ""}) in Turso cpt_codes: replaced ${oldCpt} with ${proc.cpt}.`,
                applied_by: "RuleEngine",
                timestamp: new Date().toISOString(),
              });
            }
          }

          // 2b. General Vaccine Product Descriptor Verification (e.g. Tdap vs Td by official CMS descriptor)
          if (officialDesc.includes("toxoids") || officialDesc.includes("vaccine")) {
            const mentionsTdap = /\btdap\b|acellular\s+pertussis/.test(normSource);
            if (mentionsTdap && !officialDesc.includes("acellular pertussis")) {
              const tdapMatch = await resolveCptByDescriptorAndSize(turso, {
                requiredKeywords: ["tetanus", "diphtheria", "acellular pertussis"],
                excludedKeywords: ["inactivated poliovirus", "hepatitis", "haemophilus"],
              });
              if (tdapMatch && tdapMatch.hcpcs !== proc.cpt) {
                const oldCpt = proc.cpt;
                proc.cpt = tdapMatch.hcpcs;
                proc.description = tdapMatch.description;
                corrections.push({
                  line: proc.line_number,
                  code: proc.cpt,
                  before: oldCpt,
                  after: proc.cpt,
                  rule_ref: "CMS CPT Vaccine Product Descriptor Match",
                  reason: `Matched documented Tdap ("acellular pertussis") in Turso cpt_codes: replaced ${oldCpt} with ${proc.cpt}.`,
                  applied_by: "RuleEngine",
                  timestamp: new Date().toISOString(),
                });
              }
            }
          }

          // 2c. Dynamic Duration Parser (minutes or start/stop clock time)
          const minMatch = quoteLower.match(/\b(\d+)\s*minutes?\b/);
          const timeRangeMatch = quoteLower.match(/(\d{1,2}):(\d{2})\s*(?:am|pm)?\s*to\s*(\d{1,2}):(\d{2})\s*(?:am|pm)?/i);
          let documentedMins = minMatch ? parseInt(minMatch[1] ?? "0", 10) : 0;

          if (!documentedMins && timeRangeMatch) {
            const startMins = parseInt(timeRangeMatch[1] ?? "0", 10) * 60 + parseInt(timeRangeMatch[2] ?? "0", 10);
            const endMins = parseInt(timeRangeMatch[3] ?? "0", 10) * 60 + parseInt(timeRangeMatch[4] ?? "0", 10);
            if (endMins > startMins) documentedMins = endMins - startMins;
          }

          // General IV Push -> IV Infusion Upgrade (>15 mins documented)
          const isPushCode = officialDesc.includes("iv push") || officialDesc.includes("intravenous push");
          if (isPushCode && (documentedMins > 15 || quoteLower.includes("infused intravenously"))) {
            const claimAlreadyHasInitialInfusion = procedures.some(
              (other: any) =>
                other !== proc &&
                String(other.description || "").toLowerCase().includes("infusion") &&
                String(other.description || "").toLowerCase().includes("initial") &&
                !String(other.description || "").toLowerCase().includes("hydration")
            );

            const isSequential =
              officialDesc.includes("each additional") ||
              officialDesc.includes("addl") ||
              claimAlreadyHasInitialInfusion;

            const isChemo = officialDesc.includes("chemo");
            const chemoFilter = isChemo
              ? "AND LOWER(description) LIKE '%chemo%'"
              : "AND LOWER(description) NOT LIKE '%chemo%'";
            const targetPattern = isSequential ? "%iv infusion%sequential%" : "%iv infusion%initial%";
            const altPattern = isSequential ? "%intravenous infusion%sequential%" : "%intravenous infusion%initial%";

            const infMatch = await turso.execute({
              sql: `SELECT hcpcs, description FROM cpt_codes 
                    WHERE (LOWER(description) LIKE ? OR LOWER(description) LIKE ?) 
                      ${chemoFilter} 
                      AND (mod IS NULL OR mod = '') 
                    LIMIT 1`,
              args: [targetPattern, altPattern],
            });
            if ((infMatch.rows ?? []).length > 0) {
              const oldCpt = proc.cpt;
              proc.cpt = String(infMatch.rows[0].hcpcs);
              proc.description = String(infMatch.rows[0].description);
              proc.modifiers = (proc.modifiers || []).filter((m: any) => m.code !== "XU");
              corrections.push({
                line: proc.line_number,
                code: proc.cpt,
                before: oldCpt,
                after: proc.cpt,
                rule_ref: "CPT Drug Administration Hierarchy (>15 min = Infusion)",
                reason: `Upgraded IV push ${oldCpt} to ${isSequential ? "sequential" : "initial"} IV infusion ${proc.cpt} (${documentedMins || ">15"} mins documented).`,
                applied_by: "RuleEngine",
                timestamp: new Date().toISOString(),
              });
            }
          }

          // Dynamic Hydration Minimum Time Check (>30 mins required)
          if (officialDesc.includes("hydration") && documentedMins > 0 && documentedMins <= 30) {
            blockingIssues.push(
              `CPT ${proc.cpt} (${cRow.description}): Documented hydration is ${documentedMins} mins; CPT requires 31+ minutes to bill hydration.`
            );
          }
        }
      } catch {
        // Safe fallback
      }
    }

    // 3. UNIVERSAL MUE UNIT LIMIT CHECK (via `ncci_mue_limits`)
    const activeCode = String(proc.cpt || proc.hcpcs || "").trim();
    try {
      const mueRes = await turso.execute({
        sql: `SELECT mue_value, mai FROM ncci_mue_limits WHERE hcpcs = ? LIMIT 1`,
        args: [activeCode],
      });
      if ((mueRes.rows ?? []).length > 0) {
        const maxUnits = Number(mueRes.rows[0].mue_value || 0);
        if (maxUnits > 0 && units > maxUnits) {
          blockingIssues.push(
            `MUE Violation on ${activeCode}: Billed ${units} units, but CMS MUE daily limit is ${maxUnits}.`
          );
        }
      }
    } catch {
      // Safe fallback
    }
  }

  // 4. UNIVERSAL NCCI PTP PAIRWISE BUNDLING CHECK (via `ncci_ptp_edits`)
  const activeCodes = procedures.map((p: any) => String(p.cpt || p.hcpcs || "").trim()).filter(Boolean);
  for (let i = 0; i < activeCodes.length; i++) {
    for (let j = i + 1; j < activeCodes.length; j++) {
      const c1 = activeCodes[i];
      const c2 = activeCodes[j];
      try {
        const ptpRes = await turso.execute({
          sql: `SELECT column_1, column_2, modifier_ind FROM ncci_ptp_edits 
                WHERE ((column_1 = ? AND column_2 = ?) OR (column_1 = ? AND column_2 = ?))
                  AND (deletion_date IS NULL OR deletion_date = '' OR deletion_date > ?)
                LIMIT 1`,
          args: [c1, c2, c2, c1, dosCompact],
        });
        if ((ptpRes.rows ?? []).length > 0) {
          const modInd = String(ptpRes.rows[0].modifier_ind || "");
          const col2Code = String(ptpRes.rows[0].column_2 || "");
          const col2Proc = procedures.find((p: any) => (p.cpt || p.hcpcs) === col2Code);
          const hasUnbundleMod = (col2Proc?.modifiers || []).some((m: any) =>
            ["59", "XE", "XS", "XP", "XU", "25", "57"].includes(String(m.code))
          );

          if (modInd === "0") {
            blockingIssues.push(
              `NCCI PTP Conflict (Indicator 0): ${col2Code} is permanently bundled into ${ptpRes.rows[0].column_1} and cannot be unbundled.`
            );
          } else if (modInd === "1" && !hasUnbundleMod) {
            blockingIssues.push(
              `NCCI PTP Conflict (Indicator 1): ${col2Code} bundles into ${ptpRes.rows[0].column_1}; requires distinct modifier (59/XE/XS/XP/XU/25) if clinically distinct.`
            );
          }
        }
      } catch {
        // Safe fallback
      }
    }
  }
}
