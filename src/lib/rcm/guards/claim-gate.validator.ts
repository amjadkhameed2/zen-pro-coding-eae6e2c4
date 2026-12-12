// src/lib/rcm/guards/claim-gate.validator.ts

import { verifyEvidenceAndSpecificity } from "./evidence-specificity.guard";
import { enforceGeneralBillingModifiers, AutoCorrection } from "./modifier-and-em.guard";

export function computeExactAge(dobIso: string, dosIso: string): number | null {
  const dob = new Date(dobIso);
  const dos = new Date(dosIso);
  if (isNaN(dob.getTime()) || isNaN(dos.getTime())) return null;
  let age = dos.getFullYear() - dob.getFullYear();
  const m = dos.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && dos.getDate() < dob.getDate())) {
    age--;
  }
  return age;
}

export function runFinalClaimGate(sourceNote: string, rawReport: any, meta?: { dob?: string; dosList?: string[] }) {
  const report = structuredClone(rawReport);
  const diagnoses = report.diagnoses || [];
  const procedures = report.procedures || [];
  const corrections: AutoCorrection[] = report.rcm_summary?.corrections || [];
  const blockingIssues: string[] = [];

  // 1. Validate & Sanitize Diagnosis Pointers (Fixes 1-based vs 0-based & out-of-bounds bugs)
  const maxDxIndex = diagnoses.length;
  for (const proc of procedures) {
    proc.dx_pointers = (proc.dx_pointers || []).filter(
      (ptr: number) => Number.isInteger(ptr) && ptr >= 1 && ptr <= maxDxIndex
    );
    if (proc.dx_pointers.length === 0 && maxDxIndex > 0) {
      proc.dx_pointers = [1]; // Default to primary Dx
      blockingIssues.push(`Line ${proc.line_number} (${proc.cpt}) had invalid pointers; defaulted to Dx #1.`);
    }
  }

  // Remove impossible review findings (e.g., "primary is #2" when only 1 Dx exists)
  if (report.rcm_summary?.review?.findings) {
    report.rcm_summary.review.findings = report.rcm_summary.review.findings.filter((f: any) => {
      const match = f.message?.match(/#(\d+)/);
      if (match && parseInt(match[1], 10) > maxDxIndex) return false;
      return true;
    });
  }

  // 2. Verify All Evidence Quotes & Specificity
  let unverifiedCount = 0;
  for (const dx of diagnoses) {
    const res = verifyEvidenceAndSpecificity(sourceNote, dx.icd10_cm, dx.evidence_quote);
    dx.evidence_verified = res.verified;
    if (!res.verified) {
      unverifiedCount++;
      blockingIssues.push(`Dx ${dx.icd10_cm}: ${res.reason}`);
    }
  }

  // 3. Apply Deterministic Modifier & E/M Rules
  report.procedures = enforceGeneralBillingModifiers(sourceNote, procedures, corrections, blockingIssues);

  // 4. Exact Age Calculation
  if (meta?.dob && meta?.dosList?.[0]) {
    const exactAge = computeExactAge(meta.dob, meta.dosList[0]);
    if (exactAge !== null) {
      report.patient_age_verified = exactAge;
    }
  }

  // 5. Single Source of Truth for Scores, Verdict & Compliance Banner (Zero Contradictions)
  const hasCorrections = corrections.length > 0;
  const hasIssues = blockingIssues.length > 0 || unverifiedCount > 0;

  if (hasIssues || hasCorrections) {
    report.final_recommendation = {
      ...report.final_recommendation,
      verdict: "FIX_REQUIRED",
      ai_verdict: "FIX_REQUIRED",
      missing_items: blockingIssues,
      statement: `Requires review: ${blockingIssues.length} blocking issue(s), ${unverifiedCount} unverified evidence quote(s), ${corrections.length} auto-correction(s).`,
    };

    if (report.compliance_validation) {
      report.compliance_validation.overall = "FIX_REQUIRED";
      report.compliance_validation.required_changes = [
        ...(report.compliance_validation.required_changes || []),
        ...blockingIssues,
        ...corrections.map((c) => `${c.code}: ${c.reason}`),
      ];
    }

    // Adjust scores honestly so UI never shows "100/100" alongside errors
    const penalty = unverifiedCount * 15 + blockingIssues.length * 10 + corrections.length * 5;
    const adjustedScore = Math.max(40, 100 - penalty);

    report.confidence_score = {
      label: adjustedScore >= 85 ? "Moderate" : "Low",
      value: adjustedScore,
      uncertainties: blockingIssues,
      how_to_resolve: "Review flagged evidence quotes and auto-applied modifiers before billing.",
    };

    if (report.rcm_summary?.scores) {
      report.rcm_summary.scores.overall = adjustedScore;
      report.rcm_summary.scores.label = "Review required";
    }

    report.denial_risk = {
      level: unverifiedCount > 0 ? "High" : "Moderate",
      top_reasons: blockingIssues.length > 0 ? blockingIssues : corrections.map((c) => c.reason),
    };
  }

  if (report.rcm_summary) {
    report.rcm_summary.corrections = corrections;
  }

  return report;
}
