// src/lib/rcm/billable-claim.ts
// Canonical BillableClaim & Coverage Invariants P1-P14 (Parts 1 & 4 of General Coding Framework).
import { MODIFIER_51_EXCLUDED_RE } from "./rule-engine";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const s = (v: unknown) => (v == null ? "" : String(v).trim());

export type RejectedCodeEntry = {
  code: string;
  code_type: "CPT" | "HCPCS" | "ICD10";
  reason: string;
  rule_ref: string;
};

export type BillableLine = {
  line_number: number;
  code: string;
  code_type: "CPT" | "HCPCS";
  description: string;
  modifiers: string[];
  units: number;
  dx_pointers_zero_based: number[];
  dx_pointers_one_based: number[];
  place_of_service: string;
  reasoning: string;
  evidence_quote: string;
  evidence_verified: boolean;
  work_rvu: number;
};

export type BillableDiagnosis = {
  index_zero_based: number;
  index_one_based: number;
  icd10_cm: string;
  icd10_description: string;
  is_primary: boolean;
  evidence_quote: string;
  evidence_verified: boolean;
};

export type ValidationResult = {
  overall_status: "READY_TO_BILL" | "FIX_REQUIRED";
  verdict: "READY_TO_BILL" | "FIX_REQUIRED";
  banner_text: string;
  scores: {
    clean_claim: number;
    coding_accuracy: number;
    documentation: number;
  };
  score_notes: string[];
  denial_risk: {
    level: "Low" | "Moderate" | "High";
    reasons: string[];
  };
  invariants_passed: boolean;
  invariant_violations: string[];
  blocking_issues: string[];
};

export type BillableClaim = {
  claim_form: "CMS-1500" | "UB-04" | null;
  payer: string | null;
  primary_diagnosis_index_zero_based: number;
  diagnoses: BillableDiagnosis[];
  procedures: BillableLine[];
  rejected: RejectedCodeEntry[];
  corrections: unknown[];
  queries: unknown[];
  validation_result: ValidationResult;
};

