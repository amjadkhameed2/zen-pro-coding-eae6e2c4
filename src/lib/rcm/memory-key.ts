// Encounter-level composite key for the paid/denied self-learning cache.
// Medical coding is NOT word-level: the same CPT+DX pays in POS 11 and bundles in
// POS 21, and changes with age/gender/plan. So the key is
//
//   payer_id + plan_type + pos + age_band + gender + canonical_snomed_set + cpt_set (+ code year)
//
// `context_hash` (everything except the CPT set) is what we can look up BEFORE the
// coding LLM runs; `key_hash` (with CPT set) grades the final claim.
// Every record carries effective_year / valid_until so last year's revised or
// deleted codes expire automatically (ICD-10-CM: Oct 1, CPT/HCPCS: Jan 1).

export type PlanType =
  | "commercial"
  | "medicare"
  | "medicare_advantage"
  | "medicaid"
  | "workers_comp"
  | "self_pay"
  | "other";
export type AgeBand = "0-1" | "2-12" | "13-17" | "18-39" | "40-64" | "65-74" | "75+" | "unknown";

export type MemoryKeyParts = {
  payer: string;
  planType: PlanType;
  pos: string;
  ageBand: AgeBand;
  gender: "M" | "F" | "O" | "U";
  snomedSet: string[];
  cptSet?: string[];
  /** Calendar year of the DOS (CPT/HCPCS) and fiscal year (ICD-10-CM). */
  cptYear: number;
  icdFiscalYear: number;
};

export const normalizePayer = (name: string): string =>
  name
    .toLowerCase()
    .replace(/\b(of|the|inc|llc|co|corp|insurance|health|plan|plans)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 40) || "unknown";

export function inferPlanType(payerName: string): PlanType {
  const p = payerName.toLowerCase();
  if (/medicare advantage|\bmapd?\b|humana gold|wellcare|\bmedicare adv/.test(p))
    return "medicare_advantage";
  if (/medicaid|chip\b|amerigroup|molina/.test(p)) return "medicaid";
  if (/medicare|cms|noridian|novitas|palmetto|cgs|wps|first coast|ngs/.test(p)) return "medicare";
  if (/workers?\W*comp|\bwc\b/.test(p)) return "workers_comp";
  if (/self\W*pay|cash/.test(p)) return "self_pay";
  if (!p.trim()) return "other";
  return "commercial";
}

export function ageBandOf(age: number | null | undefined): AgeBand {
  if (age == null || !Number.isFinite(age) || age < 0) return "unknown";
  if (age <= 1) return "0-1";
  if (age <= 12) return "2-12";
  if (age <= 17) return "13-17";
  if (age <= 39) return "18-39";
  if (age <= 64) return "40-64";
  if (age <= 74) return "65-74";
  return "75+";
}

export const genderOf = (g: string | null | undefined): "M" | "F" | "O" | "U" => {
  const x = (g ?? "").trim().toLowerCase();
  if (/^(m|male|man)$/.test(x)) return "M";
  if (/^(f|female|woman)$/.test(x)) return "F";
  return x ? "O" : "U";
};

/** CPT/HCPCS year = calendar year; ICD-10-CM fiscal year runs Oct 1 - Sep 30. */
export function codeYearsForDos(
  dos: string | Date | null | undefined,
  fallback = new Date(),
): { cptYear: number; icdFiscalYear: number } {
  const d = dos ? new Date(dos) : fallback;
  const dt = Number.isNaN(d.getTime()) ? fallback : d;
  const y = dt.getUTCFullYear();
  return { cptYear: y, icdFiscalYear: dt.getUTCMonth() >= 9 ? y + 1 : y };
}

/** Date after which a record learned for these code years should no longer be trusted. */
export function validUntilFor(cptYear: number, icdFiscalYear: number): string {
  const cptEnd = Date.UTC(cptYear, 11, 31);
  const icdEnd = Date.UTC(icdFiscalYear, 8, 30);
  return new Date(Math.min(cptEnd, icdEnd)).toISOString().slice(0, 10);
}

const canon = (xs: string[] | undefined) =>
  [...new Set((xs ?? []).map((x) => x.trim().toUpperCase()).filter(Boolean))].sort();

export function keyString(parts: MemoryKeyParts, withCpt: boolean): string {
  const base = [
    `payer=${normalizePayer(parts.payer)}`,
    `plan=${parts.planType}`,
    `pos=${parts.pos.replace(/\D/g, "").padStart(2, "0") || "NA"}`,
    `age=${parts.ageBand}`,
    `sex=${parts.gender}`,
    `snomed=${canon(parts.snomedSet).join(",")}`,
    `y=${parts.cptYear}/${parts.icdFiscalYear}`,
  ];
  if (withCpt) base.push(`cpt=${canon(parts.cptSet).join(",")}`);
  return base.join("|");
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function buildMemoryKeys(
  parts: MemoryKeyParts,
): Promise<{ contextHash: string; keyHash: string; keyString: string }> {
  return {
    contextHash: await sha256Hex(keyString(parts, false)),
    keyHash: await sha256Hex(keyString(parts, true)),
    keyString: keyString(parts, true),
  };
}

export type MemoryRow = {
  kind: "trusted" | "negative";
  paid_count: number;
  denied_count: number;
  valid_until: string | null;
  last_carc?: string | null;
};

/** Trust grade used to decide whether the validation LLM pass can be skipped. */
export function gradeMemory(
  rows: MemoryRow[],
  today = new Date().toISOString().slice(0, 10),
): "trusted" | "cautionary" | "unknown" {
  const live = rows.filter((r) => !r.valid_until || r.valid_until >= today);
  const neg = live.filter((r) => r.kind === "negative").reduce((s, r) => s + r.denied_count, 0);
  const paid = live.filter((r) => r.kind === "trusted").reduce((s, r) => s + r.paid_count, 0);
  if (neg > 0 && neg >= paid) return "cautionary";
  if (paid >= 2 && neg === 0) return "trusted";
  if (neg > 0) return "cautionary";
  return "unknown";
}
