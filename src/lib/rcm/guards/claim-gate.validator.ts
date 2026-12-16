// src/lib/rcm/guards/claim-gate.validator.ts
import {
  classifyClinicalContextDetailed,
  resolveCodingSetting,
} from "../../clinical-context";
import { verifyLcdNcdMedicalNecessity } from "./lcd-ncd-coverage.guard";
import { getCptMetadataFromTurso, resolveSpecificIcdFromTurso } from "./turso-grounding";
import { applyUniversalCmsRules } from "./universal-cms-rules.guard";
import { runDeterministicRuleEngine } from "../rule-engine";
import { buildCanonicalBillableClaim } from "../billable-claim";
import { autoCorrectEm, reviewClaim, sanitizeValidation } from "../claim-review";
import { locateEvidence } from "../clean-claim-score";

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const s = (v: unknown): string => (v == null ? "" : String(v).trim());

const ANY_EM_CODE_RE = /^99(2(0[2-5]|1[1-5]|2[1-3]|3[1-3]|4[2-5]|5[2-5]|8[1-5])|3(0[4-9]|10))$/;
const OFFICE_EM_CODE_RE = /^992(0[2-5]|1[1-5])$/;

function safeClone<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value ?? {})) as T;
  } catch {
    return (isRec(value) ? { ...value } : {}) as T;
  }
}

