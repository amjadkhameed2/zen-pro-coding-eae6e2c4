// Deterministic, general ICD-10-CM corrections for two well-defined coding conventions.
// They look at the code + the provider's own wording (evidence quote, reasoning, and the full note);
// nothing is tied to a specific patient or record.

export type DxLike = { icd10_cm?: unknown; evidence_quote?: unknown; reasoning?: unknown };
export type DxCorrection = {
  index: number;
  from: string;
  to: string;
  reason: string;
  rule_ref: string;
};
export type DxCombinationCorrection = {
  correction: DxCorrection;
  removeIndexes: number[];
};

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Words that show bleeding / a hemorrhagic disorder is actually documented. */
const BLEEDING_RE =
  /\b(bleed\w*|hemorrhag\w*|haemorrhag\w*|hematoma|haematoma|ecchymos\w*|epistaxis|melena|hematuria|hematemesis|hemoptysis|bruis\w*|purpura|petechia\w*|hemarthrosis|gi bleed|rectal bleeding)\b/i;
// A negation covers a whole list: "denies bleeding, bruising or melena".
const BLEED_TERM =
  "(?:bleed\\w*|hemorrhag\\w*|haemorrhag\\w*|bruis\\w*|hematoma|melena|epistaxis|hematuria|hematemesis|ecchymos\\w*)";
const NEG_BLEED_RE = new RegExp(
  `\\b(?:no|denies|denied|without|negative for|no evidence of|no signs? of)\\s+(?:any\\s+|active\\s+|obvious\\s+|overt\\s+)?${BLEED_TERM}(?:\\s*(?:,|or|and|nor)\\s*(?:any\\s+)?${BLEED_TERM})*`,
  "gi",
);

/** True when bleeding is documented and not simply negated ("no bleeding"). */
export function bleedingDocumented(text: string): boolean {
  const cleaned = text.replace(NEG_BLEED_RE, " ");
  return BLEEDING_RE.test(cleaned);
}

/**
 * ICD-10-CM Alphabetic Index: Diabetes, type 1/2/other, with hypoglycemia -> E1x.649 (without coma) or E1x.641 (with coma).
 * "Other specified complication" (E1x.69), unspecified (E1x.9) and "without complications" (E11.9) are the wrong
 * category when hypoglycemia is the documented complication.
 */
export function correctDiabetesHypoglycemia(dx: DxLike[], recordText = ""): DxCorrection[] {
  const out: DxCorrection[] = [];
  dx.forEach((d, index) => {
    const code = str(d.icd10_cm).toUpperCase();
    const m = /^(E(?:08|09|10|11|13))\.(69|8|9|649|641)?$/.exec(code);
    if (!m) return;
    const sub = m[2] ?? "";
    if (sub === "649" || sub === "641") return; // already the hypoglycemia code
    const own = `${str(d.evidence_quote)} ${str(d.reasoning)}`;
    if (!/\bhypoglyc\w*/i.test(own)) return; // the diagnosis's own evidence must name hypoglycemia
    if (/\b(no|denies|without|negative for)\s+(any\s+)?(recent\s+)?hypoglyc\w*/i.test(own)) return;
    const withComa =
      /\b(hypoglyc\w*[^.\n]{0,40}\bcoma\b|\bcoma\b[^.\n]{0,40}hypoglyc\w*)/i.test(
        own + " " + recordText,
      ) && !/\bwithout\s+coma\b|\bno\s+coma\b/i.test(own + " " + recordText);
    const to = `${m[1]}.${withComa ? "641" : "649"}`;
    out.push({
      index,
      from: code,
      to,
      reason: `Hypoglycemia is documented as a complication of diabetes, so ${to} (diabetes with hypoglycemia ${withComa ? "with" : "without"} coma) replaces ${code}.`,
      rule_ref: "ICD-10-CM Index: Diabetes, with, hypoglycemia / Tabular E11.64-",
    });
  });
  return out;
}

/**
 * D68.32 (hemorrhagic disorder due to extrinsic circulating anticoagulants) needs a documented bleeding/hemorrhagic
 * disorder. A supratherapeutic INR on warfarin with no bleeding is an abnormal coagulation profile: R79.1.
 */
export function correctAnticoagulantCoagulopathy(dx: DxLike[], recordText: string): DxCorrection[] {
  const out: DxCorrection[] = [];
  const noteHasBleeding = bleedingDocumented(recordText);
  dx.forEach((d, index) => {
    const code = str(d.icd10_cm).toUpperCase();
    if (code !== "D68.32") return;
    const own = `${str(d.evidence_quote)} ${str(d.reasoning)}`;
    if (bleedingDocumented(own) || noteHasBleeding) return;
    if (
      !/\b(inr|prothrombin|pt\b|coagulation|supratherapeutic|anticoag\w*|warfarin|coumadin)/i.test(
        own + " " + recordText,
      )
    )
      return;
    out.push({
      index,
      from: code,
      to: "R79.1",
      reason:
        "D68.32 requires a documented hemorrhagic disorder or bleeding. Only an elevated/supratherapeutic INR is documented, which codes to R79.1 (abnormal coagulation profile). Add Z79.01 for current anticoagulant use.",
      rule_ref:
        "ICD-10-CM Tabular D68.32 / Index: Findings, abnormal, coagulation / Guideline I.C.19",
    });
  });
  return out;
}

/**
 * Diabetic polyneuropathy / peripheral neuropathy must map to E1x.42 (not unspecified E1x.40).
 */
