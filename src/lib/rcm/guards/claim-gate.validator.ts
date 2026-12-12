// src/lib/rcm/guards/claim-gate.validator.ts
import { getCptMetadataFromTurso } from "./turso-grounding";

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
            blockingIssues.push(
              `Specificity mismatch on ${dx.icd10_cm} ("${officialDesc}"): Clinical note does NOT support "${comp}". Select the non-complicated code instead.`
            );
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

  // Detect missed Inpatient/Consult E/M when decision-for-surgery + MDM is documented
  if (!emLine && normSource.includes("decision for surgery") && normSource.includes("medical decision making")) {
    blockingIssues.push(
      "Missed Revenue / E&M Alert: Note documents inpatient consultation/admission with MDM and 'decision for surgery', but no E/M code (e.g., 99223-57) was billed."
    );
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

  // 3. Populate RVUs from Turso `cpt_codes`
  if (report.rcm_summary?.rvu?.items) {
    let totalWorkRvu = 0;
    for (const item of report.rcm_summary.rvu.items) {
      const dbMeta = cptMetaMap[item.code];
      if (dbMeta && dbMeta.work_rvu > 0) {
        item.rvu = dbMeta.work_rvu;
        item.note = `Work RVU from CMS PFS (Global: ${dbMeta.glob_days || "N/A"})`;
        totalWorkRvu += dbMeta.work_rvu;
      }
    }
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

  // 6. Single Source of Truth (Zero Contradictions Across Report)
  const hasBlocking = blockingIssues.length > 0 || unverifiedCount > 0;
  if (hasBlocking || corrections.length > 0) {
    report.final_recommendation = {
      ...report.final_recommendation,
      verdict: "FIX_REQUIRED",
      ai_verdict: "FIX_REQUIRED",
      missing_items: blockingIssues,
      statement: `Action required: ${blockingIssues.length} issue(s), ${corrections.length} auto-correction(s).`,
    };
    if (report.compliance_validation) {
      report.compliance_validation.overall = "FIX_REQUIRED";
      report.compliance_validation.required_changes = [
        ...blockingIssues,
        ...corrections.map((c: any) => `${c.code}: ${c.reason}`),
      ];
    }
    const score = Math.max(40, 100 - unverifiedCount * 15 - blockingIssues.length * 10 - corrections.length * 5);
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
      level: unverifiedCount > 0 ? "High" : "Moderate",
      top_reasons: blockingIssues.length > 0 ? blockingIssues : corrections.map((c: any) => c.reason),
    };
  }

  if (report.rcm_summary) {
    report.rcm_summary.corrections = corrections;
  }

  return report;
}
