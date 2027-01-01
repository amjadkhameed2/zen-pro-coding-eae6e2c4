// src/lib/rcm/guards/universal-cms-rules.guard.ts
import { resolveCptByDescriptorAndSize } from "./turso-grounding";
import { ncciMueTableForLine, ncciPtpTableForPos } from "../ncci-tables";

const FACE_ANATOMY_RE =
  /\b(face|facial|forehead|eyebrow|eyelid|cheek|chin|nose|nasal|lip|ear|auricle|mucous\s+membrane)\b/i;
const VACCINE_PRODUCT_RE = /^90(47[6-9]|[567]\d\d)$/;
const VACCINE_ADMIN_RE = /^(9046[01]|9047[1-4]|G000[89]|G0010)$/;

const VACCINE_KEYWORD_MAP: Array<{ pattern: RegExp; required: string[]; excluded?: string[] }> = [
  {
    pattern: /\btdap\b|tetanus.{0,20}diphtheria.{0,20}acellular\s+pertussis/i,
    required: ["tetanus", "diphtheria", "acellular pertussis"],
    excluded: ["inactivated poliovirus", "hepatitis", "haemophilus"],
  },
  {
    pattern: /\btd\b|tetanus.{0,20}diphtheria\s+toxoid/i,
    required: ["tetanus", "diphtheria toxoids"],
    excluded: ["pertussis"],
  },
  {
    pattern: /\b(influenza|flu\s+shot|flu\s+vaccine)\b/i,
    required: ["influenza virus vaccine"],
    excluded: ["pandemic"],
  },
  {
    pattern: /\b(pneumococcal|prevnar|pneumovax)\b/i,
    required: ["pneumococcal"],
  },
  {
    pattern: /\b(shingrix|zoster|shingles)\b/i,
    required: ["zoster"],
  },
  {
    pattern: /\bhepatitis\s*b\b|\bhep\s*b\b/i,
    required: ["hepatitis b vaccine"],
    excluded: ["hepatitis a"],
  },
  {
    pattern: /\bhepatitis\s*a\b|\bhep\s*a\b/i,
    required: ["hepatitis a vaccine"],
    excluded: ["hepatitis b"],
  },
  {
    pattern: /\bmmr\b|measles.{0,20}mumps.{0,20}rubella/i,
    required: ["measles", "mumps", "rubella"],
    excluded: ["varicella"],
  },
];

function normalizeIsoDate(raw: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return s;
}

/** Extracts and sums all wound lengths (in cm) on matching anatomical lines per AMA CPT Integumentary summation rules. */
function extractSummedWoundCm(
  sourceNote: string,
  siteWords: string[],
  fallbackText = "",
): number | null {
  const matchingLines = sourceNote
    .split(/\r?\n/)
    .filter(
      (l) =>
        siteWords.some((w) => l.toLowerCase().includes(w)) && /(\d+(?:\.\d+)?)\s*cm\b/i.test(l),
    );

  if (matchingLines.length > 0) {
    let total = 0;
    let count = 0;
    for (const line of matchingLines) {
      for (const m of line.matchAll(/(\d+(?:\.\d+)?)\s*cm\b/gi)) {
        const val = Number.parseFloat(m[1]!);
        if (!Number.isNaN(val) && val > 0) {
          total += val;
          count++;
        }
      }
    }
    if (count > 0) return Number(total.toFixed(2));
  }

  const fbMatch = /(\d+(?:\.\d+)?)\s*cm\b/i.exec(fallbackText);
  return fbMatch ? Number.parseFloat(fbMatch[1]!) : null;
}

