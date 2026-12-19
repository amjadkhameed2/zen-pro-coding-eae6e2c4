// Pre-submission clean-claim score with a breakdown (instead of one opaque
// "90% payable"), evidence-span verification and a Medicare RVU estimate.

export type Finding = {
  severity: "error" | "warning" | "info";
  area?: string;
  message: string;
  code?: string;
  line?: number | null;
};

export type ScoreInput = {
  findings: Finding[];
  documentationGaps: Array<{ severity?: string; issue?: string; description?: string }>;
  /** lines of the report that carry a diagnosis pointer / supports_medical_necessity flag */
  procedureCount: number;
  proceduresWithSupportingDx: number;
  /** Verified LCD/NCD coverage matches (from CMS Coverage API) - undefined when not verifiable. */
  lcdChecked?: { checked: number; covered: number } | undefined;
  llmMedicalNecessityFlags?: number;
  unresolvedOcrFlags: number;
  unverifiedEvidence: number;
  memory?: "trusted" | "cautionary" | "unknown";
};

export type ScoreBreakdown = {
  coding_accuracy: { score: number; basis: string };
  medical_necessity: { score: number; basis: string; verified: boolean };
  documentation: { score: number; basis: string };
  overall: number;
  label: "High payability" | "Fix before submitting" | "High denial risk";
};

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function computeScores(i: ScoreInput): ScoreBreakdown {
  const codingAreas = new Set([
    "ncci",
    "mue",
    "cpt",
    "modifier",
    "hcpcs",
    "icd10",
    "excludes1",
    "addon",
    "em_level",
    "context",
    "dx_guard",
    "pointer",
    "g2211",
    "clia",
    "ecg",
    "global",
    "missed_charge",
    "validity",
  ]);
  const coding = i.findings.filter((f) => !f.area || codingAreas.has(f.area));
  const errs = coding.filter((f) => f.severity === "error").length;
  const warns = coding.filter((f) => f.severity === "warning").length;
  const codingScore = clamp(100 - errs * 15 - warns * 5);

  let mnScore: number;
  let mnBasis: string;
  let verified = false;
  if (i.lcdChecked && i.lcdChecked.checked > 0) {
    verified = true;
    mnScore = clamp((i.lcdChecked.covered / i.lcdChecked.checked) * 100);
    mnBasis = `${i.lcdChecked.covered}/${i.lcdChecked.checked} procedure-diagnosis pairs found in CMS LCD/Article covered-ICD-10 lists`;
  } else {
    const n = Math.max(1, i.procedureCount);
    mnScore = clamp(
      (i.proceduresWithSupportingDx / n) * 100 - (i.llmMedicalNecessityFlags ?? 0) * 10,
    );
    mnBasis = `${i.proceduresWithSupportingDx}/${i.procedureCount} procedures have a supporting diagnosis (LCD list not verified)`;
  }

  const weight: Record<string, number> = { high: 15, critical: 15, medium: 8, moderate: 8, low: 3 };
  const gapPenalty = i.documentationGaps.reduce(
    (s, g) => s + (weight[(g.severity ?? "medium").toLowerCase()] ?? 8),
    0,
  );
  const docScore = clamp(
    100 - gapPenalty - Math.min(30, i.unresolvedOcrFlags * 5) - i.unverifiedEvidence * 10,
  );

  let overall = clamp(codingScore * 0.4 + mnScore * 0.35 + docScore * 0.25);
  if (errs > 0) overall = Math.min(overall, 89);
  if (i.memory === "cautionary") overall = Math.min(overall, 84);
  const label =
    overall >= 90
      ? "High payability"
      : overall >= 70
        ? "Fix before submitting"
        : "High denial risk";
  return {
    coding_accuracy: {
      score: codingScore,
      basis: `${errs} error(s), ${warns} warning(s) from NCCI/MUE/Excludes1/add-on/E&M/validity checks`,
    },
    medical_necessity: { score: mnScore, basis: mnBasis, verified },
    documentation: {
      score: docScore,
      basis: `${i.documentationGaps.length} gap(s), ${i.unresolvedOcrFlags} OCR line(s) awaiting review, ${i.unverifiedEvidence} unverified evidence quote(s)`,
    },
    overall,
    label,
  };
}

// --------------------------------------------------------- evidence spans
const squash = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export type EvidenceSpan = { code: string; quote: string; line: number | null; verified: boolean };

