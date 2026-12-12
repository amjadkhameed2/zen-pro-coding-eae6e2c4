// src/lib/rcm/guards/universal-cms-rules.guard.ts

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

    // 1. UNIVERSAL HCPCS TERMINATION & AUTO-REPLACEMENT (via `hcpcs_codes`)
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
            // Search Turso for an ACTIVE code with the exact same description
            const activeMatch = await turso.execute({
              sql: `SELECT hcpcs, long_description FROM hcpcs_codes 
                    WHERE (long_description = ? OR short_description = ?) 
                      AND (term_date IS NULL OR term_date = '' OR term_date >= ?) 
                    LIMIT 1`,
              args: [String(row.long_description || ""), String(row.short_description || ""), dosCompact],
            });
            if ((activeMatch.rows ?? []).length > 0) {
              const oldHcpcs = proc.hcpcs;
              proc.hcpcs = String(activeMatch.rows[0].hcpcs);
              proc.description = String(activeMatch.rows[0].long_description || proc.description);
              corrections.push({
                line: proc.line_number,
                code: proc.hcpcs,
                before: oldHcpcs,
                after: proc.hcpcs,
                rule_ref: "CMS HCPCS Active Date Rule",
                reason: `Auto-replaced terminated HCPCS ${oldHcpcs} (ended ${termDate}) with active code ${proc.hcpcs}.`,
              });
            } else {
              blockingIssues.push(`Terminated HCPCS ${proc.hcpcs} (ended ${termDate}) has no active exact match.`);
            }
          }
        }
      } catch { /* safe fallback */ }
    }

    // 2. UNIVERSAL CPT STATUS & DESCRIPTION-DRIVEN TIME/ROUTE RULES (via `cpt_codes`)
    if (proc.cpt) {
      try {
        const cRes = await turso.execute({
          sql: `SELECT hcpcs, description, status_code, glob_days FROM cpt_codes WHERE hcpcs = ? AND (mod IS NULL OR mod = '') LIMIT 1`,
          args: [proc.cpt],
        });
        if ((cRes.rows ?? []).length > 0) {
          const cRow = cRes.rows[0];
          const status = String(cRow.status_code || "").trim();
          const officialDesc = String(cRow.description || "").toLowerCase();

          // A. Deleted / Invalid Medicare Status Check
          if (status === "D" || status === "I") {
            blockingIssues.push(`CPT ${proc.cpt} has CMS status '${status}' (Deleted/Invalid for Medicare).`);
          }

          // B. Dynamic Route/Time Check: Description says "intravenous push" (<=15m) vs Note documents >15m infusion
          const quoteLower = String(proc.evidence_quote || "").toLowerCase();
          const minMatch = quoteLower.match(/\b(\d+)\s*minutes?\b/);
          const documentedMins = minMatch ? parseInt(minMatch[1], 10) : 0;

          if (officialDesc.includes("intravenous push") && (documentedMins > 15 || normSource.includes("infused intravenously"))) {
            const isSequential = officialDesc.includes("each additional");
            const targetPattern = isSequential
              ? "%intravenous infusion%each additional sequential%"
              : "%intravenous infusion%initial, up to 1 hour%";

            const infMatch = await turso.execute({
              sql: `SELECT hcpcs, description FROM cpt_codes WHERE LOWER(description) LIKE ? AND (mod IS NULL OR mod = '') LIMIT 1`,
              args: [targetPattern],
            });
            if ((infMatch.rows ?? []).length > 0) {
              const oldCpt = proc.cpt;
              proc.cpt = String(infMatch.rows[0].hcpcs);
              proc.description = String(infMatch.rows[0].description);
              corrections.push({
                line: proc.line_number,
                code: proc.cpt,
                before: oldCpt,
                after: proc.cpt,
                rule_ref: "CPT Drug Administration Time Rule (>15 min = Infusion)",
                reason: `Upgraded IV push ${oldCpt} to IV infusion ${proc.cpt} based on documented infusion duration.`,
              });
            }
          }

          // C. Dynamic Hydration Minimum Time Check (>30 mins required for standalone/sequential hydration)
          if (officialDesc.includes("hydration") && documentedMins > 0 && documentedMins <= 30) {
            blockingIssues.push(
              `CPT ${proc.cpt} (${cRow.description}): Documented hydration is ${documentedMins} mins; CPT requires 31+ minutes to bill hydration.`
            );
          }
        }
      } catch { /* safe fallback */ }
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
    } catch { /* safe fallback */ }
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
            blockingIssues.push(`NCCI PTP Conflict (Indicator 0): ${col2Code} is permanently bundled into ${ptpRes.rows[0].column_1} and cannot be unbundled.`);
          } else if (modInd === "1" && !hasUnbundleMod) {
            blockingIssues.push(`NCCI PTP Conflict (Indicator 1): ${col2Code} bundles into ${ptpRes.rows[0].column_1}; requires distinct modifier (59/XE/XS/XP/XU/25) if clinically distinct.`);
          }
        }
      } catch { /* safe fallback */ }
    }
  }
}