export function buildCanonicalBillableClaim(args: {
  report: Rec;
  blockingIssues: string[];
  unverifiedCount: number;
  payer?: string | null;
  claimForm?: "CMS-1500" | "UB-04" | null;
  inpatientFacility?: boolean;
  sourceNote?: string;
}): BillableClaim {
  const { report, blockingIssues, unverifiedCount } = args;
  const rawDx = (Array.isArray(report["diagnoses"]) ? report["diagnoses"] : []).filter(isRec);
  const rawProcs = args.inpatientFacility
    ? []
    : (Array.isArray(report["procedures"]) ? report["procedures"] : []).filter(isRec);
  const rawRejected = (
    Array.isArray(report["rejected_codes"]) ? report["rejected_codes"] : []
  ).filter(isRec);

  const rcm = isRec(report["rcm_summary"]) ? (report["rcm_summary"] as Rec) : null;
  const corrections = Array.isArray(rcm?.["corrections"]) ? (rcm!["corrections"] as unknown[]) : [];
  const queries = Array.isArray(rcm?.["physician_queries"])
    ? (rcm!["physician_queries"] as unknown[])
    : Array.isArray(rcm?.["queries"])
      ? (rcm!["queries"] as unknown[])
      : [];

  const invariantViolations: string[] = [];

  const diagnoses: BillableDiagnosis[] = rawDx.map((d, idx) => ({
    index_zero_based: idx,
    index_one_based: idx + 1,
    icd10_cm: s(d["icd10_cm"]).toUpperCase(),
    icd10_description: s(d["icd10_description"]),
    is_primary: idx === 0,
    evidence_quote: s(d["evidence_quote"]),
    evidence_verified: d["evidence_verified"] !== false,
  }));

  let primaryZero = Number(report["primary_diagnosis_index"] ?? 0);
  if (!Number.isInteger(primaryZero) || primaryZero < 0 || primaryZero >= diagnoses.length) {
    primaryZero = 0;
  }
  diagnoses.forEach((d, idx) => {
    d.is_primary = idx === primaryZero;
  });

  const rvuItems =
    rcm && isRec(rcm["rvu"]) && Array.isArray((rcm["rvu"] as Rec)["items"])
      ? ((rcm["rvu"] as Rec)["items"] as Rec[])
      : [];

  const procedures: BillableLine[] = rawProcs.map((p, idx) => {
    const code = s(p["cpt"] || p["hcpcs"]).toUpperCase();
    const isHcpcs = /^[A-V]\d{4}$/.test(code);
    if (isHcpcs) {
      p["hcpcs"] = code;
      p["cpt"] = null;
    } else {
      p["cpt"] = code;
      p["hcpcs"] = null;
    }

    const rawPtrs = Array.isArray(p["dx_pointers"])
      ? (p["dx_pointers"] as unknown[]).map(Number)
      : [];

    let zeroPtrs = rawPtrs
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= diagnoses.length)
      .map((n) => n - 1);

    if (zeroPtrs.length === 0 && diagnoses.length > 0) {
      zeroPtrs = [primaryZero];
      invariantViolations.push(
        `P3: Line ${idx + 1} (${code}) had no valid pointer; linked to primary diagnosis.`,
      );
    }

    const onePtrs = [...new Set(zeroPtrs)].slice(0, 4).map((z) => z + 1);
    const cleanZeroPtrs = onePtrs.map((o) => o - 1);

    p["dx_pointers"] = onePtrs;
    p["line_number"] = idx + 1;

    const mods = (Array.isArray(p["modifiers"]) ? p["modifiers"] : [])
      .map((m) => s(isRec(m) ? m["code"] : m).toUpperCase())
      .filter(Boolean);

    const rvuMatch = rvuItems.find((item) => s(item["code"]).toUpperCase() === code);

    return {
      line_number: idx + 1,
      code,
      code_type: isHcpcs ? "HCPCS" : "CPT",
      description: s(p["description"]),
      modifiers: mods,
      units: Number(isRec(p["units"]) ? (p["units"] as Rec)["value"] : p["units"]) || 1,
      dx_pointers_zero_based: cleanZeroPtrs,
      dx_pointers_one_based: onePtrs,
      place_of_service: s(p["place_of_service"]) || (args.sourceNote ? "" : "11"),
      reasoning: s(p["reasoning"]),
      evidence_quote: s(p["evidence_quote"]),
      evidence_verified: p["evidence_verified"] !== false,
      work_rvu: Number(rvuMatch?.["rvu"] ?? 0),
    };
  });

  // CMS-1500 allows at most 4 diagnosis pointers per service line. Make the E/M line carry the highest-ranked
  // diagnoses (claim order = clinical priority), so a lower-ranked dx never displaces a higher-ranked one.
  const MAX_POINTERS = 4;
  const emIdx = procedures.findIndex((l) => /^99(2\d\d|[34]\d\d)$/.test(l.code));
  const setPointers = (lineIdx: number, zero: number[]) => {
    const line = procedures[lineIdx]!;
    line.dx_pointers_zero_based = zero;
    line.dx_pointers_one_based = zero.map((z) => z + 1);
    const raw = rawProcs[lineIdx];
    if (raw) raw["dx_pointers"] = line.dx_pointers_one_based;
  };
  if (emIdx >= 0) {
    const used = new Set<number>(procedures.flatMap((l) => l.dx_pointers_zero_based));
    const elsewhere = new Set<number>(
      procedures.flatMap((l, i) => (i === emIdx ? [] : l.dx_pointers_zero_based)),
    );
    const ptrs = [...procedures[emIdx]!.dx_pointers_zero_based];
    let changed = false;
    for (const dx of diagnoses) {
      const u = dx.index_zero_based;
      if (used.has(u)) continue;
      if (ptrs.length < MAX_POINTERS) {
        ptrs.push(u);
        used.add(u);
        changed = true;
        continue;
      }
      // Replace the lowest-ranked E/M pointer (never the first one) that no other line needs.
      let worstPos = -1;
      for (let pos = 1; pos < ptrs.length; pos++) {
        const z = ptrs[pos]!;
        if (z > u && !elsewhere.has(z) && (worstPos < 0 || z > ptrs[worstPos]!)) worstPos = pos;
      }
      if (worstPos >= 0) {
        used.delete(ptrs[worstPos]!);
        ptrs[worstPos] = u;
        used.add(u);
        changed = true;
      }
    }
    if (changed) setPointers(emIdx, ptrs);
  }

  if (procedures.length > 0) {
    // A diagnosis can only be reported as unlinked when every line already holds 4 pointers (CMS-1500 limit).
    const hasCapacity =
      emIdx >= 0
        ? procedures[emIdx]!.dx_pointers_zero_based.length < MAX_POINTERS
        : procedures.some((l) => l.dx_pointers_zero_based.length < MAX_POINTERS);
    const pointedZero = new Set<number>();
    for (const line of procedures) {
      for (const z of line.dx_pointers_zero_based) pointedZero.add(z);
    }
    for (const dx of diagnoses) {
      if (!pointedZero.has(dx.index_zero_based) && hasCapacity) {
        invariantViolations.push(
          `P4: Diagnosis ${dx.icd10_cm} (#${dx.index_one_based}) is not linked to any procedure line.`,
        );
      }
    }
  }

  // P5 Auto-Resolution: Prune any code that is now on the active billable claim from rejected_codes
  const billedSet = new Set([
    ...procedures.map((p) => p.code),
    ...diagnoses.map((d) => d.icd10_cm),
  ]);
  const filteredRejected = rawRejected.filter((r) => !billedSet.has(s(r["code"]).toUpperCase()));
  report["rejected_codes"] = filteredRejected;

  const rejected: RejectedCodeEntry[] = filteredRejected.map((r) => {
    const code = s(r["code"]).toUpperCase();
    const inferredType: "CPT" | "HCPCS" | "ICD10" = /^[A-TV-Z]\d{2}/.test(code)
      ? "ICD10"
      : /^[A-V]\d{4}$/.test(code)
        ? "HCPCS"
        : "CPT";
    return {
      code,
      code_type: (s(r["code_type"]) as "CPT" | "HCPCS" | "ICD10") || inferredType,
      reason: s(r["reason"]) || "Excluded per coding guidelines",
      rule_ref: s(r["rule_ref"]) || "AMA CPT / ICD-10-CM Coding Guidelines",
    };
  });

  for (const r of rejected) {
    if (billedSet.has(r.code)) {
      invariantViolations.push(`P5: Code ${r.code} appears in both billable and rejected lists.`);
    }
    if (!r.reason || !r.rule_ref) {
      invariantViolations.push(`P6: Rejected code ${r.code} is missing reason or rule_ref.`);
    }
  }

  const openQueriesCount = queries.length;
  if (unverifiedCount > 0) {
    invariantViolations.push(
      `P8: ${unverifiedCount} code(s) have unverified or non-verbatim evidence.`,
    );
  }
  if (openQueriesCount > 0) {
    invariantViolations.push(
      `P9: ${openQueriesCount} open physician quer${openQueriesCount === 1 ? "y requires" : "ies require"} review.`,
    );
  }

  // P10: New patient note cannot bill established E/M (99212-99215)
  const noteLower = (args.sourceNote ?? "").toLowerCase();
  if (/\bnew\s+patient\b/.test(noteLower) && procedures.some((p) => /^9921[2-5]$/.test(p.code))) {
    invariantViolations.push(
      "P10: Established-patient E/M (99212–99215) billed on a documented New Patient encounter.",
    );
  }

  // P11: Modifier 51 cannot appear on excluded families or highest-RVU primary surgery
  const eligibleSurgeries = procedures.filter(
    (p) => !MODIFIER_51_EXCLUDED_RE.test(p.code) && p.work_rvu > 0,
  );
  const highestSurgicalRvu = eligibleSurgeries.reduce((max, p) => Math.max(max, p.work_rvu), 0);
  for (const line of procedures) {
    if (line.modifiers.includes("51")) {
      if (MODIFIER_51_EXCLUDED_RE.test(line.code)) {
        invariantViolations.push(
          `P11: Modifier 51 erroneously applied to excluded code family ${line.code}.`,
        );
      } else if (eligibleSurgeries.length >= 2 && line.work_rvu === highestSurgicalRvu) {
        invariantViolations.push(
          `P11: Modifier 51 erroneously applied to primary highest-RVU procedure ${line.code}.`,
        );
      }
    }
  }

  // P12: CPT descriptor must not be empty
  for (const line of procedures) {
    if (!line.code) {
      invariantViolations.push(
        `P15: Procedure line ${line.line_number} has no CPT/HCPCS code and cannot be treated as a completed billable service.`,
      );
    }
    if (!line.description || line.description.length < 5) {
      invariantViolations.push(
        `P12: Procedure ${line.code} is missing an official CMS CPT descriptor.`,
      );
    }
  }

  // P13: Global period return-to-OR must carry Modifier 78 (complication) or 79 (unrelated)
  const inGlobalReturnToOr =
    /\b(\d{1,2}[- ]day\s+global|post[- ]op(?:erative)?)\b/.test(noteLower) &&
    /\breturn(?:ed|ing)?\s+to\s+(?:the\s+)?(?:operating\s+room|or)\b/.test(noteLower);
  if (
    inGlobalReturnToOr &&
    procedures.some(
      (p) =>
        !/^99\d{3}$/.test(p.code) && !p.modifiers.includes("78") && !p.modifiers.includes("79"),
    )
  ) {
    invariantViolations.push(
      "P13: Return to operating room during global postoperative period requires Modifier 78 or 79.",
    );
  }

  // Fix (A) — P14: Stale code reference validator in line reasoning
  const activeProcCodeSet = new Set(procedures.map((p) => p.code));
  for (const line of procedures) {
    const mentionedCodes = line.reasoning.match(/\b\d{5}\b/g) ?? [];
    for (const found of mentionedCodes) {
      if (found !== line.code && !activeProcCodeSet.has(found)) {
        invariantViolations.push(
          `P14: Line ${line.line_number} (${line.code}) reasoning contains stale CPT reference ${found}.`,
        );
      }
    }
  }

  const scrubbingChecks =
    isRec(report["scrubbing"]) && Array.isArray((report["scrubbing"] as Rec)["checks"])
      ? ((report["scrubbing"] as Rec)["checks"] as unknown[]).filter(isRec)
      : [];
  const notCheckedIssues = scrubbingChecks
    .filter((c) => s(c["status"]).toUpperCase() === "NOT_CHECKED")
    .map((c) => `${s(c["check"])}: ${s(c["detail"])}`);
  const failedScrubbingIssues = scrubbingChecks
    .filter((c) => ["FAIL", "ERROR"].includes(s(c["status"]).toUpperCase()))
    .map((c) => `${s(c["check"])}: ${s(c["detail"])}`);

  const inpatientBlockers = args.inpatientFacility
    ? [
        "Inpatient facility claims require separately validated ICD-10-PCS procedure coding; this pipeline cannot establish a billable institutional claim.",
      ]
    : [];
  const canonicalBlockingIssues = [...new Set([...blockingIssues, ...inpatientBlockers])];
  const allBlockers = [
    ...new Set([
      ...canonicalBlockingIssues,
      ...invariantViolations,
      ...failedScrubbingIssues,
      ...notCheckedIssues,
    ]),
  ];
  const isReady = allBlockers.length === 0 && procedures.length > 0 && diagnoses.length > 0;

  // Fix (D): Unified, transparent scoring so clean_claim and coding_accuracy reflect the exact same issue set
  const scoreNotes: string[] = [];
  if (isReady) {
    scoreNotes.push(
      "All deterministic coding, NCCI, MUE, pointer, and narrative checks passed (100/100).",
    );
    if (corrections.length > 0) {
      scoreNotes.push(
        `${corrections.length} deterministic rule alignment${corrections.length === 1 ? "" : "s"} applied cleanly prior to final validation (0 penalty).`,
      );
    }
  } else {
    if (blockingIssues.length > 0) {
      scoreNotes.push(
        `-${blockingIssues.length * 10} pts: ${blockingIssues.length} blocking validation issue(s).`,
      );
    }
    if (invariantViolations.length > 0) {
      scoreNotes.push(
        `-${invariantViolations.length * 10} pts: ${invariantViolations.length} claim invariant violation(s).`,
      );
    }
    if (unverifiedCount > 0) {
      scoreNotes.push(
        `-${unverifiedCount * 15} pts: ${unverifiedCount} unverified evidence quote(s).`,
      );
    }
    if (openQueriesCount > 0) {
      scoreNotes.push(
        `-${openQueriesCount * 8} pts: ${openQueriesCount} open physician quer${openQueriesCount === 1 ? "y" : "ies"}.`,
      );
    }
    if (notCheckedIssues.length > 0) {
      scoreNotes.push(
        `-${notCheckedIssues.length * 5} pts: ${notCheckedIssues.length} mandatory check(s) not verified (NOT_CHECKED).`,
      );
    }
  }

  const issueDeduction =
    unverifiedCount * 15 +
    blockingIssues.length * 10 +
    invariantViolations.length * 10 +
    openQueriesCount * 8 +
    notCheckedIssues.length * 5;

  const cleanClaimScore = isReady ? 100 : Math.min(95, Math.max(40, 100 - issueDeduction));
  const codingAccuracy = isReady
    ? 100
    : Math.max(40, 100 - (blockingIssues.length + invariantViolations.length) * 10);
  const documentationScore = isReady
    ? 100
    : Math.max(40, 100 - unverifiedCount * 15 - openQueriesCount * 10);

  const denialRiskLevel: "Low" | "Moderate" | "High" =
    allBlockers.length === 0
      ? "Low"
      : blockingIssues.length > 0 || invariantViolations.length > 0 || unverifiedCount > 0
        ? "High"
        : "Moderate";

  const validationResult: ValidationResult = {
    overall_status: isReady ? "READY_TO_BILL" : "FIX_REQUIRED",
    verdict: isReady ? "READY_TO_BILL" : "FIX_REQUIRED",
    banner_text: isReady
      ? corrections.length > 0
        ? `Ready to bill (${corrections.length} rule-based auto-correction logged)`
        : "All checks passed — Ready to bill"
      : `Review required (${allBlockers.length} item${allBlockers.length === 1 ? "" : "s"} need attention)`,
    scores: {
      clean_claim: cleanClaimScore,
      coding_accuracy: codingAccuracy,
      documentation: documentationScore,
    },
    score_notes: scoreNotes,
    denial_risk: {
      level: denialRiskLevel,
      reasons: allBlockers,
    },
    invariants_passed: invariantViolations.length === 0,
    invariant_violations: invariantViolations,
    blocking_issues: canonicalBlockingIssues,
  };

  return {
    claim_form: args.claimForm === undefined ? "CMS-1500" : args.claimForm,
    payer: args.payer ?? null,
    primary_diagnosis_index_zero_based: primaryZero,
    diagnoses,
    procedures,
    rejected,
    corrections,
    queries,
    validation_result: validationResult,
  };
}