export function correctDiabeticPolyneuropathy(dx: DxLike[], recordText = ""): DxCorrection[] {
  const out: DxCorrection[] = [];
  dx.forEach((d, index) => {
    const code = str(d.icd10_cm).toUpperCase();
    const m = /^(E(?:08|09|10|11|13))\.40$/.exec(code);
    if (!m) return;
    const own = `${str(d.evidence_quote)} ${str(d.reasoning)} ${recordText}`;
    if (
      !/\b(polyneuropath\w*|peripheral\s+neuropath\w*|diabetic\s+polyneuropath\w*)\b/i.test(own)
    ) {
      return;
    }
    const to = `${m[1]}.42`;
    out.push({
      index,
      from: code,
      to,
      reason: `Documented diabetic polyneuropathy/peripheral neuropathy requires specific combination code ${to} instead of unspecified ${code}.`,
      rule_ref: "ICD-10-CM Tabular E11.42 / Diabetic Polyneuropathy Specificity Rule",
    });
  });
  return out;
}

/**
 * R53.82 (Chronic fatigue, unspecified) must not be selected when the assessment documents "fatigue, unspecified"
 * without an explicit diagnosis of chronic fatigue / ME/CFS. Evaluate R53.83 (Other fatigue) instead.
 */
export function correctFatigueSpecificity(dx: DxLike[], recordText = ""): DxCorrection[] {
  const out: DxCorrection[] = [];
  const fullText = recordText;
  const hasExplicitChronicFatigue =
    /\b(chronic\s+fatigue(?:\s+syndrome)?|myalgic\s+encephalomyelitis|\bME\/CFS\b|\bCFS\b)\b/i.test(
      fullText,
    );
  dx.forEach((d, index) => {
    const code = str(d.icd10_cm).toUpperCase();
    if (code !== "R53.82") return;
    const own = `${str(d.evidence_quote)} ${str(d.reasoning)}`;
    const ownHasChronicFatigue =
      /\b(chronic\s+fatigue(?:\s+syndrome)?|myalgic\s+encephalomyelitis|\bME\/CFS\b|\bCFS\b)\b/i.test(
        own,
      );
    if (hasExplicitChronicFatigue || ownHasChronicFatigue) return;
    out.push({
      index,
      from: code,
      to: "R53.83",
      reason:
        'Clinical documentation states fatigue (e.g., "fatigue, unspecified") without an explicit chronic fatigue diagnosis; R53.83 (Other fatigue) replaces R53.82.',
      rule_ref: "ICD-10-CM Tabular R53.82 vs R53.83 (Do not infer chronic fatigue from duration)",
    });
  });
  return out;
}

/** Resolve documented paroxysmal AF when the report only selected unspecified AF. */
export function correctAtrialFibrillationSpecificity(
  dx: DxLike[],
  recordText = "",
): DxCorrection[] {
  const out: DxCorrection[] = [];
  dx.forEach((d, index) => {
    if (str(d.icd10_cm).toUpperCase() !== "I48.91") return;
    const own = `${str(d.evidence_quote)} ${str(d.reasoning)}`;
    if (!/\bparoxysmal\s+atrial\s+fibrillation\b/i.test(`${own}\n${recordText}`)) return;
    out.push({
      index,
      from: "I48.91",
      to: "I48.0",
      reason:
        "The record documents paroxysmal atrial fibrillation; I48.0 is more specific than unspecified I48.91.",
      rule_ref: "ICD-10-CM Tabular I48.0 (paroxysmal atrial fibrillation)",
    });
  });
  return out;
}

/** Return the supported I13 combination correction when hypertension, heart failure, and CKD coexist. */
export function correctHypertensionWithHeartAndCkd(
  dx: DxLike[],
  recordText = "",
): DxCombinationCorrection | null {
  const codes = dx.map((d) => str(d.icd10_cm).toUpperCase());
  const unrelatedConditions =
    /\b(?:hypertension|heart failure|chronic kidney disease|CKD)\b[^.\n]{0,100}\b(?:unrelated|not related to|not associated with|due to another cause)\b|\b(?:unrelated|not related to|not associated with|due to another cause)\b[^.\n]{0,100}\b(?:hypertension|heart failure|chronic kidney disease|CKD)\b/i.test(
      recordText,
    );
  if (
    !codes.some((c) => /^I1[0-3]\./.test(c)) ||
    !codes.some((c) => /^I50\./.test(c)) ||
    unrelatedConditions
  ) {
    return null;
  }
  const ckdCode = codes.find((c) => /^N18\./.test(c));
  if (!ckdCode) return null;
  const targetCode = /^N18\.(5|6)/.test(ckdCode) ? "I13.2" : "I13.0";
  const hypertensionIndexes = codes
    .map((code, index) => (/^I1[0-3]\./.test(code) ? index : -1))
    .filter((index) => index >= 0);
  const keepIndex =
    hypertensionIndexes.find((index) => codes[index] === targetCode) ?? hypertensionIndexes[0];
  if (keepIndex === undefined) return null;
  return {
    correction: {
      index: keepIndex,
      from: codes[keepIndex]!,
      to: targetCode,
      reason: `Hypertension, heart failure, and CKD are reported together; evaluate ${targetCode} with the applicable I50.- and N18.- codes.`,
      rule_ref: "ICD-10-CM Official Guidelines I.C.9.a (hypertension with heart and CKD)",
    },
    removeIndexes: hypertensionIndexes.filter((index) => index !== keepIndex),
  };
}

/** Recover a quote the model emitted under a mangled key such as `evidence_quot` or `evidenceQuote`. */
export function repairEvidenceKey(obj: Record<string, unknown>): boolean {
  if (typeof obj["evidence_quote"] === "string" && obj["evidence_quote"].trim()) return false;
  for (const [k, v] of Object.entries(obj)) {
    if (k === "evidence_quote") continue;
    if (/^evidence[_\s-]?quo/i.test(k) && typeof v === "string" && v.trim()) {
      obj["evidence_quote"] = v;
      delete obj[k];
      return true;
    }
  }
  return false;
}
