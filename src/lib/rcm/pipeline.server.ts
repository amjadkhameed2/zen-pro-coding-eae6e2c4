// Server-only: privacy + enrichment steps wrapped around the existing coding pipeline.
import {
  reviewClaim,
  claimLines,
  isAnyEm,
  EM_GAP,
  stampDocumentedMdm,
  type ClaimReview,
} from "./claim-review";
import { lineHasSupportingDx, type ClaimCorrectionResult } from "./claim-corrections";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  deidentify,
  findResidualIdentifiers,
  reidentifyDeep,
  unshiftIsoDate,
  type VaultEntry,
} from "./deidentify";
import { loadVault, saveVault, vaultKeyConfigured } from "./phi-vault.server";
import { buildPhysicianQueries, type DocGap } from "./physician-query";
import { computeScores, estimateRvu, locateEvidence, type Finding } from "./clean-claim-score";
import { gradeMemory } from "./memory-key";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (v == null ? "" : String(v).trim());

export type PrivacyCtx = {
  deidText: string;
  vault: VaultEntry[];
  offsetDays: number;
  persisted: boolean;
  stats: Record<string, number>;
  warnings: string[];
  restore: <T>(v: T) => T;
  trueDate: (shifted: string | null | undefined) => string | null;
  /** De-identify additional text (chat, prior report JSON) consistently with the case vault. */
  scrub: (text: string) => string;
  /** Persist vault entries added by scrub(). */
  persist: () => Promise<boolean>;
};

/** De-identify the aggregated record BEFORE any LLM call. Throws if identifiers still leak. */
export async function applyPrivacy(
  supabase: SupabaseClient,
  userId: string,
  caseId: string,
  rawText: string,
): Promise<PrivacyCtx> {
  void supabase;
  const prior = await loadVault(caseId);
  const res = deidentify(rawText, {
    dateMode: "shift",
    ...(prior ? { existingVault: prior.entries, offsetDays: prior.offsetDays } : {}),
    addHeader: true,
  });
  const leaks = findResidualIdentifiers(res.text.replace(/\[DEIDENTIFIED[^\]]*\]/, ""));
  if (leaks.length)
    throw new Error(
      `De-identification gate blocked the AI call: residual identifier pattern(s) ${leaks.join(", ")}. Nothing was sent to the AI provider. Review the record text.`,
    );
  const persisted = await saveVault(caseId, userId, {
    entries: res.vault,
    offsetDays: res.offsetDays,
  });
  const warnings = [...res.warnings];
  if (!persisted)
    warnings.push(
      vaultKeyConfigured()
        ? "PHI vault could not be saved."
        : "PHI_VAULT_KEY not set: token vault is request-only (still safe; results are restored in this request).",
    );
  let vault = res.vault;
  const ctx: PrivacyCtx = {
    deidText: res.text,
    vault,
    offsetDays: res.offsetDays,
    persisted,
    stats: res.stats,
    warnings,
    restore: (v) => reidentifyDeep(v, vault),
    trueDate: (d) => unshiftIsoDate(d, res.offsetDays),
    scrub: (t) => {
      const r = deidentify(t, {
        dateMode: "shift",
        existingVault: vault,
        offsetDays: res.offsetDays,
      });
      vault = r.vault;
      ctx.vault = vault;
      return r.text;
    },
    persist: () => saveVault(caseId, userId, { entries: vault, offsetDays: res.offsetDays }),
  };
  return ctx;
}

export type RcmSummary = {
  scores: ReturnType<typeof computeScores>;
  evidence: ReturnType<typeof locateEvidence>;
  physician_queries: ReturnType<typeof buildPhysicianQueries>;
  rvu: ReturnType<typeof estimateRvu> | null;
  memory: "trusted" | "cautionary" | "unknown";
  em: unknown;
  em_audit: unknown;
  rules_version: string | null;
  privacy: {
    deidentified: true;
    vault_persisted: boolean;
    date_shift: boolean;
    stats: Record<string, number>;
    warnings: string[];
  };
  ocr_flags_open: number;
  review: {
    verdict: "READY_TO_BILL" | "FIX_FIRST";
    reasons: string[];
    findings: ClaimReview["findings"];
  };
  em_auto_corrected?: { from: string; to: string; reason: string } | null;
  corrections?: Array<{ kind: string; code: string; message: string }>;
};

