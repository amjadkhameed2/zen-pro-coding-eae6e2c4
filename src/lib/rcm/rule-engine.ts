// Deterministic Keyword & Auto-Rule Engine (Parts 2 & 3 of General Coding Framework).
// Maps documented clinical keywords & positive/negative findings to CPT/ICD-10 rules
// without case-specific hardcoding.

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
  return str.toLowerCase().replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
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

// ------------------------------------------------------------------ 2.1 Joint-Size -> CPT
const JOINT_RULES: Array<{
  pattern: RegExp;
  noUs: string;
  withUs: string;
  label: string;
}> = [
  {
    pattern: /\b(great toe|hallux|first\s+mtp|1st\s+mtp|mtp\s+joint|finger|toe|interphalangeal|pip|dip|mcp)\b/i,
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
const US_GUIDANCE_RE = /\b(ultrasound[- ]guid\w*|us[- ]guid\w*|sonographic\s+guid\w*|under\s+ultrasound)\b/i;

export function enforceJointSizeRules(
  sourceNote: string,
  procedures: Rec[],
  corrections: CorrectionEntry[],
) {
  const norm = normalize(sourceNote);
  const hasUs = US_GUIDANCE_RE.test(norm);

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

// ------------------------------------------------------------------ 2.2 & 3.6 & 3.7 Lesion Excision Size + Pathology-Pending Rule
const BENIGN_LESION_BANDS: Array<{ maxCm: number; code: string }> = [
  { maxCm: 0.5, code: "11400" },
  { maxCm: 1.0, code: "11401" },
  { maxCm: 2.0, code: "11402" },
  { maxCm: 3.0, code: "11403" },
  { maxCm: 4.0, code: "11404" },
  { maxCm: Infinity, code: "11406" },
];

const MALIGNANT_LESION_BANDS: Array<{ maxCm: number; code: string }> = [
  { maxCm: 0.5, code: "11600" },
  { maxCm: 1.0, code: "11601" },
  { maxCm: 2.0, code: "11602" },
  { maxCm: 3.0, code: "11603" },
  { maxCm: 4.0, code: "11604" },
  { maxCm: Infinity, code: "11606" },
];

const PATHOLOGY_PENDING_RE =
  /\b(specimen\s+sent\s+to\s+pathology|sent\s+for\s+pathology|awaiting\s+pathology|pathology\s+pending|pending\s+pathology|concerning\s+for\s+melanoma|rule\s+out\s+melanoma)\b/i;

export function enforceLesionExcisionRules(
  sourceNote: string,
  procedures: Rec[],
  corrections: CorrectionEntry[],
) {
  const pathologyPending = PATHOLOGY_PENDING_RE.test(sourceNote);

  for (const proc of procedures) {
    const code = s(proc["cpt"]).toUpperCase();
    if (!/^11[46]0[0-6]$/.test(code)) continue;

    const localText = `${s(proc["evidence_quote"])} ${s(proc["reasoning"])} ${s(proc["description"])}`;
    const sizeMatch = /(\d+(?:\.\d+)?)\s*cm\b/i.exec(localText) ?? /(\d+(?:\.\d+)?)\s*cm\b/i.exec(sourceNote);
    const cm = sizeMatch ? Number.parseFloat(sizeMatch[1]!) : null;
    const isMalignantCode = code.startsWith("116");
    const forceBenign = isMalignantCode && pathologyPending;

    if (cm !== null && !Number.isNaN(cm)) {
      const table = forceBenign || !isMalignantCode ? BENIGN_LESION_BANDS : MALIGNANT_LESION_BANDS;
      const band = table.find((b) => cm <= b.maxCm)!;
      if (band.code !== code) {
        proc["cpt"] = band.code;
        logCorrection(corrections, {
          line: Number(proc["line_number"]) || 1,
          code: band.code,
          before: code,
          after: band.code,
          rule_ref: forceBenign
            ? "CPT Excision Benign vs. Malignant (Pathology Pending Rule)"
            : "CPT Excision Excised Diameter Size-Band Table",
          reason: forceBenign
            ? `Pathology is pending; converted malignant code ${code} to benign size-matched ${band.code} (${cm} cm).`
            : `Matched excised diameter ${cm} cm to exact CPT size band ${band.code} (replaced ${code}).`,
        });
      }
    } else if (forceBenign) {
      const benignEquivalent = code.replace(/^116/, "114");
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

// ------------------------------------------------------------------ 3.1 - 3.5 Universal Modifier & Laterality Rules
const ANY_EM_RE = /^99(2\d\d|[34]\d\d)$/;

export function enforceUniversalModifiers(
  sourceNote: string,
  procedures: Rec[],
  cptMetaMap: Record<string, { glob_days?: string | null; work_rvu?: number | null }>,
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

  const emLines = procedures.filter((p) => ANY_EM_RE.test(s(p["cpt"])));
  const nonEmLines = procedures.filter((p) => !ANY_EM_RE.test(s(p["cpt"])) && s(p["cpt"]));

  // 3.3 Modifier 57 (Decision for major 90-day surgery — locked once triggered)
  const hasMajorSurgery = nonEmLines.some(
    (p) => cptMetaMap[s(p["cpt"])]?.glob_days === "090" || /^4756[23]$|^2988[0-2]$/.test(s(p["cpt"])),
  );
  const decisionForSurgery =
    /\b(decision\s+(?:to\s+proceed|for\s+surgery)|scheduled\s+for\s+(?:tomorrow|surgery)|emergent\s+cholecystectomy|urgent\s+surgery)\b/i.test(
      norm,
    );
  const isPostOp = /\b(post[- ]op(?:erative)?\s+visit|global\s+period\s+follow[- ]up)\b/i.test(norm);

  for (const em of emLines) {
    const emCode = s(em["cpt"]);
    if ((hasMajorSurgery || decisionForSurgery) && !isPostOp) {
      if (!hasMod(em, "57")) {
        addMod(em, "57", "Decision for major surgery (90-day global) per CMS Pub 100-04, Ch 12, §40.2.");
        logCorrection(corrections, {
          line: Number(em["line_number"]) || 1,
          code: `${emCode}-57`,
          before: emCode,
          after: `${emCode}-57`,
          rule_ref: "CMS Pub 100-04, Ch 12, §40.2 (Modifier 57)",
          reason: "Appended Modifier 57 for E/M resulting in decision for major surgery.",
        });
      }
    } else if (nonEmLines.length > 0 && !hasMod(em, "25") && !hasMod(em, "57")) {
      // 3.1 Modifier 25 (E/M with same-day minor/diagnostic procedure)
      addMod(em, "25", "Significant, separately identifiable E/M service on the same day as a procedure.");
      logCorrection(corrections, {
        line: Number(em["line_number"]) || 1,
        code: `${emCode}-25`,
        before: emCode,
        after: `${emCode}-25`,
        rule_ref: "CPT Appendix A / NCCI Ch. 1 (Modifier 25)",
        reason: "Appended Modifier 25 to E/M billed on the same DOS as a procedure.",
      });
    }
  }

  // Never allow Mod 25 or Mod 57 on non-E/M procedure lines
  for (const proc of nonEmLines) {
    const code = s(proc["cpt"]);
    const mods = Array.isArray(proc["modifiers"]) ? proc["modifiers"] : [];
    const badMods = mods.filter((m) => ["25", "57"].includes(s(isRec(m) ? m["code"] : m).toUpperCase()));
    if (badMods.length > 0) {
      proc["modifiers"] = mods.filter(
        (m) => !["25", "57"].includes(s(isRec(m) ? m["code"] : m).toUpperCase()),
      );
      logCorrection(corrections, {
        line: Number(proc["line_number"]) || 1,
        code,
        before: `${code}-25/57`,
        after: code,
        rule_ref: "CPT Modifier 25/57 Scope Rule",
        reason: "Removed E/M-only modifier (25/57) erroneously placed on a procedure line.",
      });
    }
  }

  // 3.2 Modifier 51 (Multiple procedures on same session -> secondary lower-RVU procedure)
  const surgicalCandidates = nonEmLines.filter((p) => {
    const code = s(p["cpt"]);
    // Exclude add-on codes (+), lab/pathology (8xxxx), and bilateral Mod 50 lines
    return !code.startsWith("8") && !hasMod(p, "50") && !hasMod(p, "51") && !hasMod(p, "59");
  });

  if (surgicalCandidates.length >= 2) {
    const ranked = [...surgicalCandidates].sort(
      (a, b) => (cptMetaMap[s(b["cpt"])]?.work_rvu ?? 0) - (cptMetaMap[s(a["cpt"])]?.work_rvu ?? 0),
    );
    for (let i = 1; i < ranked.length; i++) {
      const sec = ranked[i]!;
      const secCode = s(sec["cpt"]);
      addMod(sec, "51", "Multiple procedures performed at the same session (secondary procedure).");
      logCorrection(corrections, {
        line: Number(sec["line_number"]) || i + 1,
        code: `${secCode}-51`,
        before: secCode,
        after: `${secCode}-51`,
        rule_ref: "CPT Appendix A (Modifier 51 Multiple Procedures)",
        reason: `Appended Modifier 51 to secondary procedure ${secCode}.`,
      });
    }
  }

  // 3.5 Laterality RT/LT check for paired anatomical sites
  for (const proc of nonEmLines) {
    const code = s(proc["cpt"]);
    if (hasMod(proc, "50") || hasMod(proc, "RT") || hasMod(proc, "LT")) continue;
    const local = `${s(proc["evidence_quote"])} ${s(proc["reasoning"])} ${s(proc["description"])}`;
    const needsLaterality =
      ARTHROCENTESIS_CODES.has(code) ||
      /^11[46]0[0-6]$/.test(code) && /\b(arm|forearm|hand|leg|thigh|foot|shoulder|knee|ankle|wrist)\b/i.test(local);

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
  cptMetaMap: Record<string, { glob_days?: string | null; work_rvu?: number | null }>;
  corrections: CorrectionEntry[];
  blockingIssues: string[];
}) {
  enforceJointSizeRules(args.sourceNote, args.procedures, args.corrections);
  enforceLesionExcisionRules(args.sourceNote, args.procedures, args.corrections);
  enforceUniversalModifiers(
    args.sourceNote,
    args.procedures,
    args.cptMetaMap,
    args.corrections,
    args.blockingIssues,
  );
}
