// src/lib/rcm/guards/claim-gate.validator.ts
import { verifyLcdNcdMedicalNecessity } from "./lcd-ncd-coverage.guard";
import { getCptMetadataFromTurso, resolveSpecificIcdFromTurso } from "./turso-grounding";
import { applyUniversalCmsRules } from "./universal-cms-rules.guard";
import { runDeterministicRuleEngine } from "../rule-engine";
import { buildCanonicalBillableClaim } from "../billable-claim";
import { autoCorrectEm, reviewClaim, sanitizeValidation } from "../claim-review";

function normalizeText(str: string): string {
  return str.toLowerCase().replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

export function computeExactAge(dobIso: string, dosIso: string): number | null {
  const dob = new Date(dobIso);
  const dos = new Date(dosIso);
  if (isNaN(dob.getTime()) || isNaN(dos.getTime())) return null;
  let age = dos.getFullYear() - dob.getFullYear();
  const m = dos.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && dos.getDate() < dob.getDate())) age--;
  return age;
}

export async function runFinalClaimGate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  sourceNote: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rawReport: any,
  meta?: { dob?: string; dosList?: string[]; payer?: string | null; claimForm?: "CMS-1500" | "UB-04" },
) {
  try {
    return await runFinalClaimGateWithTurso(turso, sourceNote, rawReport, meta);
  } catch (error) {
    console.error("[Final claim gate] CMS/Turso checks failed:", error);
    const report = structuredClone(rawReport);
    const warning =
      "CMS reference database checks could not complete. Verify the Turso connection before billing.";

    const recommendation =
      report.final_recommendation && typeof report.final_recommendation === "object"
        ? report.final_recommendation
        : {};
    report.final_recommendation = {
      ...recommendation,
      verdict: "FIX_REQUIRED",
      ai_verdict: "FIX_REQUIRED",
      missing_items: [
        ...(Array.isArray(recommendation.missing_items) ? recommendation.missing_items : []),
        warning,
      ],
      statement: warning,
    };
    if (report.compliance_validation) {
      const requiredChanges = report.compliance_validation.required_changes;
      report.compliance_validation.overall = "FIX_REQUIRED";
      report.compliance_validation.required_changes = [
        ...(Array.isArray(requiredChanges) ? requiredChanges : []),
        warning,
      ];
    }
    const review = report.rcm_summary?.review;
    if (review && typeof review === "object") {
      review.verdict = "FIX_FIRST";
      review.reasons = [...(Array.isArray(review.reasons) ? review.reasons : []), warning];
      review.findings = [
        ...(Array.isArray(review.findings) ? review.findings : []),
        {
          severity: "info",
          area: "cms",
          message: warning,
          suggestion: "Ask an administrator to check Admin → Integrations → Test database connection.",
        },
      ];
    }
    return report;
  }
}