/** Locate each evidence quote in the source text and return a 1-based line number. */
export function locateEvidence(
  text: string,
  items: Array<{ code: string; quote?: string | null }>,
): EvidenceSpan[] {
  const lines = text.split(/\r?\n/);
  const squashedLines = lines.map(squash);
  const whole = squash(text);
  return items
    .filter((it) => it.quote && it.quote.trim())
    .map((it) => {
      const q = squash(it.quote!);
      if (!q) return { code: it.code, quote: it.quote!, line: null, verified: false };
      let idx = squashedLines.findIndex((l) => l.includes(q));
      if (idx < 0) {
        // quote may span lines: check the whole text, then find first line containing its first words
        if (whole.includes(q)) {
          const head = q.split(" ").slice(0, 4).join(" ");
          idx = squashedLines.findIndex((l) => l.includes(head));
          return {
            code: it.code,
            quote: it.quote!,
            line: idx >= 0 ? idx + 1 : null,
            verified: true,
          };
        }
        return { code: it.code, quote: it.quote!, line: null, verified: false };
      }
      return { code: it.code, quote: it.quote!, line: idx + 1, verified: true };
    });
}

// ---------------------------------------------------------------- RVU / $$
type Cms = Record<string, string | number | null> | null | undefined;
const n = (v: unknown) =>
  v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null;
const FACILITY_POS = new Set([
  "19",
  "21",
  "22",
  "23",
  "24",
  "26",
  "31",
  "34",
  "41",
  "42",
  "51",
  "52",
  "53",
  "56",
  "61",
]);

export type RvuEstimate = {
  code: string;
  line: number | null;
  rvu: number | null;
  allowed: number | null;
  note?: string;
};

export function estimateRvu(args: {
  lines: Array<{
    line: number | null;
    code: string;
    units: number;
    modifiers: string[];
    cms?: Cms;
  }>;
  pos?: string | null;
  conversionFactor: number;
}): { items: RvuEstimate[]; total: number; conversionFactor: number } {
  const facility = FACILITY_POS.has((args.pos ?? "").replace(/\D/g, ""));
  const rows = args.lines.map((l) => {
    const c = l.cms ?? {};
    const get = (...keys: string[]) => {
      for (const k of Object.keys(c)) if (keys.includes(k.toLowerCase())) return n(c[k]);
      return null;
    };
    const total = facility
      ? get("facility_total", "total_facility_rvu", "fac_total", "total_fac")
      : get(
          "non_facility_total",
          "nonfacility_total",
          "non_fac_total",
          "total_non_facility_rvu",
          "total_nonfac",
        );
    const work = get("work_rvu", "work");
    const pe = facility
      ? get("fac_pe_rvu", "facility_pe_rvu", "pe_rvu_fac")
      : get("non_fac_pe_rvu", "nf_pe_rvu", "non_facility_pe_rvu", "pe_rvu_nonfac");
    const mp = get("mp_rvu", "malpractice_rvu", "mp");
    const sum = [work, pe, mp].every((x) => x != null)
      ? (work as number) + (pe as number) + (mp as number)
      : null;
    const rvu = total ?? sum;
    return { l, rvu };
  });
  // multiple-procedure reduction: highest RVU full, others 50% when modifier 51 present or mult_proc indicator 2
  const ranked = [...rows].sort((a, b) => (b.rvu ?? 0) - (a.rvu ?? 0));
  const items: RvuEstimate[] = rows.map(({ l, rvu }) => {
    if (rvu == null)
      return {
        code: l.code,
        line: l.line,
        rvu: null,
        allowed: null,
        note: "No usable RVU data (needs total RVU, or work + PE + MP RVU columns in cpt_codes)",
      };
    let factor = 1;
    const notes: string[] = [];
    if (l.modifiers.includes("50")) {
      factor *= 1.5;
      notes.push("bilateral 150%");
    }
    const isTop = ranked[0]?.l === l;
    const mult = n((l.cms ?? {})["mult_proc"]);
    if (!isTop && (l.modifiers.includes("51") || mult === 2 || mult === 3)) {
      factor *= 0.5;
      notes.push("multiple-procedure 50%");
    }
    if (l.modifiers.some((m) => ["80", "82", "AS"].includes(m))) {
      factor *= 0.16;
      notes.push("assistant ~16%");
    }
    return {
      code: l.code,
      line: l.line,
      rvu,
      allowed: Math.round(rvu * args.conversionFactor * l.units * factor * 100) / 100,
      ...(notes.length ? { note: notes.join(", ") } : {}),
    };
  });
  return {
    items,
    total: Math.round(items.reduce((s, i) => s + (i.allowed ?? 0), 0) * 100) / 100,
    conversionFactor: args.conversionFactor,
  };
}
