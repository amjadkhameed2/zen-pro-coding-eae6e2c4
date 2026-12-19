// Field-aware OCR confidence + two-pass agreement.
//
// A single global 85% threshold is wrong: "10 mg" vs "100 mg" or "Left" vs "Right"
// is a clinical error, while a mis-read narrative word is harmless. So critical
// tokens (numbers, units, laterality, code-like strings) need 95%, narrative 85%.
// Pass-1 words below their threshold are checked against pass-2: they are
// auto-accepted only when both passes agree; otherwise the LINE is queued for
// manual coder review - never guessed, never silently dropped.

export type OcrWord = { text: string; confidence: number };
export type OcrLine = { words: OcrWord[] };

export const THRESHOLDS = { critical: 95, normal: 85, agreementSlack: 5 } as const;
export type Thresholds = { critical: number; normal: number; agreementSlack: number };

const UNIT_RE =
  /^(?:mg|mcg|µg|ug|g|kg|lb|lbs|oz|ml|l|cc|iu|units?|u|mmhg|bpm|cm|mm|%|mEq|meq|mmol|mg\/dl|mg\/dL|ng\/ml)$/i;
const LATERALITY_RE = /^(?:left|right|bilateral|bilat|lt|rt|l\.?|r\.?)$/i;
const CODE_RE = /^(?:[A-TV-Z]\d{2}(?:\.\w{1,4})?|\d{5}|[A-V]\d{4}|\d{4}[FT])$/;

export function isCriticalToken(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/\d/.test(t)) return true; // any digit: dose, value, date, code
  if (UNIT_RE.test(t) || LATERALITY_RE.test(t)) return true;
  return CODE_RE.test(t);
}

export const thresholdFor = (text: string, t: Thresholds = THRESHOLDS) =>
  isCriticalToken(text) ? t.critical : t.normal;

const normTok = (s: string) => s.toLowerCase().replace(/[^a-z0-9%./]/g, "");

export type WordIssue = {
  index: number;
  pass1: string;
  pass1Confidence: number;
  pass2?: string;
  pass2Confidence?: number;
  critical: boolean;
  reason: "low_confidence" | "engines_disagree";
};

export type LineReview = {
  lineIndex: number;
  text: string;
  status: "accepted" | "needs_review";
  issues: WordIssue[];
};

/** Greedy token alignment between the two passes (handles split/merged words). */
function align(a: OcrWord[], b: OcrWord[]): Array<[number, number | null]> {
  const out: Array<[number, number | null]> = [];
  let j = 0;
  for (let i = 0; i < a.length; i++) {
    const na = normTok(a[i]!.text);
    let found: number | null = null;
    for (let k = j; k < Math.min(b.length, j + 4); k++) {
      if (normTok(b[k]!.text) === na) {
        found = k;
        break;
      }
    }
    if (found === null && j < b.length && i < b.length) found = Math.min(j, b.length - 1); // positional fallback
    if (found !== null) j = found + 1;
    out.push([i, found]);
  }
  return out;
}

export function reviewLine(
  pass1: OcrLine,
  pass2: OcrLine | null,
  lineIndex: number,
  t: Thresholds = THRESHOLDS,
): LineReview {
  const text = pass1.words.map((w) => w.text).join(" ");
  const issues: WordIssue[] = [];
  const pairs = pass2
    ? align(pass1.words, pass2.words)
    : pass1.words.map((_, i) => [i, null] as [number, number | null]);

  for (const [i, k] of pairs) {
    const w = pass1.words[i]!;
    if (!w.text.trim()) continue;
    const critical = isCriticalToken(w.text);
    const need = thresholdFor(w.text, t);
    const w2 = k !== null && pass2 ? pass2.words[k] : undefined;
    const agree = w2 ? normTok(w2.text) === normTok(w.text) : false;

    // Critical tokens are also compared even when pass 1 was confident.
    if (w2 && !agree && critical) {
      issues.push({
        index: i,
        pass1: w.text,
        pass1Confidence: w.confidence,
        pass2: w2.text,
        pass2Confidence: w2.confidence,
        critical,
        reason: "engines_disagree",
      });
      continue;
    }
    if (w.confidence >= need) continue; // confident enough
    if (agree && w2 && w2.confidence >= need - t.agreementSlack) continue; // verified by second pass
    if (w2 && !agree) {
      issues.push({
        index: i,
        pass1: w.text,
        pass1Confidence: w.confidence,
        pass2: w2.text,
        pass2Confidence: w2.confidence,
        critical,
        reason: "engines_disagree",
      });
    } else {
      issues.push({
        index: i,
        pass1: w.text,
        pass1Confidence: w.confidence,
        ...(w2 ? { pass2: w2.text, pass2Confidence: w2.confidence } : {}),
        critical,
        reason: "low_confidence",
      });
    }
  }
  return { lineIndex, text, status: issues.length ? "needs_review" : "accepted", issues };
}

