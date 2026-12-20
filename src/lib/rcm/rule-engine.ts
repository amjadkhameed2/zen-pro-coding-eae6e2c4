import { isDiagnosticByPctc, isDiagnosticTestCode } from "./component-billing";
// src/lib/rcm/rule-engine.ts
// Deterministic Keyword & Auto-Rule Engine (Parts 2 & 3 of General Coding Framework).
export type CorrectionEntry = {
  line?: number;
  code: string;
  before: string;
  after: string;
  rule_ref: string;
  reason: string;
  applied_by?: "AI" | "RuleEngine";
  timestamp?: string;
};

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const s = (v: unknown) => (v == null ? "" : String(v).trim());

function normalize(str: string): string {
  return str
    .toLowerCase()
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function logCorrection(
  corrections: CorrectionEntry[],
  entry: Omit<CorrectionEntry, "applied_by" | "timestamp">,
) {
  corrections.push({
    ...entry,
    applied_by: "RuleEngine",
    timestamp: new Date().toISOString(),
  });
}

// Families that NEVER take Modifier 51 per AMA CPT & CMS PFS rules
export const MODIFIER_51_EXCLUDED_RE =
  /^(907\d\d|904\d\d|905\d\d|906\d\d|963\d\d|964\d\d|992\d\d|993\d\d|994\d\d|8\d{4}|G000[89]|G0010)$/;

// Codes that do NOT trigger Modifier 25 on a same-day E/M (diagnostic labs, imaging, vaccine products)
const NO_MOD25_COMPANION_RE = /^(7\d{4}|8\d{4}|9047[6-9]|90[567]\d\d)$/;

// ------------------------------------------------------------------ 2.1 Joint-Size -> CPT
const JOINT_RULES: Array<{
  pattern: RegExp;
  noUs: string;
  withUs: string;
  label: string;
}> = [
  {
    pattern:
      /\b(great toe|hallux|first\s+mtp|1st\s+mtp|mtp\s+joint|finger|toe|interphalangeal|pip|dip|mcp)\b/i,
    noUs: "20600",
    withUs: "20604",
    label: "small joint/bursa (toe/finger/MTP)",
  },
  {
    pattern: /\b(wrist|elbow|ankle|temporomandibular|tmj|acromioclavicular|ac\s+joint)\b/i,
    noUs: "20605",
    withUs: "20606",
    label: "intermediate joint/bursa (wrist/elbow/ankle/TMJ)",
  },
  {
    pattern: /\b(shoulder|glenohumeral|subacromial|hip|knee|major\s+joint)\b/i,
    noUs: "20610",
    withUs: "20611",
    label: "major joint/bursa (shoulder/hip/knee)",
  },
];

const ARTHROCENTESIS_CODES = new Set(["20600", "20604", "20605", "20606", "20610", "20611"]);
const US_GUIDANCE_RE =
  /\b(ultrasound[- ]guid\w*|us[- ]guid\w*|sonographic\s+guid\w*|under\s+ultrasound)\b/gi;
const US_NEGATION_RE =
  /\b(without|w\/o|no|not|non|absent|absence\s+of|wasn'?t|was\s+not|were\s+not|declined|unable\s+to\s+use)\b[^.;:]{0,30}$/i;

/** True only when ultrasound guidance is documented as USED (a negated mention such as "without ultrasound guidance" does not count). */
export function hasUltrasoundGuidance(normalizedNote: string): boolean {
  for (const m of normalizedNote.matchAll(US_GUIDANCE_RE)) {
    const before = normalizedNote.slice(Math.max(0, (m.index ?? 0) - 45), m.index ?? 0);
    if (!US_NEGATION_RE.test(before)) return true;
  }
  return false;
}

export function enforceJointSizeRules(
  sourceNote: string,
  procedures: Rec[],
  corrections: CorrectionEntry[],
) {
  const norm = normalize(sourceNote);
  const hasUs = hasUltrasoundGuidance(norm);

  for (const proc of procedures) {
    const code = s(proc["cpt"]).toUpperCase();
    if (!ARTHROCENTESIS_CODES.has(code)) continue;

    const context = normalize(`${s(proc["evidence_quote"])} ${s(proc["reasoning"])} ${sourceNote}`);
    const matched = JOINT_RULES.find((r) => r.pattern.test(context));
    if (!matched) continue;

    const expected = hasUs ? matched.withUs : matched.noUs;
    if (code !== expected) {
      proc["cpt"] = expected;
      logCorrection(corrections, {
        line: Number(proc["line_number"]) || 1,
        code: expected,
        before: code,
        after: expected,
        rule_ref: "CPT Musculoskeletal Joint Size & US Guidance Table",
        reason: `Mapped documented ${matched.label} (${hasUs ? "with" : "without"} ultrasound guidance) from ${code} to ${expected}.`,
      });
    }
  }
}

// ------------------------------------------------------------------ 2.2 Lesion Excision Site, Size & Pathology-Pending Rule
const LESION_SIZE_BANDS: Array<{ maxCm: number; suffix: string }> = [
  { maxCm: 0.5, suffix: "0" },
  { maxCm: 1.0, suffix: "1" },
  { maxCm: 2.0, suffix: "2" },
  { maxCm: 3.0, suffix: "3" },
  { maxCm: 4.0, suffix: "4" },
  { maxCm: Infinity, suffix: "6" },
];

const HEAD_NECK_HAND_FOOT_RE = /\b(scalp|neck|hand|hands|foot|feet|finger|toe|genital\w*)\b/i;
const FACE_EARS_EYELID_NOSE_LIP_RE =
  /\b(face|facial|forehead|cheek|chin|ear|ears|auricle|eyelid|nose|nasal|lip|lips|mucous\s+membrane)\b/i;

const PATHOLOGY_PENDING_RE =
  /\b(specimen\s+sent\s+to\s+pathology|sent\s+for\s+pathology|awaiting\s+pathology|pathology\s+pending|pending\s+pathology|concerning\s+for\s+melanoma|rule\s+out\s+melanoma)\b/i;

function resolveLesionSitePrefix(localText: string, currentCode: string): string {
  if (FACE_EARS_EYELID_NOSE_LIP_RE.test(localText)) return "4";
  if (HEAD_NECK_HAND_FOOT_RE.test(localText)) return "2";
  // Preserve existing anatomical group digit (0, 2, or 4) if site words are not restated in local quote
  const existingSiteDigit = currentCode[3];
  return existingSiteDigit === "2" || existingSiteDigit === "4" ? existingSiteDigit : "0";
}

export function enforceLesionExcisionRules(
  sourceNote: string,
  procedures: Rec[],
  corrections: CorrectionEntry[],
) {
  const pathologyPending = PATHOLOGY_PENDING_RE.test(sourceNote);

  for (const proc of procedures) {
    const code = s(proc["cpt"]).toUpperCase();
    if (!/^11[46][024][0-6]$/.test(code)) continue;

    const localText = `${s(proc["evidence_quote"])} ${s(proc["reasoning"])} ${s(proc["description"])}`;
    const sizeMatch =
      /(\d+(?:\.\d+)?)\s*cm\b/i.exec(localText) ?? /(\d+(?:\.\d+)?)\s*cm\b/i.exec(sourceNote);
    const cm = sizeMatch ? Number.parseFloat(sizeMatch[1]!) : null;
    const isMalignantCode = code.startsWith("116");
    const forceBenign = isMalignantCode && pathologyPending;
    const typePrefix = forceBenign || !isMalignantCode ? "114" : "116";
    const siteDigit = resolveLesionSitePrefix(localText, code);

    if (cm !== null && !Number.isNaN(cm)) {
      const band = LESION_SIZE_BANDS.find((b) => cm <= b.maxCm)!;
      const expected = `${typePrefix}${siteDigit}${band.suffix}`;
      if (expected !== code) {
        proc["cpt"] = expected;
        logCorrection(corrections, {
          line: Number(proc["line_number"]) || 1,
          code: expected,
          before: code,
          after: expected,
          rule_ref: forceBenign
            ? "CPT Excision Benign vs. Malignant (Pathology Pending Rule)"
            : "CPT Excision Site & Excised Diameter Size-Band Table",
          reason: forceBenign
            ? `Pathology is pending; converted malignant code ${code} to benign size/site-matched ${expected} (${cm} cm).`
            : `Matched excised diameter ${cm} cm and anatomical site to exact CPT code ${expected} (replaced ${code}).`,
        });
      }
    } else if (forceBenign) {
      const benignEquivalent = `114${siteDigit}${code[4]}`;
      if (benignEquivalent !== code) {
        proc["cpt"] = benignEquivalent;
        logCorrection(corrections, {
          line: Number(proc["line_number"]) || 1,
          code: benignEquivalent,
          before: code,
          after: benignEquivalent,
          rule_ref: "CPT Excision Benign vs. Malignant (Pathology Pending Rule)",
          reason: `Pathology is pending ("specimen sent to pathology"); converted ${code} to benign ${benignEquivalent}.`,
        });
      }
    }
  }
}

// ------------------------------------------------------------------ 2.6 Laceration Repair Complexity, Site & Inclusive Length Bands
const LACERATION_RE = /^120(0[1-7]|1[1-8]|3[1-7]|4[1-7]|5[1-7])$/;
const FACE_SITE_RE =
  /\b(face|facial|forehead|eyebrow|eyelid|cheek|chin|nose|nasal|lip|ear|auricle|mucous\s+membrane)\b/i;

const SIMPLE_EXTREMITY_BANDS: Array<{ maxCm: number; code: string }> = [
  { maxCm: 2.5, code: "12001" },
  { maxCm: 7.5, code: "12002" },
  { maxCm: 12.5, code: "12004" },
  { maxCm: 20.0, code: "12005" },
  { maxCm: 30.0, code: "12006" },
  { maxCm: Infinity, code: "12007" },
];

const SIMPLE_FACE_BANDS: Array<{ maxCm: number; code: string }> = [
  { maxCm: 2.5, code: "12011" },
  { maxCm: 5.0, code: "12013" },
  { maxCm: 7.5, code: "12014" },
  { maxCm: 12.5, code: "12015" },
  { maxCm: 20.0, code: "12016" },
  { maxCm: 30.0, code: "12017" },
  { maxCm: Infinity, code: "12018" },
];

const INTERMEDIATE_EXTREMITY_BANDS: Array<{ maxCm: number; code: string }> = [
  { maxCm: 2.5, code: "12031" },
  { maxCm: 7.5, code: "12032" },
  { maxCm: 12.5, code: "12034" },
  { maxCm: 20.0, code: "12035" },
  { maxCm: 30.0, code: "12036" },
  { maxCm: Infinity, code: "12037" },
];

const INTERMEDIATE_FACE_BANDS: Array<{ maxCm: number; code: string }> = [
  { maxCm: 1.0, code: "12051" },
  { maxCm: 2.5, code: "12052" },
  { maxCm: 5.0, code: "12053" },
  { maxCm: 7.5, code: "12054" },
  { maxCm: 12.5, code: "12055" },
  { maxCm: 20.0, code: "12056" },
  { maxCm: 30.0, code: "12057" },
];

export function enforceLacerationRepairRules(
  sourceNote: string,
  procedures: Rec[],
  corrections: CorrectionEntry[],
) {
  const norm = normalize(sourceNote);
  const isSimpleNote =
    /\b(simple\s+repair|simple\s+closure|superficial\s+laceration)\b/i.test(norm) &&
    !/\b(deep\s+layer|fascia|muscle\s+closure|subcutaneous\s+sutures|vicryl|monocryl)\b/i.test(
      norm,
    );

  for (const proc of procedures) {
    const code = s(proc["cpt"]).toUpperCase();
    if (!LACERATION_RE.test(code)) continue;

    const quote = s(proc["evidence_quote"]);
    const isFace = FACE_SITE_RE.test(quote);
    const isSimpleLine = isSimpleNote || /\bsimple\b/i.test(quote);

    let sizeMatch = /(\d+(?:\.\d+)?)\s*cm\b/i.exec(quote);
    if (!sizeMatch) {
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
      const noteLine = sourceNote
        .split(/\r?\n/)
        .find(
          (l) =>
            siteWords.some((w) => l.toLowerCase().includes(w)) && /\d+(?:\.\d+)?\s*cm\b/i.test(l),
        );
      if (noteLine) sizeMatch = /(\d+(?:\.\d+)?)\s*cm\b/i.exec(noteLine);
    }

    const cm = sizeMatch ? Number.parseFloat(sizeMatch[1]!) : null;
    if (cm === null || Number.isNaN(cm)) continue;

    const bands = isSimpleLine
      ? isFace
        ? SIMPLE_FACE_BANDS
        : SIMPLE_EXTREMITY_BANDS
      : isFace
        ? INTERMEDIATE_FACE_BANDS
        : INTERMEDIATE_EXTREMITY_BANDS;

    const expected = bands.find((b) => cm <= b.maxCm)!.code;
    if (expected !== code) {
      proc["cpt"] = expected;
      logCorrection(corrections, {
        line: Number(proc["line_number"]) || 1,
        code: expected,
        before: code,
        after: expected,
        rule_ref: "CPT Integumentary Repair Inclusive Size-Band Table (12001–12057)",
        reason: `Mapped ${isSimpleLine ? "simple" : "intermediate"} ${isFace ? "facial" : "extremity/trunk"} repair (${cm} cm, inclusive upper bound) from ${code} to ${expected}.`,
      });
    }
  }
}

// ------------------------------------------------------------------ 3.1 - 3.6 Universal Modifier, Global Return-to-OR & Laterality Rules
const ANY_EM_RE = /^99(2\d\d|[34]\d\d)$/;

export function enforceUniversalModifiers(
  sourceNote: string,
  procedures: Rec[],
  cptMetaMap: Record<
    string,
    {
      glob_days?: string | null;
      work_rvu?: number | null;
      mult_proc?: string | null;
      pctc_ind?: string | null;
    }
  >,
  corrections: CorrectionEntry[],
  blockingIssues: string[],
) {
  const norm = normalize(sourceNote);
  const hasMod = (p: Rec, mod: string) =>
    (Array.isArray(p["modifiers"]) ? p["modifiers"] : []).some(
      (m) => s(isRec(m) ? m["code"] : m).toUpperCase() === mod,
    );
  const addMod = (p: Rec, mod: string, rationale: string) => {
    const list = Array.isArray(p["modifiers"]) ? [...p["modifiers"]] : [];
    list.push({ code: mod, rationale });
    p["modifiers"] = list;
  };
  const removeMod = (p: Rec, mod: string) => {
    const list = Array.isArray(p["modifiers"]) ? p["modifiers"] : [];
    p["modifiers"] = list.filter((m) => s(isRec(m) ? m["code"] : m).toUpperCase() !== mod);
  };

  const emLines = procedures.filter((p) => ANY_EM_RE.test(s(p["cpt"])));
  const nonEmLines = procedures.filter((p) => !ANY_EM_RE.test(s(p["cpt"])) && s(p["cpt"]));

  // 0. Global Surgical Period Return-to-OR Rule (Modifier 78 vs 79)
  const inGlobalPeriod =
    /\b(\d{1,2}[- ]day\s+global|post[- ]op(?:erative)?|days?\s+ago\b.*\b(?:surgery|appendectomy|cholecystectomy|arthroplasty|repair|resection))\b/i.test(
      norm,
    );
  const returnToOr = /\breturn(?:ed|ing)?\s+to\s+(?:the\s+)?(?:operating\s+room|\bOR\b)\b/i.test(
    sourceNote,
  );
  if (inGlobalPeriod && returnToOr && nonEmLines.length > 0) {
    const targetSurgery = nonEmLines[0]!;
    const surgCode = s(targetSurgery["cpt"]).toUpperCase();
    if (!hasMod(targetSurgery, "78") && !hasMod(targetSurgery, "79")) {
      for (const bad of ["24", "25", "57"]) {
        if (hasMod(targetSurgery, bad)) removeMod(targetSurgery, bad);
      }
      addMod(
        targetSurgery,
        "78",
        "Unplanned return to the operating/procedure room by the same physician following initial procedure for a related complication during the postoperative global period.",
      );
      logCorrection(corrections, {
        line: Number(targetSurgery["line_number"]) || 1,
        code: `${surgCode}-78`,
        before: surgCode,
        after: `${surgCode}-78`,
        rule_ref: "AMA CPT / CMS Global Surgical Package Rule (Modifier 78 Return to OR)",
        reason: `Appended Modifier 78 to ${surgCode} for unplanned return to operating room during global postoperative period.`,
      });
    }
  }

  // 1. Strip Modifier 51 from all excluded code families
  for (const proc of procedures) {
    const code = s(proc["cpt"]).toUpperCase();
    const isExcluded = MODIFIER_51_EXCLUDED_RE.test(code) || cptMetaMap[code]?.mult_proc === "0";
    if (isExcluded && hasMod(proc, "51")) {
      removeMod(proc, "51");
      logCorrection(corrections, {
        line: Number(proc["line_number"]) || 1,
        code,
        before: `${code}-51`,
        after: code,
        rule_ref: "AMA CPT / CMS PFS Modifier 51 Excluded Code Families",
        reason: `Removed Modifier 51 from ${code} (exempt family: E/M, vaccine, administration, injection, or mult_proc=0).`,
      });
    }
  }

  // 2. Modifier 57 vs Modifier 25 on E/M lines (database-driven via cptMetaMap.glob_days)
  const hasMajorSurgery = nonEmLines.some((p) => cptMetaMap[s(p["cpt"])]?.glob_days === "090");
  const mod25EligibleProcs = nonEmLines.filter((p) => {
    const c = s(p["cpt"] || p["hcpcs"]).toUpperCase();
    if (!c || NO_MOD25_COMPANION_RE.test(c)) return false;
    // Diagnostic tests (ECG, echo, PFT, EEG/EMG, sleep, vascular, audiology...) never need modifier 25:
    // CMS marks them with a PC/TC indicator of 1-4, and the code ranges below cover the offline case.
    if (isDiagnosticByPctc(cptMetaMap[c]?.pctc_ind) || isDiagnosticTestCode(c)) return false;
    const gd = cptMetaMap[c]?.glob_days || "";
    return (
      ["000", "010", "XXX", "ZZZ"].includes(gd) ||
      /^(9046[01]|9047[1-4]|963\d\d|964\d\d|G000[89]|G0010)$/.test(c)
    );
  });

  const decisionForSurgery =
    /\b(decision\s+(?:to\s+proceed|for\s+surgery)|scheduled\s+for\s+(?:tomorrow|surgery)|emergent\s+surgery|urgent\s+surgery)\b/i.test(
      norm,
    );
  const isPostOp =
    /\b(post[- ]op(?:erative)?\s+(?:visit|wound\s+check)|global\s+period\s+follow[- ]up)\b/i.test(
      norm,
    );

  for (const em of emLines) {
    const emCode = s(em["cpt"]);
    if ((hasMajorSurgery || decisionForSurgery) && !isPostOp) {
      if (!hasMod(em, "57")) {
        addMod(
          em,
          "57",
          "Decision for major surgery (90-day global) per CMS Pub 100-04, Ch 12, §40.2.",
        );
        logCorrection(corrections, {
          line: Number(em["line_number"]) || 1,
          code: `${emCode}-57`,
          before: emCode,
          after: `${emCode}-57`,
          rule_ref: "CMS Pub 100-04, Ch 12, §40.2 (Modifier 57)",
          reason: "Appended Modifier 57 for E/M resulting in decision for major surgery.",
        });
      }
    } else if (
      mod25EligibleProcs.length > 0 &&
      !hasMod(em, "25") &&
      !hasMod(em, "57") &&
      !isPostOp
    ) {
      addMod(
        em,
        "25",
        "Significant, separately identifiable E/M service on the same day as a minor procedure/service.",
      );
      logCorrection(corrections, {
        line: Number(em["line_number"]) || 1,
        code: `${emCode}-25`,
        before: emCode,
        after: `${emCode}-25`,
        rule_ref: "CPT Appendix A / NCCI Ch. 1 (Modifier 25)",
        reason: `Appended Modifier 25 to E/M billed on the same DOS as minor procedure(s) (${mod25EligibleProcs.map((p) => s(p["cpt"] || p["hcpcs"])).join(", ")}).`,
      });
    }
  }

  // 3. Never allow Mod 24, 25, or 57 on non-E/M procedure lines
  for (const proc of nonEmLines) {
    const code = s(proc["cpt"]);
    const mods = Array.isArray(proc["modifiers"]) ? proc["modifiers"] : [];
    const badMods = mods.filter((m) =>
      ["24", "25", "57"].includes(s(isRec(m) ? m["code"] : m).toUpperCase()),
    );
    if (badMods.length > 0) {
      proc["modifiers"] = mods.filter(
        (m) => !["24", "25", "57"].includes(s(isRec(m) ? m["code"] : m).toUpperCase()),
      );
      logCorrection(corrections, {
        line: Number(proc["line_number"]) || 1,
        code,
        before: `${code}-24/25/57`,
        after: code,
        rule_ref: "CPT Modifier 24/25/57 Scope Rule",
        reason:
          "Removed E/M-only modifier (24/25/57) erroneously placed on a surgical procedure line.",
      });
    }
  }

  // 4. Modifier 51: Sort eligible surgical procedures by Work RVU descending
  const surgicalCandidates = nonEmLines.filter((p) => {
    const code = s(p["cpt"]).toUpperCase();
    return (
      !MODIFIER_51_EXCLUDED_RE.test(code) &&
      cptMetaMap[code]?.mult_proc !== "0" &&
      !hasMod(p, "50") &&
      !hasMod(p, "59") &&
      !hasMod(p, "78") &&
      !hasMod(p, "79")
    );
  });

  if (surgicalCandidates.length >= 2) {
    const ranked = [...surgicalCandidates].sort(
      (a, b) =>
        (cptMetaMap[s(b["cpt"]).toUpperCase()]?.work_rvu ?? 0) -
        (cptMetaMap[s(a["cpt"]).toUpperCase()]?.work_rvu ?? 0),
    );

    const primaryProc = ranked[0]!;
    const primaryCode = s(primaryProc["cpt"]).toUpperCase();
    if (hasMod(primaryProc, "51")) {
      removeMod(primaryProc, "51");
      logCorrection(corrections, {
        line: Number(primaryProc["line_number"]) || 1,
        code: primaryCode,
        before: `${primaryCode}-51`,
        after: primaryCode,
        rule_ref: "CPT Appendix A (Primary Procedure Modifier 51 Rule)",
        reason: `Removed Modifier 51 from primary highest-RVU procedure ${primaryCode}.`,
      });
    }

    for (let i = 1; i < ranked.length; i++) {
      const sec = ranked[i]!;
      const secCode = s(sec["cpt"]).toUpperCase();
      if (!hasMod(sec, "51")) {
        addMod(
          sec,
          "51",
          "Multiple surgical procedures performed at the same session (secondary lower-RVU procedure).",
        );
        logCorrection(corrections, {
          line: Number(sec["line_number"]) || i + 1,
          code: `${secCode}-51`,
          before: secCode,
          after: `${secCode}-51`,
          rule_ref: "CPT Appendix A (Modifier 51 Multiple Procedures)",
          reason: `Appended Modifier 51 to secondary lower-RVU procedure ${secCode}.`,
        });
      }
    }
  }

  // 5. Laterality RT/LT check for paired anatomical sites
  for (const proc of nonEmLines) {
    const code = s(proc["cpt"]);
    if (hasMod(proc, "50") || hasMod(proc, "RT") || hasMod(proc, "LT")) continue;
    const local = `${s(proc["evidence_quote"])} ${s(proc["reasoning"])} ${s(proc["description"])}`;
    const needsLaterality =
      ARTHROCENTESIS_CODES.has(code) ||
      (/^11[46][024][0-6]$/.test(code) &&
        /\b(arm|forearm|hand|leg|thigh|foot|shoulder|knee|ankle|wrist)\b/i.test(local));

    if (needsLaterality) {
      const hasRight = /\bright\b/i.test(local);
      const hasLeft = /\bleft\b/i.test(local);
      if (hasRight && !hasLeft) {
        addMod(proc, "RT", "Right side documented in clinical note.");
        logCorrection(corrections, {
          line: Number(proc["line_number"]) || 1,
          code: `${code}-RT`,
          before: code,
          after: `${code}-RT`,
          rule_ref: "HCPCS Anatomical Laterality Modifier (RT)",
          reason: `Appended RT laterality modifier to ${code}.`,
        });
      } else if (hasLeft && !hasRight) {
        addMod(proc, "LT", "Left side documented in clinical note.");
        logCorrection(corrections, {
          line: Number(proc["line_number"]) || 1,
          code: `${code}-LT`,
          before: code,
          after: `${code}-LT`,
          rule_ref: "HCPCS Anatomical Laterality Modifier (LT)",
          reason: `Appended LT laterality modifier to ${code}.`,
        });
      } else if (!hasRight && !hasLeft) {
        blockingIssues.push(
          `Laterality missing on ${code}: Paired anatomical site requires RT/LT modifier or provider clarification.`,
        );
      }
    }
  }
}

export function runDeterministicRuleEngine(args: {
  sourceNote: string;
  procedures: Rec[];
  diagnoses?: Rec[];
  cptMetaMap: Record<
    string,
    { glob_days?: string | null; work_rvu?: number | null; mult_proc?: string | null }
  >;
  corrections: CorrectionEntry[];
  blockingIssues: string[];
}) {
  enforceJointSizeRules(args.sourceNote, args.procedures, args.corrections);
  enforceLesionExcisionRules(args.sourceNote, args.procedures, args.corrections);
  enforceLacerationRepairRules(args.sourceNote, args.procedures, args.corrections);
  enforceUniversalModifiers(
    args.sourceNote,
    args.procedures,
    args.cptMetaMap,
    args.corrections,
    args.blockingIssues,
  );
}