function normalizeText(str: string): string {
  return str.toLowerCase().replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

function cleanDeliberationReasoning(reasoning: string, finalCode: string, description: string): string {
  const raw = String(reasoning || "").trim();
  if (!raw) return description;

  const sentences = raw
    .split(/(?<=[.!?])\s+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter(
      (line) =>
        !/^(while|however|wait|let'?s|here we have|although|note:|aligned from|auto-corrected from)\b/i.test(line) &&
        !/\bsupporting\s+\d{5}\b/i.test(line),
    );

  if (sentences.length > 0) {
    return sentences.slice(0, 2).join(" ");
  }
  return `Supported by clinical documentation for ${finalCode} (${description}).`;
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

/** Remaps 1-based diagnosis pointers across all procedure lines after a diagnosis at `removedZeroIdx` is deleted. */
function remapPointersAfterDxRemoval(procedures: Rec[], removedZeroIdx: number, remainingDxCount: number): void {
  const removedOneBased = removedZeroIdx + 1;
  for (const proc of procedures) {
    if (!Array.isArray(proc["dx_pointers"])) continue;
    const remapped = (proc["dx_pointers"] as unknown[])
      .map((ptr) => Number(ptr))
      .filter((ptr) => Number.isInteger(ptr) && ptr !== removedOneBased)
      .map((ptr) => (ptr > removedOneBased ? ptr - 1 : ptr))
      .filter((ptr) => ptr >= 1 && ptr <= remainingDxCount);

    proc["dx_pointers"] = remapped.length > 0 ? [...new Set(remapped)] : remainingDxCount > 0 ? [1] : [];
  }
}

export async function runFinalClaimGate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  sourceNote: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rawReport: any,
  meta?: {
    dob?: string;
    dosList?: string[];
    payer?: string | null;
    state?: string | null;
    claimForm?: "CMS-1500" | "UB-04";
    extracted?: unknown;
  },
) {
  try {
    if (!turso || typeof turso.execute !== "function") {
      throw new Error("Turso client is unavailable.");
    }
    return await runFinalClaimGateWithTurso(turso, String(sourceNote ?? ""), rawReport, meta);
  } catch (error) {
    console.error("[Final claim gate] CMS/Turso checks failed:", error);
    const report = safeClone(rawReport ?? {});
    const warning =
      "CMS reference database checks could not complete. Verify the Turso connection before billing.";

    const recommendation = isRec(report.final_recommendation) ? report.final_recommendation : {};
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
    if (isRec(report.compliance_validation)) {
      const requiredChanges = report.compliance_validation.required_changes;
      report.compliance_validation.overall = "FIX_REQUIRED";
      report.compliance_validation.required_changes = [
        ...(Array.isArray(requiredChanges) ? requiredChanges : []),
        warning,
      ];
    }
    const review = isRec(report.rcm_summary) && isRec(report.rcm_summary.review) ? report.rcm_summary.review : null;
    if (review) {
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
  meta?: {
    dob?: string;
    dosList?: string[];
    payer?: string | null;
    state?: string | null;
    claimForm?: "CMS-1500" | "UB-04";
    extracted?: unknown;
  },
) {
  const report = safeClone(rawReport ?? {});
  const normSource = normalizeText(sourceNote);

  const diagnoses: Rec[] = (Array.isArray(report.diagnoses) ? report.diagnoses : []).filter(isRec);
  const procedures: Rec[] = (Array.isArray(report.procedures) ? report.procedures : []).filter(isRec);
  report.diagnoses = diagnoses;
  report.procedures = procedures;

  if (!isRec(report.rcm_summary)) {
    report.rcm_summary = {};
  }
  const corrections: Rec[] = Array.isArray(report.rcm_summary.corrections)
    ? (report.rcm_summary.corrections as Rec[])
    : [];
  report.rcm_summary.corrections = corrections;

  const blockingIssues: string[] = [];

  // Sync any earlier `em_auto_corrected` into `corrections[]`
  const existingEmFix = isRec(report.rcm_summary.em_auto_corrected) ? report.rcm_summary.em_auto_corrected : null;
  if (
    existingEmFix &&
    s(existingEmFix.from) &&
    s(existingEmFix.to) &&
    !corrections.some((c) => c.before === existingEmFix.from && c.after === existingEmFix.to)
  ) {
    corrections.push({
      line: 1,
      code: s(existingEmFix.to),
      before: s(existingEmFix.from),
      after: s(existingEmFix.to),
      rule_ref: "AMA CPT E/M MDM & Patient Status Table",
      reason: s(existingEmFix.reason) || `Aligned from ${s(existingEmFix.from)} to ${s(existingEmFix.to)}.`,
      applied_by: "RuleEngine",
      timestamp: new Date().toISOString(),
    });
  }

  // 0. General Clinical Context Gate (NegEx / ConText: remove negated/planned Dx & flag outpatient uncertain Dx)
  const defaultPos = s(procedures[0]?.place_of_service) || "11";
  const codingSetting = resolveCodingSetting({
    placeOfService: defaultPos,
    claimType: meta?.claimForm === "UB-04" ? "facility" : "professional",
  });

  for (let idx = diagnoses.length - 1; idx >= 0; idx--) {
    const dx = diagnoses[idx]!;
    const icdCode = s(dx.icd10_cm).toUpperCase();
    const quote = s(dx.evidence_quote);
    const problemLabel = s(dx.problem || dx.condition || dx.icd10_description);
    if (!quote || !problemLabel) continue;

    const ctx = classifyClinicalContextDetailed(problemLabel, quote, { setting: codingSetting });
    if (ctx.coding_action === "do_not_code") {
      diagnoses.splice(idx, 1);
      remapPointersAfterDxRemoval(procedures, idx, diagnoses.length);
      corrections.push({
        line: 1,
        code: icdCode || problemLabel,
        before: icdCode || problemLabel,
        after: "(removed non-codable diagnosis)",
        rule_ref: "ICD-10-CM Official Guidelines Sec. I.B / Clinical Context Gate",
        reason: `Removed "${problemLabel}" (${icdCode}): ${ctx.rationale}`,
        applied_by: "RuleEngine",
        timestamp: new Date().toISOString(),
      });
    } else if (ctx.coding_action === "code_symptoms_instead" && icdCode && !icdCode.startsWith("R")) {
      blockingIssues.push(
        `Outpatient Uncertain Diagnosis (${icdCode} - ${problemLabel}): ${ctx.rationale}`,
      );
    }
  }

  // 1. Validate ICD-10 Existence & Specificity against Turso `icd10_codes` + Verbatim Evidence
  let unverifiedCount = 0;
  for (const dx of diagnoses) {
    const icdCode = s(dx.icd10_cm).toUpperCase();
    dx.icd10_cm = icdCode;
    if (!icdCode) {
      blockingIssues.push("Diagnosis entry is missing an ICD-10-CM code.");
      continue;
    }

    try {
      const dbCheck = await turso.execute({
        sql: `SELECT code, is_billable, long_description FROM icd10_codes WHERE code = ? LIMIT 1`,
        args: [icdCode],
      });
      if ((dbCheck.rows ?? []).length === 0) {
        blockingIssues.push(`Invalid ICD-10 code ${icdCode}: Does not exist in CMS ICD-10-CM database table.`);
      } else {
        const row = dbCheck.rows[0];
        const isBillable = Number(row.is_billable ?? 1);
        let officialDesc = String(row.long_description || "");
        let officialLower = officialDesc.toLowerCase();

        const specificMatch = await resolveSpecificIcdFromTurso(
          turso,
          icdCode,
          officialDesc,
          `${s(dx.evidence_quote)} ${s(dx.reasoning)}`,
        );
        if (specificMatch) {
          const oldCode = icdCode;
          dx.icd10_cm = specificMatch.code;
          officialDesc = specificMatch.description;
          officialLower = officialDesc.toLowerCase();
          corrections.push({
            line: 1,
            code: dx.icd10_cm,
            before: oldCode,
            after: dx.icd10_cm,
            rule_ref: "ICD-10-CM Official Specificity Rule (CMS DB)",
            reason: `Upgraded unspecified ${oldCode} to specific ${dx.icd10_cm} ("${officialDesc}") from CMS database.`,
            applied_by: "RuleEngine",
            timestamp: new Date().toISOString(),
          });
        }

        dx.icd10_description = officialDesc;

        if (isBillable === 0) {
          blockingIssues.push(`Non-billable header ICD-10 code ${dx.icd10_cm}: Requires higher specificity.`);
        }

        const criticalComplications = ["perforation", "gangrene", "abscess", "obstruction", "rupture"];
        for (const comp of criticalComplications) {
          const codeRequiresComp =
            officialLower.includes(comp) &&
            !officialLower.includes(`without ${comp}`) &&
            !officialLower.includes(`or ${comp}`);
          const noteDeniesComp =
            normSource.includes(`without ${comp}`) ||
            (normSource.includes("without evidence of") && normSource.includes(comp)) ||
            normSource.includes(`no ${comp}`) ||
            (normSource.includes(`or ${comp}`) && normSource.includes("without"));

          if (codeRequiresComp && (noteDeniesComp || !normSource.includes(comp))) {
            const rootPrefix = s(dx.icd10_cm).slice(0, 3);
            const siblings = await turso.execute({
              sql: `SELECT code, long_description FROM icd10_codes WHERE code LIKE ? AND is_billable = 1 ORDER BY code ASC`,
              args: [`${rootPrefix}%`],
            });

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const safeSibling = (siblings.rows ?? []).find((sib: any) => {
              const sDesc = String(sib.long_description || "").toLowerCase();
              const hasDeniedComp = criticalComplications.some(
                (c) =>
                  sDesc.includes(c) &&
                  !sDesc.includes(`without ${c}`) &&
                  !sDesc.includes(`or ${c}`) &&
                  !normSource.includes(c),
              );
              const basePhrase = (officialLower.split(/\bwith\b/)[0] ?? "").trim();
              return !hasDeniedComp && basePhrase.length > 4 && sDesc.includes(basePhrase);
            });

            if (safeSibling) {
              const oldCode = s(dx.icd10_cm);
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
      // Safe fallback if table schema differs
    }

    const rawQuote = s(dx.evidence_quote);
    const normQuote = normalizeText(rawQuote);
    if (!normQuote || /(\.{3}|…)/.test(rawQuote) || !normSource.includes(normQuote)) {
      dx.evidence_verified = false;
      unverifiedCount++;
      blockingIssues.push(
        `Dx ${dx.icd10_cm}: Evidence quote is altered, truncated with ellipsis, or missing from source note.`,
      );
    } else {
      dx.evidence_verified = true;
    }
  }

  // 1b. General ICD-10-CM Section I.B.18 Integral Symptom Pruner (with pointer remapping)
  const hasDefinitiveInfection = diagnoses.some((d) =>
    /^(T81\.4|A4[01]\.|J1[2-8]\.|N39\.0|K80\.0|K35\.)/i.test(s(d.icd10_cm)),
  );
  for (let idx = diagnoses.length - 1; idx >= 0; idx--) {
    const d = diagnoses[idx]!;
    const code = s(d.icd10_cm).toUpperCase();
    if (hasDefinitiveInfection && /^(R50\.9|R68\.83)$/.test(code)) {
      diagnoses.splice(idx, 1);
      remapPointersAfterDxRemoval(procedures, idx, diagnoses.length);
      corrections.push({
        line: 1,
        code,
        before: code,
        after: "(removed integral symptom)",
        rule_ref: "ICD-10-CM Official Guidelines Section I.B.18 (Signs & Symptoms Integral to Disease)",
        reason: `Removed integral symptom ${code} because definitive infection diagnosis is already coded on the claim.`,
        applied_by: "RuleEngine",
        timestamp: new Date().toISOString(),
      });
    } else if (
      hasDefinitiveInfection &&
      /^L02\./.test(code) &&
      !/\b(carbuncle|furuncle|cutaneous\s+abscess)\b/i.test(normSource)
    ) {
      diagnoses.splice(idx, 1);
      remapPointersAfterDxRemoval(procedures, idx, diagnoses.length);
      corrections.push({
        line: 1,
        code,
        before: code,
        after: "(removed unsupported L02)",
        rule_ref: "ICD-10-CM Official Guidelines Section I.B.18 & Ch. 12 Documentation Rule",
        reason: `Removed ${code} ("carbuncle/furuncle") because clinical note documents post-operative surgical site infection drainage without carbuncle/furuncle.`,
        applied_by: "RuleEngine",
        timestamp: new Date().toISOString(),
      });
    }
  }

  // 2. Run Turso Universal CMS Rules & Deterministic Rule Engine
  await applyUniversalCmsRules(
    turso,
    sourceNote,
    procedures,
    corrections,
    blockingIssues,
    meta?.dosList?.[0],
    diagnoses,
  );

  const preRankCodes = procedures.map((p) => s(p.cpt || p.hcpcs)).filter(Boolean);
  const preRankMetaMap = await getCptMetadataFromTurso(turso, preRankCodes);
  runDeterministicRuleEngine({
    sourceNote,
    procedures,
    diagnoses,
    cptMetaMap: preRankMetaMap,
    corrections,
    blockingIssues,
  });

  const postBandCodes = procedures.map((p) => s(p.cpt || p.hcpcs)).filter(Boolean);
  const postBandMetaMap = await getCptMetadataFromTurso(turso, postBandCodes);
  runDeterministicRuleEngine({
    sourceNote,
    procedures,
    diagnoses,
    cptMetaMap: postBandMetaMap,
    corrections,
    blockingIssues,
  });

  // Persistent New vs Established E/M Category Enforcement
  const emLine = procedures.find((p) => ANY_EM_CODE_RE.test(s(p.cpt || p.hcpcs)));
  const isNewPatientNote = /\b(new\s+patient|new\s+to\s+this\s+(?:practice|clinic|urgent\s+care|office))\b/.test(normSource);
  const isEstPatientNote = /\b(established\s+patient|follow[- ]up\s+visit|return\s+visit)\b/.test(normSource);

  if (emLine && isNewPatientNote && !isEstPatientNote && /^9921([2-5])$/.test(s(emLine.cpt))) {
    const oldEm = s(emLine.cpt);
    const newEm = oldEm.replace(/^9921/, "9920");
    emLine.cpt = newEm;
    emLine.auto_corrected_from = oldEm;
    const changeObj = {
      from: oldEm,
      to: newEm,
      reason: `Aligned E/M category from ${oldEm} (established) to ${newEm} (new patient) per documented patient status.`,
    };
    report.rcm_summary.em_auto_corrected = changeObj;
    if (isRec(report.rcm_summary.em)) {
      report.rcm_summary.em.category = "office_new";
      if (isRec(report.rcm_summary.em.mdm)) report.rcm_summary.em.mdm.code = newEm;
      if (isRec(report.rcm_summary.em.recommended)) report.rcm_summary.em.recommended.code = newEm;
    }
    report.rcm_summary.em_audit = { status: "match", message: `${newEm} matches MDM.` };
    corrections.push({
      line: Number(emLine.line_number ?? 1),
      code: newEm,
      before: oldEm,
      after: newEm,
      rule_ref: "AMA CPT E/M New vs. Established Patient Rule",
      reason: changeObj.reason,
      applied_by: "RuleEngine",
      timestamp: new Date().toISOString(),
    });
  } else if (emLine) {
    const extractedPayload = meta?.extracted ?? report.extracted_data ?? null;
    const emCategoryFix = autoCorrectEm(
      report,
      extractedPayload,
      /medicare/i.test(meta?.payer ?? ""),
      sourceNote,
    );
    if (emCategoryFix.change) {
      const updatedProcs = (Array.isArray(emCategoryFix.report.procedures) ? emCategoryFix.report.procedures : []).filter(isRec);
      procedures.splice(0, procedures.length, ...updatedProcs);
      procedures.forEach((p, idx) => {
        p.line_number = idx + 1;
      });
      report.rcm_summary.em_auto_corrected = emCategoryFix.change;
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
  }

  const hasClinicalEval =
    (normSource.includes("history of present illness") || normSource.includes("chief complaint")) &&
    (normSource.includes("physical exam") || normSource.includes("examination")) &&
    normSource.includes("medical decision making");

  if (!emLine && hasClinicalEval) {
    const mdm =
      normSource.includes("medical decision making: high") || normSource.includes("high complexity")
        ? "high"
        : normSource.includes("medical decision making: low") || normSource.includes("low complexity")
          ? "low"
          : "moderate";

    const pos = s(procedures[0]?.place_of_service);
    const isInpatient = pos === "21" || normSource.includes("inpatient") || normSource.includes("admitted");
    const isEd = pos === "23" || normSource.includes("emergency department");

    let selectedEm = "99214";
    let emDesc = "Office or other outpatient visit, established patient";

    if (isInpatient) {
      selectedEm = mdm === "high" ? "99223" : mdm === "low" ? "99221" : "99222";
      emDesc = `Initial hospital inpatient or observation care (${mdm} MDM)`;
    } else if (isEd) {
      selectedEm = mdm === "high" ? "99285" : mdm === "low" ? "99283" : "99284";
      emDesc = `Emergency department visit (${mdm} MDM)`;
    } else if (isNewPatientNote) {
      selectedEm = mdm === "high" ? "99205" : mdm === "low" ? "99203" : "99204";
      emDesc = `Office or other outpatient visit, new patient (${mdm} MDM)`;
    } else {
      selectedEm = mdm === "high" ? "99215" : mdm === "low" ? "99213" : "99214";
      emDesc = `Office or other outpatient visit, established patient (${mdm} MDM)`;
    }

    const hasMajor90Day =
      procedures.some((p) => postBandMetaMap[s(p.cpt)]?.glob_days === "090") ||
      normSource.includes("decision for surgery");
    const hasMinorProc = procedures.some((p) =>
      ["000", "010", "XXX"].includes(postBandMetaMap[s(p.cpt)]?.glob_days || ""),
    );

    const autoModifiers: Array<{ code: string; rationale: string }> = [];
    if (hasMajor90Day && !normSource.includes("post-op")) {
      autoModifiers.push({
        code: "57",
        rationale: "Decision for major surgery (90-day global) per CMS Pub 100-04, Ch 12, §40.2.",
      });
    } else if (hasMinorProc) {
      autoModifiers.push({
        code: "25",
        rationale: "Significant, separately identifiable E/M service on same day as procedure/diagnostic.",
      });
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
      dx_pointers: diagnoses.length > 0 ? [1] : [],
      line_number: 1,
      evidence_quote: "Medical Decision Making",
      place_of_service: isInpatient ? "21" : isEd ? "23" : "11",
    });

    procedures.forEach((p, idx) => {
      p.line_number = idx + 1;
    });

    const modLabel = autoModifiers.length ? `-${autoModifiers[0]!.code}` : "";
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
  const z23OneBased = diagnoses.findIndex((d) => s(d.icd10_cm).toUpperCase() === "Z23") + 1;
  const activeEmLine = procedures.find((p) => OFFICE_EM_CODE_RE.test(s(p.cpt)) || ANY_EM_CODE_RE.test(s(p.cpt)));
  if (
    activeEmLine &&
    Array.isArray(activeEmLine.dx_pointers) &&
    z23OneBased > 0 &&
    activeEmLine.dx_pointers.length > 1
  ) {
    activeEmLine.dx_pointers = (activeEmLine.dx_pointers as number[]).filter((ptr) => ptr !== z23OneBased);
  }
  const primaryServiceLine = activeEmLine || procedures[0];
  if (
    primaryServiceLine &&
    Array.isArray(primaryServiceLine.dx_pointers) &&
    primaryServiceLine.dx_pointers.length > 0
  ) {
    const firstPtrZero = Number(primaryServiceLine.dx_pointers[0]) - 1;
    if (firstPtrZero >= 0 && firstPtrZero < diagnoses.length) {
      report.primary_diagnosis_index = firstPtrZero;
    }
  }

  // 3. Database-First Verification of ALL Procedure Codes (Turso `cpt_codes` & `hcpcs_codes`) + Official Descriptors
  const finalCodes = procedures.map((p) => s(p.cpt || p.hcpcs).toUpperCase()).filter(Boolean);
  const finalMetaMap = await getCptMetadataFromTurso(turso, finalCodes);

  for (const proc of procedures) {
    const rawCode = s(proc.cpt || proc.hcpcs).toUpperCase();
    if (!rawCode) {
      blockingIssues.push(`Line ${proc.line_number ?? "?"}: Procedure entry is missing a CPT/HCPCS code.`);
      continue;
    }

    const isHcpcs = /^[A-V]\d{4}$/.test(rawCode);
    if (isHcpcs) {
      proc.hcpcs = rawCode;
      proc.cpt = null;
    } else {
      proc.cpt = rawCode;
      proc.hcpcs = null;
    }

    // Verify existence & official description directly from Turso CMS database
    // Schema: hcpcs_codes(code, long_description, short_description, coverage_code, effective_date, termination_date)
    if (finalMetaMap[rawCode]) {
      if (finalMetaMap[rawCode]!.description) {
        proc.description = finalMetaMap[rawCode]!.description;
      }
    } else if (isHcpcs) {
      try {
        const hLookup = await turso.execute({
          sql: `SELECT code, long_description, short_description FROM hcpcs_codes WHERE code = ? LIMIT 1`,
          args: [rawCode],
        });
        if ((hLookup.rows ?? []).length > 0) {
          const hRow = hLookup.rows[0];
          const dbDesc = String(hRow.long_description || hRow.short_description || "").trim();
          if (dbDesc) proc.description = dbDesc;
        } else {
          blockingIssues.push(`Unverified HCPCS code ${rawCode}: Not found in CMS HCPCS database table.`);
        }
      } catch {
        // Fallback if hcpcs_codes schema differs
      }
    } else {
      blockingIssues.push(`Unverified CPT code ${rawCode}: Not found in CMS PFS database table.`);
    }

    proc.reasoning = cleanDeliberationReasoning(s(proc.reasoning), rawCode, s(proc.description));

    const pos = s(proc.place_of_service);
    if (pos === "21" || pos === "23") {
      if (proc.cpt === "93000") {
        proc.cpt = "93010";
        proc.description =
          "Electrocardiogram, routine ECG with at least 12 leads; interpretation and report only";
        corrections.push({
          line: Number(proc.line_number ?? 1),
          code: "93010",
          before: "93000",
          after: "93010",
          rule_ref: "CMS PFS POS 21/23 Professional Component Rule",
          reason: "Converted global ECG 93000 to professional interpretation 93010 in facility setting.",
          applied_by: "RuleEngine",
          timestamp: new Date().toISOString(),
        });
      } else if (proc.cpt) {
        try {
          const pcCheck = await turso.execute({
            sql: `SELECT 1 FROM cpt_codes WHERE hcpcs = ? AND (mod = '26' OR pctc_ind = '1') LIMIT 1`,
            args: [proc.cpt],
          });
          if ((pcCheck.rows ?? []).length > 0) {
            const mods = Array.isArray(proc.modifiers) ? (proc.modifiers as Rec[]) : [];
            proc.modifiers = mods;
            if (!mods.some((m) => s(m.code) === "26")) {
              mods.push({
                code: "26",
                rationale: "Professional component only in facility setting (CMS PFS PC/TC indicator).",
              });
              corrections.push({
                line: Number(proc.line_number ?? 1),
                code: `${proc.cpt}-26`,
                before: s(proc.cpt),
                after: `${proc.cpt}-26`,
                rule_ref: "CMS PFS POS 21/23 Professional Component (-26)",
                reason: `Appended modifier -26 per CMS PFS PC/TC rules in facility POS ${pos}.`,
                applied_by: "RuleEngine",
                timestamp: new Date().toISOString(),
              });
            }
          }
        } catch {
          // Safe fallback
        }
      }
    }

    const pQuote = s(proc.evidence_quote);
    const pNorm = normalizeText(pQuote);
    if (!pNorm || /(\.{3}|…)/.test(pQuote) || !normSource.includes(pNorm)) {
      proc.evidence_verified = false;
      unverifiedCount++;
      blockingIssues.push(
        `Line ${proc.line_number ?? "?"} (${rawCode}): Evidence quote is missing, truncated, or not verbatim.`,
      );
    } else {
      proc.evidence_verified = true;
    }
  }

  await verifyLcdNcdMedicalNecessity(
    turso,
    diagnoses,
    procedures,
    report,
    blockingIssues,
    meta?.state ?? null,
    meta?.payer,
  );

  // 4. Populate RVUs from Turso `cpt_codes`
  if (isRec(report.rcm_summary.rvu)) {
    let totalWorkRvu = 0;
    report.rcm_summary.rvu.items = procedures.map((p) => {
      const c = s(p.cpt || p.hcpcs).toUpperCase();
      const dbMeta = finalMetaMap[c];
      const wRvu = dbMeta?.work_rvu || 0;
      totalWorkRvu += wRvu;
      return {
        rvu: wRvu,
        code: c,
        line: p.line_number,
        note: dbMeta ? `Work RVU from CMS PFS (Global: ${dbMeta.glob_days || "N/A"})` : "RVU not in PFS",
        allowed: null,
      };
    });
    report.rcm_summary.rvu.total = Number(totalWorkRvu.toFixed(2));
  }

  if (meta?.dob && meta?.dosList?.[0]) {
    const age = computeExactAge(meta.dob, meta.dosList[0]);
    if (age !== null) report.patient_age_verified = age;
  }
  if (meta?.dosList && meta.dosList.length > 1) {
    report.dos_covered = meta.dosList;
  }

  // 5. Re-run deterministic review, rebuild evidence[], & synchronize ALL narrative fields to post-correction codes
  const postDbReview = reviewClaim({
    report,
    recordText: sourceNote,
    payer: meta?.payer ?? null,
    extracted: meta?.extracted ?? report.extracted_data ?? null,
  });

  report.rcm_summary.corrections = corrections;
  report.rcm_summary.review = {
    verdict: postDbReview.verdict,
    reasons: postDbReview.reasons,
    findings: postDbReview.findings,
  };
  report.rcm_summary.physician_queries = postDbReview.queries;
  report.rcm_summary.evidence = locateEvidence(sourceNote, [
    ...diagnoses.map((d) => ({ code: s(d.icd10_cm), quote: s(d.evidence_quote) })),
    ...procedures.map((p) => ({ code: s(p.cpt || p.hcpcs), quote: s(p.evidence_quote) })),
  ]);

  if (isRec(report.compliance_validation)) {
    const san = sanitizeValidation(report.compliance_validation, report, sourceNote);
    report.compliance_validation = san.validation;
  }
  for (const r of postDbReview.reasons) {
    if (!blockingIssues.includes(r)) blockingIssues.push(r);
  }

  // Scrub stale `before` codes from `coder_summary`, `sequencing_rationale`, `scrubbing.checks`, & `rcm_summary.em.rationale`
  const activeCodeSet = new Set(procedures.map((p) => s(p.cpt || p.hcpcs).toUpperCase()));
  const replaceStaleCodes = (text: string): string => {
    let out = text;
    for (const corr of corrections) {
      const before = s(corr.before);
      const after = s(corr.after);
      if (/^\d{5}$/.test(before) && /^\d{5}/.test(after) && !activeCodeSet.has(before)) {
        out = out.replace(new RegExp(`\\b${before}(?:-\\d{2})?\\b`, "g"), after);
      }
    }
    if (isNewPatientNote && !isEstPatientNote && activeEmLine && /^9920[2-5]$/.test(s(activeEmLine.cpt))) {
      out = out.replace(/\bestablished\s+patient\b/gi, "new patient");
    } else if (isEstPatientNote && !isNewPatientNote && activeEmLine && /^9921[2-5]$/.test(s(activeEmLine.cpt))) {
      out = out.replace(/\bnew\s+patient\b/gi, "established patient");
    }
    return out;
  };

  if (report.coder_summary) report.coder_summary = replaceStaleCodes(String(report.coder_summary));
  if (report.sequencing_rationale) {
    report.sequencing_rationale = replaceStaleCodes(String(report.sequencing_rationale));
  }

  if (isRec(report.rcm_summary.em) && Array.isArray(report.rcm_summary.em.rationale)) {
    report.rcm_summary.em.rationale = report.rcm_summary.em.rationale.map((line: unknown) =>
      replaceStaleCodes(String(line)),
    );
  }

  if (isRec(report.scrubbing) && Array.isArray(report.scrubbing.checks)) {
    report.scrubbing.checks = (report.scrubbing.checks as Rec[])
      .filter((chk) => {
        const detail = s(chk?.detail);
        return !(/modifier\s+59\b/i.test(detail) && /not\s+required/i.test(detail));
      })
      .map((chk) => ({
        ...chk,
        detail: replaceStaleCodes(s(chk?.detail)),
        fix: replaceStaleCodes(s(chk?.fix)),
      }));
  }

  // Build Canonical BillableClaim (auto-resolves P5 rejected overlaps & validates P1-P13)
  const billableClaim = buildCanonicalBillableClaim({
    report,
    blockingIssues,
    unverifiedCount,
    payer: meta?.payer ?? null,
    claimForm: meta?.claimForm ?? "CMS-1500",
    sourceNote,
  });

  report.billable_claim = billableClaim;
  report.validation_result = billableClaim.validation_result;
  report.primary_diagnosis_index = billableClaim.primary_diagnosis_index_zero_based;

  // Re-sync rcm_summary.review after canonical pointers & pruned diagnoses are finalized
  const finalCleanReview = reviewClaim({
    report,
    recordText: sourceNote,
    payer: meta?.payer ?? null,
    extracted: meta?.extracted ?? report.extracted_data ?? null,
  });

  const vr = billableClaim.validation_result;
  if (isRec(report.rcm_summary.review)) {
    report.rcm_summary.review.findings = finalCleanReview.findings;
    report.rcm_summary.review.verdict = vr.verdict === "READY_TO_BILL" ? "READY_TO_BILL" : "FIX_FIRST";
    report.rcm_summary.review.reasons = vr.denial_risk.reasons;
  }

  const baseRecommendation = isRec(report.final_recommendation) ? report.final_recommendation : {};
  if (vr.verdict === "FIX_REQUIRED") {
    report.final_recommendation = {
      ...baseRecommendation,
      verdict: "FIX_REQUIRED",
      ai_verdict: "FIX_REQUIRED",
      missing_items: vr.denial_risk.reasons,
      statement: vr.banner_text,
    };
    if (isRec(report.compliance_validation)) {
      report.compliance_validation.overall = "FIX_REQUIRED";
      report.compliance_validation.required_changes = vr.denial_risk.reasons;
    }
    const label = vr.scores.clean_claim >= 85 ? "Moderate" : "Low";
    report.confidence_score = {
      label,
      value: vr.scores.clean_claim,
      uncertainties: vr.denial_risk.reasons,
      how_to_resolve: "Resolve flagged items and physician queries before claim submission.",
    };
    report.overall_confidence = label;
    if (isRec(report.rcm_summary.scores)) {
      report.rcm_summary.scores.overall = vr.scores.clean_claim;
      report.rcm_summary.scores.label = "Review required";
    }
    report.denial_risk = {
      level: vr.denial_risk.level,
      top_reasons: vr.denial_risk.reasons,
    };
  } else {
    report.final_recommendation = {
      ...baseRecommendation,
      verdict: "READY_TO_BILL",
      ai_verdict: "READY_TO_BILL",
      missing_items: [],
      statement: vr.banner_text,
    };
    if (isRec(report.compliance_validation)) {
      report.compliance_validation.overall = "READY_TO_BILL";
      report.compliance_validation.required_changes = [];
    }
    report.confidence_score = {
      label: "High",
      value: vr.scores.clean_claim,
      uncertainties: [],
      how_to_resolve: "None",
    };
    report.overall_confidence = "High";
    if (isRec(report.rcm_summary.scores)) {
      report.rcm_summary.scores.overall = vr.scores.clean_claim;
      report.rcm_summary.scores.label = "Ready to bill";
    }
    report.denial_risk = { level: "Low", top_reasons: [] };
  }

  return report;
}