async function runFinalClaimGateWithTurso(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  sourceNote: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rawReport: any,
  meta?: { dob?: string; dosList?: string[]; payer?: string | null; claimForm?: "CMS-1500" | "UB-04" },
) {
  const report = structuredClone(rawReport);
  const normSource = normalizeText(sourceNote);
  const diagnoses = report.diagnoses || [];
  const procedures = report.procedures || [];
  const corrections = report.rcm_summary?.corrections || [];
  const blockingIssues: string[] = [];

  // 1. Validate ICD-10 Existence, Specificity (via Turso `icd10_codes`) & Verbatim Evidence (Law 4)
  let unverifiedCount = 0;
  for (const dx of diagnoses) {
    try {
      const dbCheck = await turso.execute({
        sql: `SELECT code, is_billable, long_description FROM icd10_codes WHERE code = ? LIMIT 1`,
        args: [dx.icd10_cm],
      });
      if (dbCheck.rows.length === 0) {
        blockingIssues.push(`Invalid ICD-10 code ${dx.icd10_cm}: Does not exist in CMS FY2027 ICD-10-CM table.`);
      } else {
        const isBillable = Number(dbCheck.rows[0].is_billable);
        let officialDesc = String(dbCheck.rows[0].long_description || "");
        let officialLower = officialDesc.toLowerCase();

        // General Turso ICD-10 Specificity Upgrade
        const specificMatch = await resolveSpecificIcdFromTurso(
          turso,
          String(dx.icd10_cm),
          officialDesc,
          `${String(dx.evidence_quote || "")} ${String(dx.reasoning || "")}`,
        );
        if (specificMatch) {
          const oldCode = dx.icd10_cm;
          dx.icd10_cm = specificMatch.code;
          officialDesc = specificMatch.description;
          officialLower = officialDesc.toLowerCase();
          corrections.push({
            line: 1,
            code: dx.icd10_cm,
            before: oldCode,
            after: dx.icd10_cm,
            rule_ref: "ICD-10-CM Official Specificity Rule (Turso DB)",
            reason: `Upgraded unspecified ${oldCode} to specific ${dx.icd10_cm} ("${officialDesc}") from Turso icd10_codes.`,
            applied_by: "RuleEngine",
            timestamp: new Date().toISOString(),
          });
        }

        dx.icd10_description = officialDesc;

        if (isBillable === 0) {
          blockingIssues.push(`Non-billable header ICD-10 code ${dx.icd10_cm}: Requires higher specificity.`);
        }

        // Specificity contradiction check (Positive vs Negative findings)
        const criticalComplications = ["perforation", "gangrene", "abscess", "obstruction", "rupture"];
        for (const comp of criticalComplications) {
          const codeRequiresComp =
            officialLower.includes(comp) && !officialLower.includes(`without ${comp}`) && !officialLower.includes(`or ${comp}`);
          const noteDeniesComp =
            normSource.includes(`without ${comp}`) ||
            (normSource.includes(`without evidence of`) && normSource.includes(comp)) ||
            normSource.includes(`no ${comp}`) ||
            (normSource.includes(`or ${comp}`) && normSource.includes("without"));

          if (codeRequiresComp && (noteDeniesComp || !normSource.includes(comp))) {
            const rootPrefix = String(dx.icd10_cm).slice(0, 3);
            const siblings = await turso.execute({
              sql: `SELECT code, long_description FROM icd10_codes WHERE code LIKE ? AND is_billable = 1 ORDER BY code ASC`,
              args: [`${rootPrefix}%`],
            });

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const safeSibling = (siblings.rows ?? []).find((row: any) => {
              const sDesc = String(row.long_description || "").toLowerCase();
              const hasDeniedComp = criticalComplications.some(
                (c) => sDesc.includes(c) && !sDesc.includes(`without ${c}`) && !sDesc.includes(`or ${c}`) && !normSource.includes(c),
              );
              const basePhrase = officialLower.split(/\bwith\b/)[0].trim();
              return !hasDeniedComp && basePhrase.length > 4 && sDesc.includes(basePhrase);
            });

            if (safeSibling) {
              const oldCode = dx.icd10_cm;
              dx.icd10_cm = String(safeSibling.code);
              dx.icd10_description = String(safeSibling.long_description);
              corrections.push({
                line: 1,
                code: dx.icd10_cm,
                before: oldCode,
                after: dx.icd10_cm,
                rule_ref: "ICD-10-CM Specificity Rule",
                reason: `Auto-corrected over-specific ${oldCode} to ${dx.icd10_cm} ("${dx.icd10_description}") to match clinical documentation.`,
                applied_by: "RuleEngine",
                timestamp: new Date().toISOString(),
              });
              break;
            } else {
              blockingIssues.push(
                `Specificity mismatch on ${dx.icd10_cm} ("${officialDesc}"): Clinical note does NOT support "${comp}".`,
              );
            }
          }
        }
      }
    } catch {
      // Safe fallback
    }

    // Law 4: Verbatim evidence check
    const rawQuote = String(dx.evidence_quote || "").trim();
    const normQuote = normalizeText(rawQuote);
    if (!normQuote || /(\.{3}|…)/.test(rawQuote) || !normSource.includes(normQuote)) {
      dx.evidence_verified = false;
      unverifiedCount++;
      blockingIssues.push(`Dx ${dx.icd10_cm}: Evidence quote is altered, truncated with ellipsis, or missing from source note.`);
    } else {
      dx.evidence_verified = true;
    }
  }

  // 2. Run Turso Universal CMS Rules (Descriptor matching + Coverage recovery) & Deterministic Rule Engine
  await applyUniversalCmsRules(turso, sourceNote, procedures, corrections, blockingIssues, meta?.dosList?.[0], diagnoses);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cptList = procedures.map((p: any) => p.cpt).filter(Boolean);
  const cptMetaMap = await getCptMetadataFromTurso(turso, cptList);

  runDeterministicRuleEngine({
    sourceNote,
    procedures,
    diagnoses,
    cptMetaMap,
    corrections,
    blockingIssues,
  });
const emCategoryFix = autoCorrectEm(report, report.extracted_data ?? null, /medicare/i.test(meta?.payer ?? ""), sourceNote);
if (emCategoryFix.change) {
  report.procedures = emCategoryFix.report.procedures;
  corrections.push({
    line: 1,
    code: emCategoryFix.change.to,
    before: emCategoryFix.change.from,
    after: emCategoryFix.change.to,
    rule_ref: "AMA CPT E/M Patient Status & Setting Rule",
    reason: emCategoryFix.change.reason,
    applied_by: "RuleEngine",
    timestamp: new Date().toISOString(),
  });
}

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const emLine = procedures.find((p: any) => /^992(0[2-5]|1[1-5]|2[1-3]|8[1-5])$/.test(p.cpt));

  const hasClinicalEval =
    (normSource.includes("history of present illness") || normSource.includes("chief complaint")) &&
    (normSource.includes("physical exam") || normSource.includes("examination")) &&
    normSource.includes("medical decision making");

  if (!emLine && hasClinicalEval) {
    const mdm = normSource.includes("medical decision making: high") || normSource.includes("high complexity")
      ? "high"
      : normSource.includes("medical decision making: low") || normSource.includes("low complexity")
      ? "low"
      : "moderate";

    const pos = String(procedures[0]?.place_of_service || "");
    const isInpatient = pos === "21" || normSource.includes("inpatient") || normSource.includes("admitted");
    const isEd = pos === "23" || normSource.includes("emergency department");
    const isNewPatient = normSource.includes("new patient");

    let selectedEm = "99214";
    let emDesc = "Office or other outpatient visit, established patient";

    if (isInpatient) {
      selectedEm = mdm === "high" ? "99223" : mdm === "low" ? "99221" : "99222";
      emDesc = `Initial hospital inpatient or observation care (${mdm} MDM)`;
    } else if (isEd) {
      selectedEm = mdm === "high" ? "99285" : mdm === "low" ? "99283" : "99284";
      emDesc = `Emergency department visit (${mdm} MDM)`;
    } else if (isNewPatient) {
      selectedEm = mdm === "high" ? "99205" : mdm === "low" ? "99203" : "99204";
      emDesc = `Office or other outpatient visit, new patient (${mdm} MDM)`;
    } else {
      selectedEm = mdm === "high" ? "99215" : mdm === "low" ? "99213" : "99214";
      emDesc = `Office or other outpatient visit, established patient (${mdm} MDM)`;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const hasMajor90Day = procedures.some((p: any) => cptMetaMap[p.cpt]?.glob_days === "090") || normSource.includes("decision for surgery");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const hasMinorProc = procedures.some((p: any) => ["000", "010", "XXX"].includes(cptMetaMap[p.cpt]?.glob_days || ""));

    const autoModifiers: Array<{ code: string; rationale: string }> = [];
    if (hasMajor90Day && !normSource.includes("post-op")) {
      autoModifiers.push({ code: "57", rationale: "Decision for major surgery (90-day global) per CMS Pub 100-04, Ch 12, §40.2." });
    } else if (hasMinorProc) {
      autoModifiers.push({ code: "25", rationale: "Significant, separately identifiable E/M service on same day as procedure/diagnostic." });
    }

    procedures.unshift({
      cpt: selectedEm,
      hcpcs: null,
      units: { value: 1, source: "Clinical Evaluation & MDM", rationale: `Documented HPI, Exam, and ${mdm} MDM.` },
      modifiers: autoModifiers,
      reasoning: `Separately documented ${emDesc} alongside same-day services.`,
      confidence: "High",
      source_ref: "HPI / Exam / MDM",
      description: emDesc,
      dx_pointers: [1],
      line_number: 1,
      evidence_quote: "Medical Decision Making",
      place_of_service: isInpatient ? "21" : isEd ? "23" : "11",
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    procedures.forEach((p: any, idx: number) => {
      p.line_number = idx + 1;
    });

    const modLabel = autoModifiers.length ? `-${autoModifiers[0].code}` : "";
    corrections.push({
      line: 1,
      code: `${selectedEm}${modLabel}`,
      before: "(missing E/M)",
      after: `${selectedEm}${modLabel}`,
      rule_ref: hasMajor90Day ? "CMS Pub 100-04, Ch 12, §40.2" : "CPT Appendix A / NCCI Ch. 1",
      reason: `Auto-added ${selectedEm}${modLabel} (${emDesc}) based on documented HPI, Exam, and MDM.`,
      applied_by: "RuleEngine",
      timestamp: new Date().toISOString(),
    });
  }

  // Align primary_diagnosis_index with primary service line's first pointer & strip Z23 from E/M pointers
  const z23OneBased =
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    diagnoses.findIndex((d: any) => String(d.icd10_cm).toUpperCase() === "Z23") + 1;
  if (emLine && Array.isArray(emLine.dx_pointers) && z23OneBased > 0 && emLine.dx_pointers.length > 1) {
    emLine.dx_pointers = emLine.dx_pointers.filter((p: number) => p !== z23OneBased);
  }
  const primaryServiceLine = emLine || procedures[0];
  if (primaryServiceLine && Array.isArray(primaryServiceLine.dx_pointers) && primaryServiceLine.dx_pointers.length > 0) {
    const firstPtrZero = Number(primaryServiceLine.dx_pointers[0]) - 1;
    if (firstPtrZero >= 0 && firstPtrZero < diagnoses.length) {
      report.primary_diagnosis_index = firstPtrZero;
    }
  }

  for (const proc of procedures) {
    const pos = String(proc.place_of_service || "");
    if (pos === "21" || pos === "23") {
      if (proc.cpt === "93000") {
        proc.cpt = "93010";
        proc.description = "Electrocardiogram, routine ECG with at least 12 leads; interpretation and report only";
        corrections.push({
          line: proc.line_number,
          code: "93010",
          before: "93000",
          after: "93010",
          rule_ref: "CMS PFS POS 21/23 Professional Component Rule",
          reason: "Converted global ECG 93000 to professional interpretation 93010 in facility setting.",
          applied_by: "RuleEngine",
          timestamp: new Date().toISOString(),
        });
      } else if (proc.cpt) {
        const pcCheck = await turso.execute({
          sql: `SELECT 1 FROM cpt_codes WHERE hcpcs = ? AND mod = '26' LIMIT 1`,
          args: [proc.cpt],
        });
        if ((pcCheck.rows ?? []).length > 0) {
          proc.modifiers = proc.modifiers || [];
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          if (!proc.modifiers.some((m: any) => m.code === "26")) {
            proc.modifiers.push({
              code: "26",
              rationale: "Professional component only in facility setting (CMS PFS PC/TC indicator).",
            });
            corrections.push({
              line: proc.line_number,
              code: `${proc.cpt}-26`,
              before: proc.cpt,
              after: `${proc.cpt}-26`,
              rule_ref: "CMS PFS POS 21/23 Professional Component (-26)",
              reason: `Appended modifier -26 per CMS PFS PC/TC rules in facility POS ${pos}.`,
              applied_by: "RuleEngine",
              timestamp: new Date().toISOString(),
            });
          }
        }
      }
    }

    // Verify procedure evidence quote verbatim
    const pQuote = String(proc.evidence_quote || "").trim();
    const pNorm = normalizeText(pQuote);
    if (!pNorm || /(\.{3}|…)/.test(pQuote) || !normSource.includes(pNorm)) {
      proc.evidence_verified = false;
      unverifiedCount++;
      blockingIssues.push(`Line ${proc.line_number} (${proc.cpt}): Evidence quote is missing, truncated, or not verbatim.`);
    } else {
      proc.evidence_verified = true;
    }
  }

  await verifyLcdNcdMedicalNecessity(turso, diagnoses, procedures, report, blockingIssues, null, meta?.payer);

  // 3. Populate RVUs from Turso `cpt_codes` (including any updated/added CPTs)
  if (report.rcm_summary?.rvu) {
    const updatedMetaMap = await getCptMetadataFromTurso(
      turso,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      procedures.map((p: any) => p.cpt).filter(Boolean),
    );
    let totalWorkRvu = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    report.rcm_summary.rvu.items = procedures.map((p: any) => {
      const dbMeta = updatedMetaMap[p.cpt];
      const wRvu = dbMeta?.work_rvu || 0;
      totalWorkRvu += wRvu;
      return {
        rvu: wRvu,
        code: p.cpt,
        line: p.line_number,
        note: dbMeta ? `Work RVU from CMS PFS (Global: ${dbMeta.glob_days || "N/A"})` : "RVU not in PFS",
        allowed: null,
      };
    });
    report.rcm_summary.rvu.total = Number(totalWorkRvu.toFixed(2));
  }

  // 4. Exact Age & Multi-DOS Header
  if (meta?.dob && meta?.dosList?.[0]) {
    const age = computeExactAge(meta.dob, meta.dosList[0]);
    if (age !== null) report.patient_age_verified = age;
  }
  if (meta?.dosList && meta.dosList.length > 1) {
    report.dos_covered = meta.dosList;
  }

  // Re-run deterministic review & sanitize stale AI validation entries AFTER all DB & rule-engine fixes
  const postDbReview = reviewClaim({
    report,
    recordText: sourceNote,
    payer: meta?.payer ?? null,
  });
  if (report.rcm_summary) {
    report.rcm_summary.corrections = corrections;
    report.rcm_summary.review = {
      verdict: postDbReview.verdict,
      reasons: postDbReview.reasons,
      findings: postDbReview.findings,
    };
    report.rcm_summary.physician_queries = postDbReview.queries;
  }
  if (report.compliance_validation) {
    const san = sanitizeValidation(report.compliance_validation, report, sourceNote);
    report.compliance_validation = san.validation;
  }
  for (const r of postDbReview.reasons) {
    if (!blockingIssues.includes(r)) blockingIssues.push(r);
  }

  // 5. Build Canonical BillableClaim & Enforce Invariants P1-P9 + Single ValidationResult (Laws 1, 2, 5, 6)
  const billableClaim = buildCanonicalBillableClaim({
    report,
    blockingIssues,
    unverifiedCount,
    payer: meta?.payer ?? null,
    claimForm: meta?.claimForm ?? "CMS-1500",
  });

  report.billable_claim = billableClaim;
  report.validation_result = billableClaim.validation_result;
  report.primary_diagnosis_index = billableClaim.primary_diagnosis_index_zero_based;

  const vr = billableClaim.validation_result;
  if (vr.verdict === "FIX_REQUIRED") {
    report.final_recommendation = {
      ...report.final_recommendation,
      verdict: "FIX_REQUIRED",
      ai_verdict: "FIX_REQUIRED",
      missing_items: vr.denial_risk.reasons,
      statement: vr.banner_text,
    };
    if (report.compliance_validation) {
      report.compliance_validation.overall = "FIX_REQUIRED";
      report.compliance_validation.required_changes = vr.denial_risk.reasons;
    }
    report.confidence_score = {
      label: vr.scores.clean_claim >= 85 ? "Moderate" : "Low",
      value: vr.scores.clean_claim,
      uncertainties: vr.denial_risk.reasons,
      how_to_resolve: "Resolve flagged items and physician queries before claim submission.",
    };
    if (report.rcm_summary?.scores) {
      report.rcm_summary.scores.overall = vr.scores.clean_claim;
      report.rcm_summary.scores.label = "Review required";
    }
    report.denial_risk = {
      level: vr.denial_risk.level,
      top_reasons: vr.denial_risk.reasons,
    };
  } else {
    report.final_recommendation = {
      ...report.final_recommendation,
      verdict: "READY_TO_BILL",
      ai_verdict: "READY_TO_BILL",
      missing_items: [],
      statement: vr.banner_text,
    };
    if (report.compliance_validation) {
      report.compliance_validation.overall = "READY_TO_BILL";
      report.compliance_validation.required_changes = [];
    }
    if (report.rcm_summary?.scores) {
      report.rcm_summary.scores.overall = vr.scores.clean_claim;
      report.rcm_summary.scores.label = "Ready to bill";
    }
    report.denial_risk = { level: "Low", top_reasons: [] };
  }

  return report;
}
