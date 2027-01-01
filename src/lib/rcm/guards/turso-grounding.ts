// src/lib/rcm/guards/turso-grounding.ts
import { ncciMueTableForLine, ncciPtpTableForPos } from "../ncci-tables";

export interface GroundedIcdCandidate {
  code: string;
  description: string;
}

export interface GroundedCptMeta {
  hcpcs: string;
  description: string;
  work_rvu: number;
  glob_days: string;
  mult_proc: string;
  bilat_surg: string;
  pctc_ind: string;
  asst_surg: string;
  status_code: string;
}

export interface DatabaseCodingPackage {
  icd_candidates: GroundedIcdCandidate[];
  cpt_candidates: GroundedCptMeta[];
  mue_limits: Array<{ code: string; max_units: number; mai: string; rationale: string }>;
  ncci_edits: Array<{ column_1: string; column_2: string; modifier: string; rationale: string }>;
  formatted_prompt_block: string;
}

// Expands 28-character CMS PFS short abbreviations into full, human-readable AMA CPT descriptors
export function expandCmsShortDescriptor(hcpcs: string, rawDesc: string, omitTime = true): string {
  const desc = rawDesc.trim();
  if (!desc) return desc;

  // Repair codes (12001-12057)
  const rprMatch =
    /^Rpr\s+(f\/e\/e\/n\/l\/m|s\/n\/ax\/gen\/trnk|sm\/i\s+f\/e\/e\/n\/l\/m|interm\s+s\/a\/t\/e)\s*([\d.]+-[\d.]+|over\s+[\d.]+|<=[\d.]+)\s*cm$/i.exec(
      desc,
    );
  if (rprMatch) {
    const siteRaw = rprMatch[1]!.toLowerCase();
    const range = rprMatch[2]!.replace("-", " cm to ") + " cm";
    const isSimple = /^120[01]/.test(hcpcs);
    const complexity = isSimple
      ? "Simple repair of superficial wounds of"
      : "Intermediate repair of wounds of";
    const site = siteRaw.includes("f/e/e/n/l/m")
      ? "face, ears, eyelids, nose, lips and/or mucous membranes"
      : "scalp, neck, axillae, external genitalia, trunk and/or extremities (including hands and feet)";
    return `${complexity} ${site}; ${range}`;
  }

  // Subcutaneous / muscle / bone debridement (11042-11047)
  if (/^Dbrdmt\s+subq\s+tis\s+1st\s+20sqcm\/<$/i.test(desc)) {
    return "Debridement, subcutaneous tissue (includes epidermis and dermis, if performed); first 20 sq cm or less";
  }
  if (/^Dbrdmt\s+subq\s+tis\s+ea\s+20sqcm$/i.test(desc)) {
    return "Debridement, subcutaneous tissue (includes epidermis and dermis, if performed); each additional 20 sq cm, or part thereof";
  }
  if (/^Dbrdmt\s+mscl\/fascia\s+1st\s+20sqcm$/i.test(desc)) {
    return "Debridement, muscle and/or fascia (includes epidermis, dermis, and subcutaneous tissue, if performed); first 20 sq cm or less";
  }
  if (/^Dbrdmt\s+bone\s+1st\s+20\s*sq\s*cm\/<$/i.test(desc)) {
    return "Debridement, bone (includes epidermis, dermis, subcutaneous tissue, muscle and/or fascia, if performed); first 20 sq cm or less";
  }

  // Office/outpatient E/M (99202-99215) — proper article ("an established" vs "a new") and omit time unless time-based
  const emMatch = /^Office\s+o\/p\s+(new|est)\s+(sf|low|mod|hi)\s+(\d+)\s*min$/i.exec(desc);
  if (emMatch) {
    const isNew = emMatch[1]!.toLowerCase() === "new";
    const statusPhrase = isNew ? "a new patient" : "an established patient";
    const levelMap: Record<string, string> = {
      sf: "straightforward",
      low: "low",
      mod: "moderate",
      hi: "high",
    };
    const level = levelMap[emMatch[2]!.toLowerCase()] ?? emMatch[2]!;
    const timeSuffix = omitTime ? "" : ` (${emMatch[3]} minutes)`;
    return `Office or other outpatient visit for the evaluation and management of ${statusPhrase}, which requires a medically appropriate history and/or examination and ${level} level of medical decision making${timeSuffix}`;
  }

  // Hospital inpatient E/M (99221-99223)
  const hospMatch = /^1st\s+hosp\s+ip\/obs\s+(sf\/low|mod|hi)\s+(\d+)$/i.exec(desc);
  if (hospMatch) {
    const levelMap: Record<string, string> = {
      "sf/low": "straightforward or low",
      mod: "moderate",
      hi: "high",
    };
    const level = levelMap[hospMatch[1]!.toLowerCase()] ?? hospMatch[1]!;
    const timeSuffix = omitTime ? "" : ` (${hospMatch[2]} minutes)`;
    return `Initial hospital inpatient or observation care, per day, for the evaluation and management of a patient, which requires a medically appropriate history and/or examination and ${level} level of medical decision making${timeSuffix}`;
  }

  // Common CMS PFS abbreviations + grammar fix
  return desc
    .replace(
      /^Immunization admin$/i,
      "Immunization administration (includes percutaneous, intradermal, subcutaneous, or intramuscular injections); 1 vaccine (single or combination vaccine/toxoid)",
    )
    .replace(
      /^Tdap vaccine 7 yrs\/> im$/i,
      "Tetanus, diphtheria toxoids and acellular pertussis vaccine (Tdap), when administered to individuals 7 years or older, for intramuscular use",
    )
    .replace(/\ba\s+established\b/gi, "an established")
    .replace(/\bo\/p\b/gi, "outpatient")
    .replace(/\bip\/obs\b/gi, "inpatient or observation")
    .replace(/\bRpr\b/g, "Repair")
    .replace(/\bInj\b/g, "Injection")
    .replace(/\bAdmin\b/g, "administration");
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "without",
  "initial",
  "encounter",
  "patient",
  "visit",
  "performed",
  "required",
  "administered",
  "left",
  "right",
  "acute",
  "chronic",
  "other",
  "unspecified",
  "due",
  "from",
  "into",
  "after",
  "history",
  "status",
  "post",
  "plan",
  "controlled",
  "uncontrolled",
  "stable",
  "suboptimally",
  "management",
]);