export function buildRcmSummary(args: {
  report: Rec;
  recordText: string;
  checks: {
    findings: Finding[];
    lines: Array<{
      line: number | null;
      code: string;
      units: number;
      modifiers: string[];
      cms?: Record<string, string | number | null> | null;
    }>;
    rcm?: { em: unknown; em_audit: unknown; rules_version: string };
    coverage?: { checked: boolean; evaluated?: number; supported?: number };
  };
  pos?: string | null;
  memory: "trusted" | "cautionary" | "unknown";
  privacy: PrivacyCtx;
  ocrFlagsOpen: number;
  conversionFactor?: number;
  payer?: string | null;
  extracted?: unknown;
  corrections?: ClaimCorrectionResult;
}): RcmSummary {
  const r = args.report;
  const extracted = stampDocumentedMdm(args.extracted, args.recordText);
  const dx = (Array.isArray(r["diagnoses"]) ? r["diagnoses"] : []).filter(isRec);
  const procs = (Array.isArray(r["procedures"]) ? r["procedures"] : []).filter(isRec);
  const noEm = !claimLines(r).some((l) => isAnyEm(l.code));
  const gaps = (Array.isArray(r["documentation_gaps"]) ? r["documentation_gaps"] : [])
    .filter(isRec)
    .filter(
      (g) => !(noEm && EM_GAP.test(`${str(g["area"])} ${str(g["description"])}`)),
    ) as DocGap[];
  const evidence = locateEvidence(args.recordText, [
    ...dx.map((d) => ({ code: str(d["icd10_cm"]), quote: str(d["evidence_quote"]) })),
    ...procs.map((p) => ({
      code: str(p["cpt"] || p["hcpt"] || p["hcpcs"]),
      quote: str(p["evidence_quote"]),
    })),
  ]);
  // Deterministic claim review (pointers, G2211, QW, ECG, missed charges, documentation queries, verdict)
  const review: ClaimReview = reviewClaim({
    report: r,
    recordText: args.recordText,
    payer: args.payer ?? null,
    extracted,
    priorFindings: args.checks.findings,
    extraFindings: args.corrections?.findings ?? [],
  });

  const withDx = claimLines(r).filter((l) => lineHasSupportingDx(r, l)).length;
  const scores = computeScores({
    findings: [...args.checks.findings, ...review.findings],
    documentationGaps: gaps,
    procedureCount: procs.length,
    proceduresWithSupportingDx: withDx,
    ...(args.checks.coverage?.checked && (args.checks.coverage.evaluated ?? 0) > 0
      ? {
          lcdChecked: {
            checked: args.checks.coverage.evaluated ?? 0,
            covered: args.checks.coverage.supported ?? 0,
          },
        }
      : {}),
    unresolvedOcrFlags: args.ocrFlagsOpen,
    unverifiedEvidence: evidence.filter((e) => !e.verified).length,
    memory: args.memory,
  });
  const rvuLines = args.checks.lines.filter((l) => l.cms);
  const rvu = rvuLines.length
    ? estimateRvu({
        lines: rvuLines,
        pos: args.pos ?? null,
        conversionFactor: args.conversionFactor ?? 33.4009,
      })
    : null;
  return {
    scores,
    evidence,
    physician_queries: [...buildPhysicianQueries(gaps), ...review.queries],
    review: { verdict: review.verdict, reasons: review.reasons, findings: review.findings },
    rvu,
    memory: args.memory,
    em: args.checks.rcm?.em ?? null,
    em_audit: args.checks.rcm?.em_audit ?? null,
    rules_version: args.checks.rcm?.rules_version ?? null,
    privacy: {
      deidentified: true,
      vault_persisted: args.privacy.persisted,
      date_shift: true,
      stats: args.privacy.stats,
      warnings: args.privacy.warnings,
    },
    ocr_flags_open: args.ocrFlagsOpen,
    corrections: args.corrections?.corrections ?? [],
  };
}
export { gradeMemory };
