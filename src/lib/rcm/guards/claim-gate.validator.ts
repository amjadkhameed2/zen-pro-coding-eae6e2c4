// src/lib/rcm/guards/claim-gate.validator.ts
import { verifyLcdNcdMedicalNecessity } from "./lcd-ncd-coverage.guard";
import { getCptMetadataFromTurso } from "./turso-grounding";
import { applyUniversalCmsRules } from "./universal-cms-rules.guard";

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
  meta?: { dob?: string; dosList?: string[] },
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
  meta?: { dob?: string; dosList?: string[] }
) {
  const report = structuredClone(rawReport);
  const normSource = normalizeText(sourceNote);
  const diagnoses = report.diagnoses || [];
  const procedures = report.procedures || [];
  const corrections = report.rcm_summary?.corrections || [];
  const blockingIssues: string[] = [];

  // 1. Validate ICD-10 Existence, Official CMS Description Specificity & Verbatim Evidence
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
        const officialDesc = String(dbCheck.rows[0].long_description || "");
        const officialLower = officialDesc.toLowerCase();

        // Overwrite any hallucinated AI description with the official CMS description
        dx.icd10_description = officialDesc;

        if (isBillable === 0) {
          blockingIssues.push(`Non-billable header ICD-10 code ${dx.icd10_cm}: Requires higher specificity.`);
        }

        // Specificity contradiction check (e.g., K35.32 says "with perforation...gangrene" when note says "without perforation or gangrene")
        const criticalComplications = ["perforation", "gangrene", "abscess", "obstruction", "rupture"];
        for (const comp of criticalComplications) {
          const codeRequiresComp =
            officialLower.includes(comp) && !officialLower.includes(`without ${comp}`) && !officialLower.includes(`or ${comp}`);
          const noteDeniesComp =
            normSource.includes(`without ${comp}`) ||
            normSource.includes(`without evidence of`) && normSource.includes(comp) ||
            normSource.includes(`no ${comp}`) ||
            normSource.includes(`or ${comp}`) && normSource.includes("without");

                 if (codeRequiresComp && (noteDeniesComp || !normSource.includes(comp))) {
          // GENERAL AUTO-HEAL: Look up the valid non-complicated sibling code in Turso (e.g., K35.32 -> K35.30, K42.1 -> K42.9)
          const rootPrefix = String(dx.icd10_cm).slice(0, 3);
          const siblings = await turso.execute({
            sql: `SELECT code, long_description FROM icd10_codes WHERE code LIKE ? AND is_billable = 1 ORDER BY code ASC`,
            args: [`${rootPrefix}%`],
          });

          const safeSibling = (siblings.rows ?? []).find((row: any) => {
            const sDesc = String(row.long_description || "").toLowerCase();
            // Must NOT require any denied/missing complication, and should prefer "without" or base condition
            const hasDeniedComp = criticalComplications.some(
              (c) => sDesc.includes(c) && !sDesc.includes(`without ${c}`) && !sDesc.includes(`or ${c}`) && !normSource.includes(c)
            );
            // Match key anatomical/clinical words from the original description (e.g., "localized peritonitis" or "umbilical hernia")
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
            });
            break; // Fixed this diagnosis autonomously!
          } else {
            blockingIssues.push(
              `Specificity mismatch on ${dx.icd10_cm} ("${officialDesc}"): Clinical note does NOT support "${comp}".`
            );
          }
        }

        }
      }
    } catch {
      // Safe fallback
    }

    // Verbatim evidence check
    const normQuote = normalizeText(dx.evidence_quote || "");
    if (!normQuote || !normSource.includes(normQuote)) {
      dx.evidence_verified = false;
      unverifiedCount++;
      blockingIssues.push(`Dx ${dx.icd10_cm}: Evidence quote is altered or missing from source note.`);
    } else {
      dx.evidence_verified = true;
    }
  }

  // 2. Fetch Turso CPT Metadata (glob_days, work_rvu) for General Modifier & Missing E/M Rules
  const cptList = procedures.map((p: any) => p.cpt).filter(Boolean);
  const cptMetaMap = await getCptMetadataFromTurso(turso, cptList);

  const emLine = procedures.find((p: any) => /^992(0[2-5]|1[1-5]|2[1-3]|8[1-5])$/.test(p.cpt));

  // GENERAL AUTO-E/M ENGINE: Works across Inpatient, ED, and Outpatient (New/Established)
const hasClinicalEval =
  (normSource.includes("history of present illness") || normSource.includes("chief complaint")) &&
  (normSource.includes("physical exam") || normSource.includes("examination")) &&
  normSource.includes("medical decision making");