function extractClinicalTokens(phrase: string): string[] {
  return phrase
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function expandClinicalSynonyms(phrase: string): string[][] {
  const low = phrase.toLowerCase();
  const queries: string[][] = [];

  if (/\b(laceration|wound|closure|repair|suture)\b/.test(low)) {
    const comp = /\bcomplex\b/.test(low)
      ? "complex repair"
      : /\bintermediate\b/.test(low) && !/\bsimple\b/.test(low)
        ? "intermediate"
        : "simple repair";
    const isFace = /\b(face|facial|forehead|eyebrow|eyelid|cheek|chin|nose|lip|ear)\b/.test(low);
    queries.push([comp, isFace ? "face" : "extremities"]);
  }

  if (/\b(debridement|debride|necrotic)\b/.test(low)) {
    queries.push(["debridement", "subcutaneous"]);
    queries.push(["dbrdmt", "subq"]);
  }

  if (/\b(tdap|tetanus)\b/.test(low)) {
    queries.push(["tetanus", "diphtheria", "acellular pertussis"]);
    queries.push(["immunization administration", "1 vaccine"]);
  } else if (/\b(vaccine|immunization|flu|influenza|pneumococcal|shingrix|hepatitis)\b/.test(low)) {
    queries.push(["immunization administration", "1 vaccine"]);
  }

  if (/\b(arthrocentesis|joint\s+injection|aspiration)\b/.test(low)) {
    const hasUs = /\b(ultrasound|us\s+guid)\b/.test(low);
    const isSmall = /\b(toe|hallux|mtp|finger|pip|dip|mcp)\b/.test(low);
    const isInter = /\b(wrist|elbow|ankle|tmj)\b/.test(low);
    queries.push([
      "arthrocentesis",
      isSmall ? "small joint" : isInter ? "intermediate joint" : "major joint",
      hasUs ? "ultrasound" : "without ultrasound",
    ]);
  }

  if (
    /\b(excision|lesion)\b/.test(low) &&
    /\b(skin|forearm|arm|trunk|face|scalp|neck|leg|foot|hand)\b/.test(low)
  ) {
    queries.push(["excision", "benign lesion"]);
    queries.push(["excision", "malignant lesion"]);
  }

  if (
    /\b(evaluation|management|office|urgent\s+care|new\s+patient|established\s+patient|inpatient|hospital|emergency)\b/.test(
      low,
    )
  ) {
    if (/\b(inpatient|hospital|admit)\b/.test(low)) {
      queries.push(["initial hospital inpatient"]);
    } else if (/\bnew\s+patient\b/.test(low)) {
      queries.push(["office or other outpatient visit", "new patient"]);
    } else {
      queries.push(["office or other outpatient visit", "established patient"]);
    }
  }

  const rawTokens = extractClinicalTokens(phrase).slice(0, 3);
  if (rawTokens.length > 0) queries.push(rawTokens);

  return queries;
}

export async function retrieveCodingPackageFromTurso(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  sourceNote: string,
  extracted: unknown,
): Promise<DatabaseCodingPackage> {
  const empty: DatabaseCodingPackage = {
    icd_candidates: [],
    cpt_candidates: [],
    mue_limits: [],
    ncci_edits: [],
    formatted_prompt_block: "",
  };
  if (!turso?.execute || !extracted || typeof extracted !== "object") return empty;

  const ex = extracted as Record<string, unknown>;
  const noteLower = sourceNote.toLowerCase();

  const conditionPhrases: string[] = [];
  const rawDx = Array.isArray(ex["diagnoses"]) ? ex["diagnoses"] : [];
  for (const d of rawDx) {
    if (typeof d === "string") conditionPhrases.push(d);
    else if (d && typeof d === "object") {
      const rec = d as Record<string, unknown>;
      const txt = String(
        rec["description"] || rec["condition"] || rec["name"] || rec["icd10_description"] || "",
      ).trim();
      if (txt) conditionPhrases.push(txt);
    }
  }
  const rawAssessment = Array.isArray(ex["assessment"]) ? ex["assessment"] : [];
  for (const a of rawAssessment) {
    if (a && typeof a === "object") {
      const rec = a as Record<string, unknown>;
      const action = String(rec["coding_action"] || "");
      if (action === "do_not_code" || action === "code_symptoms_instead") continue;
      const txt = String(rec["problem"] || rec["description"] || "").trim();
      if (txt) conditionPhrases.push(txt);
    }
  }
  const mdm = ex["mdm_inputs"] as Record<string, unknown> | undefined;
  if (mdm && Array.isArray(mdm["problems"])) {
    for (const p of mdm["problems"]) {
      if (p && typeof p === "object" && (p as Record<string, unknown>)["label"]) {
        conditionPhrases.push(String((p as Record<string, unknown>)["label"]));
      }
    }
  }

  const procedurePhrases: string[] = [];
  const rawProcs = Array.isArray(ex["procedures"]) ? ex["procedures"] : [];
  for (const p of rawProcs) {
    if (typeof p === "string") procedurePhrases.push(p);
    else if (p && typeof p === "object") {
      const rec = p as Record<string, unknown>;
      const txt = String(rec["description"] || rec["procedure"] || rec["name"] || "").trim();
      if (txt) procedurePhrases.push(txt);
    }
  }
  const plan = ex["plan"] as Record<string, unknown> | undefined;
  if (plan && Array.isArray(plan["procedures_performed"])) {
    for (const pp of plan["procedures_performed"]) {
      if (typeof pp === "string") procedurePhrases.push(pp);
      else if (pp && typeof pp === "object") {
        const rec = pp as Record<string, unknown>;
        const txt = String(rec["procedure"] || rec["description"] || rec["name"] || "").trim();
        if (txt) procedurePhrases.push(txt);
      }
    }
  }
  procedurePhrases.push(
    /\bnew\s+patient\b/.test(noteLower)
      ? "office or other outpatient visit new patient"
      : "office or other outpatient visit established patient",
  );
  if (/\b(inpatient|admitted)\b/.test(noteLower))
    procedurePhrases.push("initial hospital inpatient");
  if (/\b(tdap|vaccine|immunization)\b/.test(noteLower)) {
    conditionPhrases.push("encounter for immunization");
    procedurePhrases.push("tdap immunization administration");
  }

  // 1. Retrieve matching billable ICD-10-CM codes from `icd10_codes`
  // Prioritize base/uncomplicated codes (%.9, 3-char codes like I10, and concise descriptions) so E11.9 & I10 are NEVER truncated by LIMIT!
  const icdMap = new Map<string, GroundedIcdCandidate>();
  const uniquePhrases = [...new Set(conditionPhrases.map((p) => p.trim()).filter(Boolean))];

  for (const phrase of uniquePhrases.slice(0, 15)) {
    const tokens = extractClinicalTokens(phrase);
    if (tokens.length === 0) continue;

    const searchTerms = [...tokens.slice(0, 3)];
    if (/\bforehead\b/i.test(phrase)) searchTerms[0] = "other part of head";
    if (/\blaceration\b/i.test(phrase) && !searchTerms.includes("laceration"))
      searchTerms.push("laceration");

    const clauses = searchTerms.map(() => `LOWER(long_description) LIKE ?`).join(" AND ");
    const args = searchTerms.map((t) => `%${t}%`);

    try {
      const res = await turso.execute({
        sql: `SELECT code, long_description FROM icd10_codes
              WHERE ${clauses}
                AND is_billable = 1
              ORDER BY
                CASE
                  WHEN LENGTH(code) = 3 THEN 0
                  WHEN code LIKE '%.9' THEN 1
                  WHEN LOWER(long_description) LIKE '%without complications%' THEN 2
                  WHEN LOWER(long_description) LIKE '%unspecified%' THEN 3
                  ELSE 4
                END ASC,
                LENGTH(long_description) ASC,
                code ASC
              LIMIT 15`,
        args,
      });
      for (const row of res.rows ?? []) {
        const code = String(row.code ?? "");
        const desc = String(row.long_description ?? "");
        const dLow = desc.toLowerCase();
        if (!code || icdMap.has(code)) continue;
        if (dLow.includes("subsequent encounter") && !noteLower.includes("subsequent")) continue;
        if (dLow.includes("sequela") && !noteLower.includes("sequela")) continue;
        if (dLow.includes("unspecified open wound") && noteLower.includes("laceration")) continue;
        if (dLow.includes("with foreign body") && !noteLower.includes("foreign body")) continue;
        icdMap.set(code, { code, description: desc });
      }
    } catch {
      /* ignore */
    }
  }

  // 2. Retrieve matching CPT/HCPCS codes from `cpt_codes`
  const cptMap = new Map<string, GroundedCptMeta>();
  for (const phrase of procedurePhrases.slice(0, 12)) {
    const synonymGroups = expandClinicalSynonyms(phrase);
    for (const kwGroup of synonymGroups) {
      if (kwGroup.length === 0) continue;
      const clauses = kwGroup.map(() => `LOWER(description) LIKE ?`).join(" AND ");
      const args = kwGroup.map((k) => `%${k}%`);
      try {
        const res = await turso.execute({
          sql: `SELECT hcpcs, description, work_rvu, glob_days, mult_proc, bilat_surg, pctc_ind, asst_surg, status_code
                FROM cpt_codes
                WHERE ${clauses}
                  AND (mod IS NULL OR mod = '')
                  AND (status_code IS NULL OR status_code NOT IN ('D', 'I'))
                ORDER BY hcpcs ASC LIMIT 10`,
          args,
        });
        for (const r of res.rows ?? []) {
          const hcpcs = String(r.hcpcs ?? "");
          if (!hcpcs || cptMap.has(hcpcs)) continue;
          cptMap.set(hcpcs, {
            hcpcs,
            description: expandCmsShortDescriptor(hcpcs, String(r.description || "")),
            work_rvu: parseFloat(String(r.work_rvu || "0")) || 0,
            glob_days: String(r.glob_days || ""),
            mult_proc: String(r.mult_proc || ""),
            bilat_surg: String(r.bilat_surg || ""),
            pctc_ind: String(r.pctc_ind || ""),
            asst_surg: String(r.asst_surg || ""),
            status_code: String(r.status_code || ""),
          });
        }
        if ((res.rows ?? []).length > 0) break;
      } catch {
        /* ignore */
      }
    }
  }

  const icdList = [...icdMap.values()].slice(0, 40);
  const cptList = [...cptMap.values()].slice(0, 25);
  const candidateCodes = cptList.map((c) => c.hcpcs);

  const encPos =
    (extracted as { encounter?: { place_of_service?: string | null } } | null | undefined)
      ?.encounter?.place_of_service ?? null;

  // 3. Retrieve MUE limits (setting-aware: Hospital Outpatient vs DME vs Practitioner)
  const mueLimits: Array<{ code: string; max_units: number; mai: string; rationale: string }> = [];
  for (const code of candidateCodes) {
    const mueTable = ncciMueTableForLine(code, encPos);
    try {
      const mRes = await turso
        .execute({
          sql: `SELECT code, max_units, mai, rationale FROM ${mueTable} WHERE code = ? LIMIT 1`,
          args: [code],
        })
        .catch(() =>
          mueTable !== "ncci_mue_limits"
            ? turso.execute({
                sql: `SELECT code, max_units, mai, rationale FROM ncci_mue_limits WHERE code = ? LIMIT 1`,
                args: [code],
              })
            : null,
        );
      if (mRes && (mRes.rows ?? []).length > 0) {
        mueLimits.push({
          code: String(mRes.rows[0].code),
          max_units: Number(mRes.rows[0].max_units || 0),
          mai: String(mRes.rows[0].mai || ""),
          rationale: String(mRes.rows[0].rationale || ""),
        });
      }
    } catch {
      /* ignore */
    }
  }

  // 4. Retrieve NCCI PTP edits (setting-aware: Hospital Outpatient vs Practitioner)
  const ptpTable = ncciPtpTableForPos(encPos);
  const ncciEdits: Array<{
    column_1: string;
    column_2: string;
    modifier: string;
    rationale: string;
  }> = [];
  for (let i = 0; i < candidateCodes.length; i++) {
    for (let j = i + 1; j < candidateCodes.length; j++) {
      try {
        const pRes = await turso
          .execute({
            sql: `SELECT column_1, column_2, modifier, rationale FROM ${ptpTable}
                  WHERE ((column_1 = ? AND column_2 = ?) OR (column_1 = ? AND column_2 = ?))
                  LIMIT 1`,
            args: [candidateCodes[i], candidateCodes[j], candidateCodes[j], candidateCodes[i]],
          })
          .catch(() =>
            ptpTable !== "ncci_ptp_edits"
              ? turso.execute({
                  sql: `SELECT column_1, column_2, modifier, rationale FROM ncci_ptp_edits
                        WHERE ((column_1 = ? AND column_2 = ?) OR (column_1 = ? AND column_2 = ?))
                        LIMIT 1`,
                  args: [
                    candidateCodes[i],
                    candidateCodes[j],
                    candidateCodes[j],
                    candidateCodes[i],
                  ],
                })
              : null,
          );
        if (pRes && (pRes.rows ?? []).length > 0) {
          ncciEdits.push({
            column_1: String(pRes.rows[0].column_1),
            column_2: String(pRes.rows[0].column_2),
            modifier: String(pRes.rows[0].modifier || ""),
            rationale: String(pRes.rows[0].rationale || ""),
          });
        }
      } catch {
        /* ignore */
      }
    }
  }

  const lines: string[] = [
    "=== TURSO CMS DATABASE CANDIDATES (SELECT VERIFIED CODES FROM THIS DATABASE; CODE ALL ACTIVE DOCUMENTED CONDITIONS PER ICD-10-CM GUIDELINE I.C.21.a) ===",
  ];
  if (icdList.length > 0) {
    lines.push("\n[VERIFIED BILLABLE ICD-10-CM CODES FROM DATABASE]:");
    for (const d of icdList) lines.push(`- ${d.code}: ${d.description}`);
  }
  if (cptList.length > 0) {
    lines.push(
      "\n[VERIFIED CPT/HCPCS CODES FROM DATABASE (with Work RVU, Global Days, Mult-Proc Indicator)]:",
    );
    for (const c of cptList) {
      lines.push(
        `- ${c.hcpcs}: ${c.description} [wRVU=${c.work_rvu}, Global=${c.glob_days || "N/A"}, MultProc=${c.mult_proc || "N/A"}]`,
      );
    }
  }
  if (mueLimits.length > 0) {
    lines.push("\n[CMS MUE DAILY UNIT LIMITS FROM DATABASE]:");
    for (const m of mueLimits) {
      lines.push(
        `- ${m.code}: max ${m.max_units} unit(s)/day (MAI=${m.mai}${m.rationale ? `, ${m.rationale}` : ""})`,
      );
    }
  }
  if (ncciEdits.length > 0) {
    lines.push("\n[NCCI PTP BUNDLING EDITS FROM DATABASE]:");
    for (const e of ncciEdits) {
      lines.push(
        `- Column 1 (${e.column_1}) bundles Column 2 (${e.column_2}) [Modifier Indicator=${e.modifier} -> ${e.modifier === "1" ? "Modifier 25/59/XE/XS/XP/XU required if distinct" : "Cannot be unbundled"}]`,
      );
    }
  }

  return {
    icd_candidates: icdList,
    cpt_candidates: cptList,
    mue_limits: mueLimits,
    ncci_edits: ncciEdits,
    formatted_prompt_block: lines.join("\n"),
  };
}

export async function getGroundedIcdOptions(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  sourceNote: string,
  candidateSeeds: string[],
): Promise<GroundedIcdCandidate[]> {
  if (!turso?.execute) return [];
  const note = sourceNote.toLowerCase();
  const seen = new Set<string>();
  const results: GroundedIcdCandidate[] = [];

  for (const seed of candidateSeeds) {
    const clean = seed.trim().toUpperCase();
    const isCode = /^[A-Z]\d{2}/.test(clean);

    const query = isCode
      ? {
          sql: `SELECT code, long_description FROM icd10_codes WHERE code LIKE ? AND is_billable = 1 ORDER BY code ASC`,
          args: [`${clean.slice(0, 3)}%`],
        }
      : {
          sql: `SELECT code, long_description FROM icd10_codes WHERE long_description LIKE ? AND is_billable = 1 LIMIT 20`,
          args: [`%${seed.trim()}%`],
        };

    const res = await turso.execute(query);

    for (const row of res.rows ?? []) {
      const code = String(row.code ?? "");
      const desc = String(row.long_description ?? "");
      if (!code || seen.has(code)) continue;

      const descLower = desc.toLowerCase();
      const withMatch = descLower.match(/\bwith\s+([^;]+?)(?:\bwithout\b|$)/);
      if (withMatch) {
        const requiredItems = (withMatch[1] ?? "")
          .split(/,|\band\b/)
          .map((s) => s.trim())
          .filter((s) => s.length > 2 && !s.startsWith("mention"));

        const missingOrNegated = requiredItems.some((cond) => {
          const isNegated =
            note.includes(`without ${cond}`) ||
            note.includes(`no ${cond}`) ||
            (note.includes("without") && note.includes(`or ${cond}`));
          return !note.includes(cond) || isNegated;
        });

        if (missingOrNegated) continue;
      }

      if (descLower.includes("unspecified open wound") && note.includes("laceration")) continue;

      seen.add(code);
      results.push({ code, description: desc });
    }
  }

  return results;
}

export async function resolveSpecificIcdFromTurso(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  currentCode: string,
  officialDesc: string,
  evidenceContext: string,
): Promise<{ code: string; description: string } | null> {
  if (!turso?.execute) return null;
  const descLower = officialDesc.toLowerCase();
  const ctxLower = evidenceContext.toLowerCase();

  if (!descLower.includes("unspecified")) return null;

  const categoryPrefix = currentCode.trim().toUpperCase().slice(0, 3);
  if (categoryPrefix.length < 3) return null;

  const res = await turso.execute({
    sql: `SELECT code, long_description FROM icd10_codes WHERE code LIKE ? AND is_billable = 1 ORDER BY code ASC`,
    args: [`${categoryPrefix}%`],
  });

  const wantsLaceration = /\blaceration\b/.test(ctxLower) && !/\bforeign\s+body\b/.test(ctxLower);
  const wantsRight = /\bright\b/.test(ctxLower) && !/\bleft\b/.test(ctxLower);
  const wantsLeft = /\bleft\b/.test(ctxLower) && !/\bright\b/.test(ctxLower);
  const wantsInitial = descLower.includes("initial encounter");
  const wantsSubsequent = descLower.includes("subsequent encounter");
  const wantsOtherHead =
    categoryPrefix === "S01" && /\b(forehead|brow|temple|cheek|chin|jaw)\b/.test(ctxLower);

  let best: { code: string; description: string; score: number } | null = null;

  for (const row of res.rows ?? []) {
    const candCode = String(row.code ?? "");
    const candDesc = String(row.long_description ?? "");
    const cLow = candDesc.toLowerCase();
    if (!candCode || candCode === currentCode) continue;

    if (wantsInitial && !cLow.includes("initial encounter")) continue;
    if (wantsSubsequent && !cLow.includes("subsequent encounter")) continue;

    let score = 0;
    if (wantsLaceration) {
      if (!cLow.includes("laceration without foreign body")) continue;
      score += 10;
    }
    if (wantsRight) {
      if (!cLow.includes("right")) continue;
      score += 5;
    }
    if (wantsLeft) {
      if (!cLow.includes("left")) continue;
      score += 5;
    }
    if (wantsOtherHead && cLow.includes("other part of head")) {
      score += 8;
    }

    if (score > 0 && (!best || score > best.score)) {
      best = { code: candCode, description: candDesc, score };
    }
  }

  return best ? { code: best.code, description: best.description } : null;
}

export async function resolveCptByDescriptorAndSize(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  args: {
    requiredKeywords: string[];
    excludedKeywords?: string[];
    sizeCm?: number | null;
  },
): Promise<{ hcpcs: string; description: string; work_rvu: number; glob_days: string } | null> {
  if (!turso?.execute || args.requiredKeywords.length === 0) return null;

  const likeClauses = args.requiredKeywords.map(() => `LOWER(description) LIKE ?`).join(" AND ");
  const likeParams = args.requiredKeywords.map((kw) => `%${kw.toLowerCase()}%`);

  const res = await turso.execute({
    sql: `SELECT hcpcs, description, work_rvu, glob_days FROM cpt_codes
          WHERE ${likeClauses}
            AND (mod IS NULL OR mod = '')
            AND (status_code IS NULL OR status_code NOT IN ('D', 'I'))
          ORDER BY hcpcs ASC`,
    args: likeParams,
  });

  const excluded = (args.excludedKeywords ?? []).map((e) => e.toLowerCase());

  for (const row of res.rows ?? []) {
    const hcpcs = String(row.hcpcs ?? "");
    const desc = String(row.description ?? "");
    const dLow = desc.toLowerCase();

    if (excluded.some((ex) => dLow.includes(ex))) continue;

    if (args.sizeCm !== undefined && args.sizeCm !== null) {
      const lessMatch = /(\d+(?:\.\d+)?)\s*cm\s+or\s+less/i.exec(dLow);
      const rangeMatch = /(\d+(?:\.\d+)?)\s*cm\s+to\s+(\d+(?:\.\d+)?)\s*cm/i.exec(dLow);
      const overMatch = /over\s+(\d+(?:\.\d+)?)\s*cm/i.exec(dLow);

      let fits = false;
      if (lessMatch && args.sizeCm <= parseFloat(lessMatch[1]!)) fits = true;
      else if (
        rangeMatch &&
        args.sizeCm >= parseFloat(rangeMatch[1]!) &&
        args.sizeCm <= parseFloat(rangeMatch[2]!)
      )
        fits = true;
      else if (overMatch && args.sizeCm > parseFloat(overMatch[1]!)) fits = true;

      if (!fits) continue;
    }

    return {
      hcpcs,
      description: expandCmsShortDescriptor(hcpcs, desc),
      work_rvu: parseFloat(String(row.work_rvu || "0")) || 0,
      glob_days: String(row.glob_days || ""),
    };
  }

  return null;
}

export async function getCptMetadataFromTurso(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  cptCodes: string[],
): Promise<Record<string, GroundedCptMeta>> {
  const map: Record<string, GroundedCptMeta> = {};
  if (!turso?.execute) return map;

  for (const code of cptCodes) {
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) continue;
    const res = await turso.execute({
      sql: `SELECT hcpcs, description, work_rvu, glob_days, mult_proc, bilat_surg, pctc_ind, asst_surg, status_code
            FROM cpt_codes
            WHERE hcpcs = ? AND (mod IS NULL OR mod = '')
            LIMIT 1`,
      args: [cleanCode],
    });

    if ((res.rows ?? []).length > 0) {
      const r = res.rows[0];
      map[cleanCode] = {
        hcpcs: String(r.hcpcs ?? ""),
        description: expandCmsShortDescriptor(cleanCode, String(r.description || "")),
        work_rvu: parseFloat(String(r.work_rvu || "0")) || 0,
        glob_days: String(r.glob_days || ""),
        mult_proc: String(r.mult_proc || ""),
        bilat_surg: String(r.bilat_surg || ""),
        pctc_ind: String(r.pctc_ind || ""),
        asst_surg: String(r.asst_surg || ""),
        status_code: String(r.status_code || ""),
      };
    }
  }

  return map;
}