export async function applyUniversalCmsRules(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  sourceNote: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  procedures: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  corrections: any[],
  blockingIssues: string[],
  dosIso?: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  diagnoses: any[] = [],
) {
  if (!turso?.execute) return;
  const normSource = sourceNote.toLowerCase().replace(/\s+/g, " ");
  const dosNormalized = normalizeIsoDate(dosIso || new Date().toISOString().slice(0, 10));

  // 0a. GENERAL DUPLICATE SAME-DAY PROCEDURE DEDUPLICATION
  const seenSingleCodes = new Set<string>();
  for (let idx = procedures.length - 1; idx >= 0; idx--) {
    const p = procedures[idx];
    const c = String(p?.cpt || p?.hcpcs || "")
      .trim()
      .toUpperCase();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mods = (Array.isArray(p?.modifiers) ? p.modifiers : []).map((m: any) =>
      String(m?.code || m).toUpperCase(),
    );
    const hasDistinctMod = mods.some((m: string) =>
      ["59", "76", "77", "XE", "XS", "XP", "XU", "RT", "LT"].includes(m),
    );
    if (c && !hasDistinctMod) {
      if (seenSingleCodes.has(c)) {
        procedures.splice(idx, 1);
        corrections.push({
          line: p.line_number ?? idx + 1,
          code: c,
          before: `${c} (duplicate line)`,
          after: "(removed duplicate)",
          rule_ref: "AMA CPT / CMS Duplicate Line Rule",
          reason: `Removed duplicate same-day line for ${c} without distinct anatomical or repeat-procedure modifier.`,
          applied_by: "RuleEngine",
          timestamp: new Date().toISOString(),
        });
      } else {
        seenSingleCodes.add(c);
      }
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  procedures.forEach((p: any, i: number) => {
    p.line_number = i + 1;
  });

  // 0b. GENERAL VACCINE vs. THERAPEUTIC INJECTION RULE (AMA CPT) & MISSING VACCINE/POINTER RECOVERY
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hasVaccineLine = procedures.some((p: any) =>
    VACCINE_PRODUCT_RE.test(String(p.cpt || p.hcpcs || "")),
  );
  if (hasVaccineLine) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let z23Idx = diagnoses.findIndex((d: any) => String(d.icd10_cm || "").toUpperCase() === "Z23");
    if (z23Idx === -1) {
      const vacQuote =
        String(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          procedures.find((p: any) => VACCINE_PRODUCT_RE.test(String(p.cpt || p.hcpcs || "")))
            ?.evidence_quote || "",
        ).trim() || "immunization";
      diagnoses.push({
        icd10_cm: "Z23",
        icd10_description: "Encounter for immunization",
        status: "active",
        evidence_quote: vacQuote,
        evidence_verified: true,
        confidence: "High",
        supports_medical_necessity: true,
      });
      z23Idx = diagnoses.length - 1;
    }
    const z23Ptr = z23Idx + 1;

    const ageMatch = /\b(\d{1,3})[- ]year[- ]old\b/i.exec(sourceNote);
    const age = ageMatch ? Number(ageMatch[1]) : 18;
    const adminKeywords =
      age <= 18 && /\bcounsel/i.test(normSource)
        ? ["immunization administration", "counseling"]
        : ["immunization administration", "1 vaccine"];
    const adminCpt = await resolveCptByDescriptorAndSize(turso, {
      requiredKeywords: adminKeywords,
      excludedKeywords: ["each additional", "intranasal", "oral"],
    });

    for (const proc of procedures) {
      const code = String(proc.cpt || proc.hcpcs || "");
      if (VACCINE_PRODUCT_RE.test(code)) {
        proc.cpt = code;
        proc.hcpcs = null;
        proc.dx_pointers = [z23Ptr];
      }
      if (VACCINE_ADMIN_RE.test(code)) {
        proc.cpt = code;
        proc.hcpcs = null;
        if (
          !Array.isArray(proc.dx_pointers) ||
          proc.dx_pointers.length === 0 ||
          !proc.dx_pointers.includes(z23Ptr)
        ) {
          proc.dx_pointers = [z23Ptr];
        }
      }
      if (code === "96372" && adminCpt) {
        proc.cpt = adminCpt.hcpcs;
        proc.hcpcs = null;
        proc.description = adminCpt.description;
        proc.dx_pointers = [z23Ptr];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        proc.modifiers = (proc.modifiers || []).filter((m: any) => String(m.code) !== "51");
        corrections.push({
          line: proc.line_number,
          code: adminCpt.hcpcs,
          before: "96372",
          after: adminCpt.hcpcs,
          rule_ref: "AMA CPT Immunization Administration vs. Therapeutic Injection (96372)",
          reason: `Replaced therapeutic injection 96372 with immunization administration ${adminCpt.hcpcs} from Turso cpt_codes and linked Z23.`,
          applied_by: "RuleEngine",
          timestamp: new Date().toISOString(),
        });
      }
    }
  } else if (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    diagnoses.some((d: any) =>
      String(d.icd10_cm || "")
        .toUpperCase()
        .startsWith("Z23"),
    ) &&
    /\b(administered|given|injected)\b/.test(normSource) &&
    /\b(tdap|vaccine|vaccination|immuni[sz]|flu|pneumococcal|prevnar|pneumovax|shingrix|zoster|hepatitis|mmr)\b/.test(
      normSource,
    )
  ) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const z23Idx = diagnoses.findIndex((d: any) =>
      String(d.icd10_cm || "")
        .toUpperCase()
        .startsWith("Z23"),
    );
    const z23Ptr = z23Idx + 1;
    const vacLine = sourceNote
      .split(/\r?\n/)
      .find(
        (l) =>
          /\b(tdap|vaccine|vaccination|immuni[sz]|flu|pneumococcal|prevnar|pneumovax|shingrix|zoster|hepatitis|mmr)\b/i.test(
            l,
          ) && /\b(administered|given|injected|im|intramuscular)\b/i.test(l),
      );
    const ageMatch = /\b(\d{1,3})[- ]year[- ]old\b/i.exec(sourceNote);
    const age = ageMatch ? Number(ageMatch[1]) : 18;

    const matchedSpec = VACCINE_KEYWORD_MAP.find((v) => v.pattern.test(normSource));
    const vacCpt = matchedSpec
      ? await resolveCptByDescriptorAndSize(turso, {
          requiredKeywords: matchedSpec.required,
          excludedKeywords: matchedSpec.excluded ?? [],
        })
      : null;

    const adminKeywords =
      age <= 18 && /\bcounsel/i.test(normSource)
        ? ["immunization administration", "counseling"]
        : ["immunization administration", "1 vaccine"];
    const adminCpt = await resolveCptByDescriptorAndSize(turso, {
      requiredKeywords: adminKeywords,
      excludedKeywords: ["each additional", "intranasal", "oral"],
    });

    const pos = String(procedures[0]?.place_of_service || "11");
    const quote = (vacLine ?? String(diagnoses[z23Idx]?.evidence_quote || "")).trim();

    if (vacCpt) {
      const lineNum = procedures.length + 1;
      procedures.push({
        cpt: vacCpt.hcpcs,
        hcpcs: null,
        units: {
          value: 1,
          source: "Immunization Plan",
          rationale: "Single vaccine dose administered",
        },
        modifiers: [],
        reasoning: "Vaccine product administered per clinical plan.",
        confidence: "High",
        source_ref: "Plan",
        description: vacCpt.description,
        dx_pointers: [z23Ptr],
        line_number: lineNum,
        evidence_quote: quote,
        place_of_service: pos,
        evidence_verified: true,
      });
      corrections.push({
        line: lineNum,
        code: vacCpt.hcpcs,
        before: "(missing vaccine)",
        after: vacCpt.hcpcs,
        rule_ref: "Coverage Invariant P2/P4 + CMS CPT Vaccine Descriptor Match",
        reason: `Auto-added ${vacCpt.hcpcs} from Turso cpt_codes for documented vaccine linked to Z23.`,
        applied_by: "RuleEngine",
        timestamp: new Date().toISOString(),
      });
    }

    if (adminCpt) {
      const lineNum = procedures.length + 1;
      procedures.push({
        cpt: adminCpt.hcpcs,
        hcpcs: null,
        units: {
          value: 1,
          source: "Immunization Plan",
          rationale: "Single vaccine administration",
        },
        modifiers: [],
        reasoning: "Vaccine administration code required alongside vaccine product.",
        confidence: "High",
        source_ref: "Plan",
        description: adminCpt.description,
        dx_pointers: [z23Ptr],
        line_number: lineNum,
        evidence_quote: quote,
        place_of_service: pos,
        evidence_verified: true,
      });
      corrections.push({
        line: lineNum,
        code: adminCpt.hcpcs,
        before: "(missing admin)",
        after: adminCpt.hcpcs,
        rule_ref: "CMS CPT Immunization Administration Rule",
        reason: `Auto-added ${adminCpt.hcpcs} from Turso cpt_codes for vaccine administration linked to Z23.`,
        applied_by: "RuleEngine",
        timestamp: new Date().toISOString(),
      });
    }
  }

  // 0c. GENERAL COVERAGE RECOVERY (Law 2)
  for (let dxIdx = 0; dxIdx < diagnoses.length; dxIdx++) {
    const dx = diagnoses[dxIdx];
    const dxCode = String(dx.icd10_cm || "").toUpperCase();
    const dxDesc = String(dx.icd10_description || "").toLowerCase();
    const dxQuote = String(dx.evidence_quote || "").toLowerCase();
    const oneBasedPtr = dxIdx + 1;

    const hasSupportingLine = procedures.some(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (p: any) =>
        Array.isArray(p.dx_pointers) &&
        p.dx_pointers.includes(oneBasedPtr) &&
        !/^99(2\d\d|[34]\d\d)$/.test(String(p.cpt || "")),
    );

    if (hasSupportingLine) continue;

    if (
      (dxDesc.includes("laceration") || dxDesc.includes("open wound")) &&
      /\b(repair|closure|sutur)\b/.test(normSource)
    ) {
      const isFace = FACE_ANATOMY_RE.test(`${dxDesc} ${dxQuote}`);
      const siteWords = isFace
        ? ["forehead", "face", "eyebrow", "eyelid", "cheek", "chin", "nose", "lip", "ear"]
        : [
            "forearm",
            "arm",
            "hand",
            "finger",
            "leg",
            "thigh",
            "foot",
            "toe",
            "scalp",
            "neck",
            "trunk",
          ];
      const matchingNoteLine =
        sourceNote
          .split(/\r?\n/)
          .find(
            (l) =>
              siteWords.some((w) => l.toLowerCase().includes(w)) &&
              /(\d+(?:\.\d+)?)\s*cm\b/i.test(l) &&
              /\b(repair|closure|suture)\b/i.test(l),
          ) ??
        sourceNote
          .split(/\r?\n/)
          .find(
            (l) =>
              siteWords.some((w) => l.toLowerCase().includes(w)) &&
              /(\d+(?:\.\d+)?)\s*cm\b/i.test(l),
          );

      const sizeCm = extractSummedWoundCm(sourceNote, siteWords, matchingNoteLine ?? dxQuote);
      const isSimple =
        /\bsimple\b/i.test(matchingNoteLine ?? normSource) &&
        !/\b(deep\s+layer|fascia|muscle\s+closure|subcutaneous\s+sutures)\b/.test(normSource);

      const complexityKw = isSimple ? "simple repair" : "intermediate repair";
      const siteKw = isFace ? "face" : "extremities";

      const dbCpt = await resolveCptByDescriptorAndSize(turso, {
        requiredKeywords: [complexityKw, siteKw],
        sizeCm,
      });

      if (dbCpt) {
        const newLineNum = procedures.length + 1;
        const pos = String(procedures[0]?.place_of_service || "11");
        procedures.push({
          cpt: dbCpt.hcpcs,
          hcpcs: null,
          units: { value: 1, source: "Clinical Plan", rationale: "Documented wound repair" },
          modifiers: [],
          reasoning: `Documented ${complexityKw} of ${isFace ? "facial/forehead" : "extremity/trunk"} wound (${sizeCm ?? ""} cm).`,
          confidence: "High",
          source_ref: "Plan",
          description: dbCpt.description,
          dx_pointers: [oneBasedPtr],
          line_number: newLineNum,
          evidence_quote: (matchingNoteLine ?? String(dx.evidence_quote || "")).trim(),
          place_of_service: pos,
          evidence_verified: true,
        });
        corrections.push({
          line: newLineNum,
          code: dbCpt.hcpcs,
          before: "(missing repair)",
          after: dbCpt.hcpcs,
          rule_ref: "Coverage Invariant P2/P4 + CMS CPT Descriptor Match",
          reason: `Auto-added ${dbCpt.hcpcs} from Turso cpt_codes for documented repair linked to ${dxCode}.`,
          applied_by: "RuleEngine",
          timestamp: new Date().toISOString(),
        });
      }
    }
  }

  for (const proc of procedures) {
    const code = String(proc.cpt || proc.hcpcs || "")
      .trim()
      .toUpperCase();
    if (!code) continue;
    const units = Number(proc.units?.value ?? 1);

    // 1. UNIVERSAL HCPCS TERMINATION & FUZZY-INGREDIENT AUTO-REPLACEMENT
    // Schema: hcpcs_codes(code, long_description, short_description, coverage_code, effective_date, termination_date)
    if (proc.hcpcs) {
      try {
        const hRes = await turso.execute({
          sql: `SELECT code, short_description, long_description, coverage_code, effective_date, termination_date
                FROM hcpcs_codes WHERE code = ? LIMIT 1`,
          args: [proc.hcpcs],
        });
        if ((hRes.rows ?? []).length > 0) {
          const row = hRes.rows[0];
          const termDate = normalizeIsoDate(String(row.termination_date || ""));
          const effDate = normalizeIsoDate(String(row.effective_date || ""));
          const covCode = String(row.coverage_code || "")
            .trim()
            .toUpperCase();

          if (effDate && dosNormalized && effDate > dosNormalized) {
            blockingIssues.push(
              `HCPCS ${proc.hcpcs} is not effective until ${effDate} (Date of Service: ${dosNormalized}).`,
            );
          }

          if (covCode === "I") {
            blockingIssues.push(
              `HCPCS ${proc.hcpcs} has coverage code 'I' (not valid for Medicare; another code must be used).`,
            );
          }

          if (termDate && termDate < dosNormalized) {
            const longDesc = String(row.long_description || "");
            const shortDesc = String(row.short_description || "");
            const drugPrefix = longDesc.split(/\s+/).slice(0, 2).join(" ");

            const activeMatch = await turso.execute({
              sql: `SELECT code, long_description FROM hcpcs_codes 
                    WHERE (long_description = ? OR short_description = ? OR (LENGTH(?) >= 12 AND long_description LIKE ?))
                      AND (termination_date IS NULL OR termination_date = '' OR termination_date >= ?)
                    ORDER BY code DESC
                    LIMIT 1`,
              args: [longDesc, shortDesc, drugPrefix, `${drugPrefix}%`, dosNormalized],
            });
            if ((activeMatch.rows ?? []).length > 0) {
              const oldHcpcs = proc.hcpcs;
              proc.hcpcs = String(activeMatch.rows[0].code);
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
              blockingIssues.push(
                `Terminated HCPCS ${proc.hcpcs} (ended ${termDate}) has no active match in CMS HCPCS file.`,
              );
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
            blockingIssues.push(
              `CPT ${proc.cpt} has CMS status '${status}' (Deleted/Invalid for Medicare).`,
            );
          }

          if (multProc === "0" && Array.isArray(proc.modifiers)) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const had51 = proc.modifiers.some((m: any) => String(m.code) === "51");
            if (had51) {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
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

          // 2a. General Wound Repair Descriptor & Size-Range Verification (with AMA CPT length summation)
          if (/\brepair\b/.test(officialDesc) && /\bwounds?\b/.test(officialDesc)) {
            const isSimpleDoc =
              /\bsimple\b/.test(quoteLower) ||
              (/\bsimple\s+repair\b/.test(normSource) &&
                !/\b(deep\s+layer|fascia|muscle\s+closure|subcutaneous\s+sutures)\b/.test(
                  normSource,
                ));
            const isFaceSite = FACE_ANATOMY_RE.test(quoteLower);
            const siteWords = isFaceSite
              ? ["forehead", "face", "eyebrow", "eyelid", "cheek", "chin", "nose", "lip", "ear"]
              : [
                  "forearm",
                  "arm",
                  "hand",
                  "finger",
                  "leg",
                  "thigh",
                  "foot",
                  "toe",
                  "scalp",
                  "neck",
                  "trunk",
                ];
            const sizeCm = extractSummedWoundCm(sourceNote, siteWords, quoteLower);

            const complexityKw = isSimpleDoc
              ? "simple repair"
              : officialDesc.includes("complex")
                ? "complex repair"
                : "intermediate";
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

          // 2b. General Vaccine Product Descriptor Verification (all major vaccines via Turso cpt_codes)
          if (officialDesc.includes("toxoids") || officialDesc.includes("vaccine")) {
            const matchedSpec = VACCINE_KEYWORD_MAP.find((v) => v.pattern.test(normSource));
            if (matchedSpec) {
              const vacMatch = await resolveCptByDescriptorAndSize(turso, {
                requiredKeywords: matchedSpec.required,
                excludedKeywords: matchedSpec.excluded ?? [],
              });
              if (vacMatch && vacMatch.hcpcs !== proc.cpt) {
                const oldCpt = proc.cpt;
                proc.cpt = vacMatch.hcpcs;
                proc.description = vacMatch.description;
                corrections.push({
                  line: proc.line_number,
                  code: proc.cpt,
                  before: oldCpt,
                  after: proc.cpt,
                  rule_ref: "CMS CPT Vaccine Product Descriptor Match",
                  reason: `Matched documented vaccine (${matchedSpec.required.join(", ")}) in Turso cpt_codes: replaced ${oldCpt} with ${proc.cpt}.`,
                  applied_by: "RuleEngine",
                  timestamp: new Date().toISOString(),
                });
              }
            }
          }

          // 2c. Dynamic Duration Parser
          const minMatch = quoteLower.match(/\b(\d+)\s*minutes?\b/);
          const timeRangeMatch = quoteLower.match(
            /(\d{1,2}):(\d{2})\s*(?:am|pm)?\s*to\s*(\d{1,2}):(\d{2})\s*(?:am|pm)?/i,
          );
          let documentedMins = minMatch ? parseInt(minMatch[1] ?? "0", 10) : 0;

          if (!documentedMins && timeRangeMatch) {
            const startMins =
              parseInt(timeRangeMatch[1] ?? "0", 10) * 60 + parseInt(timeRangeMatch[2] ?? "0", 10);
            const endMins =
              parseInt(timeRangeMatch[3] ?? "0", 10) * 60 + parseInt(timeRangeMatch[4] ?? "0", 10);
            if (endMins > startMins) documentedMins = endMins - startMins;
          }

          const isPushCode =
            officialDesc.includes("iv push") || officialDesc.includes("intravenous push");
          if (isPushCode && (documentedMins > 15 || quoteLower.includes("infused intravenously"))) {
            const claimAlreadyHasInitialInfusion = procedures.some(
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              (other: any) =>
                other !== proc &&
                String(other.description || "")
                  .toLowerCase()
                  .includes("infusion") &&
                String(other.description || "")
                  .toLowerCase()
                  .includes("initial") &&
                !String(other.description || "")
                  .toLowerCase()
                  .includes("hydration"),
            );

            const isSequential =
              officialDesc.includes("each additional") ||
              officialDesc.includes("addl") ||
              claimAlreadyHasInitialInfusion;

            const isChemo = officialDesc.includes("chemo");
            const chemoFilter = isChemo
              ? "AND LOWER(description) LIKE '%chemo%'"
              : "AND LOWER(description) NOT LIKE '%chemo%'";
            const targetPattern = isSequential
              ? "%iv infusion%sequential%"
              : "%iv infusion%initial%";
            const altPattern = isSequential
              ? "%intravenous infusion%sequential%"
              : "%intravenous infusion%initial%";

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
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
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

          if (officialDesc.includes("hydration") && documentedMins > 0 && documentedMins <= 30) {
            blockingIssues.push(
              `CPT ${proc.cpt} (${cRow.description}): Documented hydration is ${documentedMins} mins; CPT requires 31+ minutes to bill hydration.`,
            );
          }
        }
      } catch {
        // Safe fallback
      }
    }

    // 3. UNIVERSAL MUE UNIT LIMIT CHECK (setting-aware: Hospital Outpatient vs DME vs Practitioner)
    const activeCode = String(proc.cpt || proc.hcpcs || "").trim();
    const mueTable = ncciMueTableForLine(activeCode, proc.place_of_service);
    try {
      const mueRes = await turso
        .execute({
          sql: `SELECT max_units, mai, rationale FROM ${mueTable} WHERE code = ? LIMIT 1`,
          args: [activeCode],
        })
        .catch(() =>
          mueTable !== "ncci_mue_limits"
            ? turso.execute({
                sql: `SELECT max_units, mai, rationale FROM ncci_mue_limits WHERE code = ? LIMIT 1`,
                args: [activeCode],
              })
            : Promise.resolve({ rows: [] }),
        );
      if ((mueRes.rows ?? []).length > 0) {
        const maxUnits = Number(mueRes.rows[0].max_units || 0);
        if (maxUnits > 0 && units > maxUnits) {
          blockingIssues.push(
            `MUE Violation on ${activeCode}: Billed ${units} units, but CMS MUE daily limit is ${maxUnits}.`,
          );
        }
      }
    } catch {
      // Safe fallback
    }
  }

  // 4. UNIVERSAL NCCI PTP PAIRWISE BUNDLING & UNNECESSARY MODIFIER 59/XS/XU STRIPPING
  const claimPos = String(procedures[0]?.place_of_service || "11");
  const ptpTable = ncciPtpTableForPos(claimPos);
  const activeCodes = procedures
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((p: any) => String(p.cpt || p.hcpcs || "").trim())
    .filter(Boolean);
  const bundledColumn2Set = new Set<string>();

  for (let i = 0; i < activeCodes.length; i++) {
    for (let j = i + 1; j < activeCodes.length; j++) {
      const c1 = activeCodes[i];
      const c2 = activeCodes[j];
      try {
        const ptpRes = await turso
          .execute({
            sql: `SELECT column_1, column_2, modifier, rationale FROM ${ptpTable} 
                  WHERE ((column_1 = ? AND column_2 = ?) OR (column_1 = ? AND column_2 = ?))
                  LIMIT 1`,
            args: [c1, c2, c2, c1],
          })
          .catch(() =>
            ptpTable !== "ncci_ptp_edits"
              ? turso.execute({
                  sql: `SELECT column_1, column_2, modifier, rationale FROM ncci_ptp_edits 
                        WHERE ((column_1 = ? AND column_2 = ?) OR (column_1 = ? AND column_2 = ?))
                        LIMIT 1`,
                  args: [c1, c2, c2, c1],
                })
              : Promise.resolve({ rows: [] }),
          );
        if ((ptpRes.rows ?? []).length > 0) {
          const modInd = String(ptpRes.rows[0].modifier || "").trim();
          const col2Code = String(ptpRes.rows[0].column_2 || "").trim();
          if (modInd === "9") continue;

          bundledColumn2Set.add(col2Code);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const col2Proc = procedures.find((p: any) => (p.cpt || p.hcpcs) === col2Code);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const hasUnbundleMod = (col2Proc?.modifiers || []).some((m: any) =>
            ["59", "XE", "XS", "XP", "XU", "25", "57"].includes(String(m.code)),
          );

          if (modInd === "0") {
            blockingIssues.push(
              `NCCI PTP Conflict (Indicator 0): ${col2Code} is permanently bundled into ${ptpRes.rows[0].column_1} and cannot be unbundled.`,
            );
          } else if (modInd === "1" && !hasUnbundleMod) {
            blockingIssues.push(
              `NCCI PTP Conflict (Indicator 1): ${col2Code} bundles into ${ptpRes.rows[0].column_1}; requires distinct modifier (59/XE/XS/XP/XU/25) if clinically distinct.`,
            );
          }
        }
      } catch {
        // Safe fallback
      }
    }
  }

  for (const proc of procedures) {
    const code = String(proc.cpt || proc.hcpcs || "").trim();
    const mods = Array.isArray(proc.modifiers) ? proc.modifiers : [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const has59 = mods.some((m: any) => ["59", "XS", "XU"].includes(String(m.code)));
    if (has59 && !bundledColumn2Set.has(code)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      proc.modifiers = mods.filter((m: any) => !["59", "XS", "XU"].includes(String(m.code)));
      corrections.push({
        line: proc.line_number,
        code,
        before: `${code}-59`,
        after: code,
        rule_ref: "CMS NCCI Manual Ch. 1 (Modifier 59 vs. Modifier 51)",
        reason: `Removed unnecessary Modifier 59 from ${code} because no active NCCI PTP bundling edit exists on this claim.`,
        applied_by: "RuleEngine",
        timestamp: new Date().toISOString(),
      });
    }
  }
}