export type OcrReview = {
  engine: string;
  thresholds: Thresholds;
  totalLines: number;
  flagged: LineReview[];
  criticalFlags: number;
  resolved?: number[]; // lineIndex values the coder already corrected
};

export function reviewPage(
  pass1: OcrLine[],
  pass2: OcrLine[] | null,
  t: Thresholds = THRESHOLDS,
  engine = "tesseract(2-pass)",
): OcrReview {
  const flagged: LineReview[] = [];
  const secondByText = pass2 ?? [];
  pass1.forEach((line, i) => {
    // Pair by index first, otherwise by best text match (layout may differ slightly between passes).
    let other: OcrLine | null = secondByText[i] ?? null;
    if (other) {
      const a = line.words.map((w) => normTok(w.text)).join("");
      const b = other.words.map((w) => normTok(w.text)).join("");
      if (a && b && a !== b) {
        const better = secondByText.find((c) => c.words.map((w) => normTok(w.text)).join("") === a);
        if (better) other = better;
      }
    }
    const r = reviewLine(line, other, i, t);
    if (r.status === "needs_review") flagged.push(r);
  });
  return {
    engine,
    thresholds: t,
    totalLines: pass1.length,
    flagged,
    criticalFlags: flagged.reduce((s, l) => s + l.issues.filter((x) => x.critical).length, 0),
  };
}

// ----------------------------------------------------- checkbox + table text
/** Normalise the many ways OCR renders ticked / empty boxes so `[x]` is never read as `[ ]`. */
export function normalizeCheckboxes(text: string): {
  text: string;
  checked: number;
  unchecked: number;
  ambiguous: number;
} {
  let checked = 0,
    unchecked = 0,
    ambiguous = 0;
  const out = text
    .replace(/(?:☑|☒|✔|✓|\[\s*[xX✓✔vV/\\]\s*\]|\(\s*[xX✓✔]\s*\))/g, () => {
      checked++;
      return "[CHECKED]";
    })
    .replace(/(?:☐|□|\[\s*\]|\(\s*\))/g, () => {
      unchecked++;
      return "[UNCHECKED]";
    })
    .replace(/\[\s*[-_.oO0@#*]\s*\]/g, () => {
      ambiguous++;
      return "[CHECKBOX?]";
    });
  return { text: out, checked, unchecked, ambiguous };
}

/** Rebuild a PDF text line keeping column gaps (lab tables) as " | ". */
export function joinWithColumnGaps(
  items: Array<{ str: string; x: number; width: number }>,
  gapFactor = 1.8,
): string {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let out = "";
  let prevEnd: number | null = null;
  const avgChar =
    sorted.reduce((s, i) => s + (i.str.length ? i.width / i.str.length : 0), 0) /
      Math.max(1, sorted.length) || 5;
  for (const it of sorted) {
    if (!it.str.trim()) continue;
    if (prevEnd !== null) out += it.x - prevEnd > avgChar * gapFactor * 2 ? " | " : " ";
    out += it.str.trim();
    prevEnd = it.x + it.width;
  }
  return out;
}