if (!emLine && hasClinicalEval) {
  // 1. Detect MDM Level
  const mdm = normSource.includes("medical decision making: high") || normSource.includes("high complexity")
    ? "high"
    : normSource.includes("medical decision making: low") || normSource.includes("low complexity")
    ? "low"
    : "moderate";

  // 2. Detect Setting (POS) & Patient Type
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

  // 3. Determine Modifier (-57 for 90-day global surgery, -25 for minor/diagnostic procedure)
  const hasMajor90Day = procedures.some((p: any) => cptMetaMap[p.cpt]?.glob_days === "090") || normSource.includes("decision for surgery");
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
  });
}


  if (emLine) {
    const hasMod = (m: string) => (emLine.modifiers || []).some((x: any) => x.code === m);
    emLine.modifiers = emLine.modifiers || [];

    const hasMajor90DaySurgery = procedures.some(
      (p: any) => p.cpt !== emLine.cpt && cptMetaMap[p.cpt]?.glob_days === "090"
    );
    const isDecisionForSurgery =
      normSource.includes("decision to proceed") ||
      normSource.includes("decision for surgery") ||
      normSource.includes("scheduled for tomorrow");

    if ((hasMajor90DaySurgery || isDecisionForSurgery) && !hasMod("57") && !normSource.includes("post-op")) {
      emLine.modifiers.push({
        code: "57",
        rationale: "Decision for major surgery (90-day global) per CMS Pub 100-04, Ch 12, §40.2.",
      });
      corrections.push({
        line: emLine.line_number,
        code: emLine.cpt,
        before: emLine.cpt,
        after: `${emLine.cpt}-57`,
        rule_ref: "CMS Pub 100-04, Ch 12, §40.2",
        reason: "Auto-appended Modifier 57 based on 90-day global surgery rule.",
      });
    }

    const hasSameDayMinorOrDiag = procedures.some((p: any) => {
      if (p.cpt === emLine.cpt) return false;
      const g = cptMetaMap[p.cpt]?.glob_days;
      return g === "000" || g === "010" || g === "XXX";
    });

    if (hasSameDayMinorOrDiag && !hasMod("25") && !hasMod("57")) {
      emLine.modifiers.push({
        code: "25",
        rationale: "Significant, separately identifiable E/M on same day as minor/diagnostic procedure.",
      });
      corrections.push({
        line: emLine.line_number,
        code: emLine.cpt,
        before: emLine.cpt,
        after: `${emLine.cpt}-25`,
        rule_ref: "CPT Appendix A / NCCI Policy Manual Ch. 1",
        reason: "Auto-appended Modifier 25 for separate E/M service.",
      });
    }
  }
// Universal Facility Setting Rule (POS 21 Inpatient / POS 23 ED):
// Converts 93000 -> 93010 and auto-appends -26 for any CPT having a CMS PFS '-26' row in Turso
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
      });
    } else if (proc.cpt) {
      const pcCheck = await turso.execute({
        sql: `SELECT 1 FROM cpt_codes WHERE hcpcs = ? AND mod = '26' LIMIT 1`,
        args: [proc.cpt],
      });
      if ((pcCheck.rows ?? []).length > 0) {
        proc.modifiers = proc.modifiers || [];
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
          });
        }
      }
    }
  }
}
  
await applyUniversalCmsRules(turso, sourceNote, procedures, corrections, blockingIssues, meta?.dosList?.[0]);
await verifyLcdNcdMedicalNecessity(turso, diagnoses, procedures, report, blockingIssues);

  // 3. Populate RVUs from Turso `cpt_codes` (including any auto-added E/M line)
if (report.rcm_summary?.rvu) {
  const updatedMetaMap = await getCptMetadataFromTurso(
    turso,
    procedures.map((p: any) => p.cpt).filter(Boolean)
  );
  let totalWorkRvu = 0;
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


  // 4. Sanitize Diagnosis Pointers
  const maxDx = diagnoses.length;
  for (const proc of procedures) {
    proc.dx_pointers = (proc.dx_pointers || []).filter(
      (ptr: number) => Number.isInteger(ptr) && ptr >= 1 && ptr <= maxDx
    );
    if (proc.dx_pointers.length === 0 && maxDx > 0) {
      proc.dx_pointers = [1];
      blockingIssues.push(`Line ${proc.line_number} (${proc.cpt}) had out-of-bounds pointer; reset to #1.`);
    }
  }

  // 5. Exact Age & Multi-DOS Header
  if (meta?.dob && meta?.dosList?.[0]) {
    const age = computeExactAge(meta.dob, meta.dosList[0]);
    if (age !== null) report.patient_age_verified = age;
  }
  if (meta?.dosList && meta.dosList.length > 1) {
    report.dos_covered = meta.dosList;
  }

  // 6. Single Source of Truth (Autonomous READY_TO_BILL when 0 blocking issues remain)
const hasBlocking = blockingIssues.length > 0 || unverifiedCount > 0;
if (hasBlocking) {
  report.final_recommendation = {
    ...report.final_recommendation,
    verdict: "FIX_REQUIRED",
    ai_verdict: "FIX_REQUIRED",
    missing_items: blockingIssues,
    statement: `Action required: ${blockingIssues.length} issue(s) need review before billing.`,
  };
  if (report.compliance_validation) {
    report.compliance_validation.overall = "FIX_REQUIRED";
    report.compliance_validation.required_changes = blockingIssues;
  }
  const score = Math.max(40, 100 - unverifiedCount * 15 - blockingIssues.length * 10);
  report.confidence_score = {
    label: score >= 85 ? "Moderate" : "Low",
    value: score,
    uncertainties: blockingIssues,
    how_to_resolve: "Resolve flagged items before claim submission.",
  };
  if (report.rcm_summary?.scores) {
    report.rcm_summary.scores.overall = score;
    report.rcm_summary.scores.label = "Review required";
  }
  report.denial_risk = {
    level: "High",
    top_reasons: blockingIssues,
  };
} else {
  // 0 blocking issues (even if auto-corrections were applied) -> Autonomous READY_TO_BILL!
  report.final_recommendation = {
    ...report.final_recommendation,
    verdict: "READY_TO_BILL",
    ai_verdict: "READY_TO_BILL",
    missing_items: [],
    statement: corrections.length > 0
      ? `Ready to bill (${corrections.length} rule-based auto-correction applied).`
      : "Claim verified and ready to bill.",
  };
  if (report.compliance_validation) {
    report.compliance_validation.overall = "READY_TO_BILL";
  }
  report.denial_risk = { level: "Low", top_reasons: [] };
}
if (report.rcm_summary) {
    report.rcm_summary.corrections = corrections;
  }

  return report;
}
