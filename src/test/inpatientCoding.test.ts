import { describe, expect, it } from "vitest";
import { buildCanonicalBillableClaim } from "@/lib/rcm/billable-claim";
import {
  correctAtrialFibrillationSpecificity,
  correctHypertensionWithHeartAndCkd,
} from "@/lib/rcm/dx-corrections";
import { verifyEvidenceQuotes } from "@/lib/rcm/claim-review";
import { verifyLcdNcdMedicalNecessity } from "@/lib/rcm/guards/lcd-ncd-coverage.guard";
import { resolveBillingContext } from "@/lib/rcm/payer";

describe("inpatient claim safety", () => {
  it("classifies an inpatient institutional claim as Medicare Part A / UB-04", () => {
    const context = resolveBillingContext({
      sourceNote:
        "Acute-care inpatient hospital admission. Inpatient facility claim, UB-04 / 837I.",
      payer: "Medicare Traditional FFS",
      extracted: {
        encounter: {
          encounter_type: "acute-care inpatient hospital",
          billing_entity_type: "hospital_outpatient_facility",
          claim_form: "UB-04",
        },
      },
    });

    expect(context).toMatchObject({
      billing_entity_type: "hospital_inpatient_facility",
      claim_form: "UB-04",
      place_of_service: null,
      pos_missing: false,
      medicare_billing_part: "A",
      billing_payer_name: "Medicare Part A (Traditional Fee-for-Service)",
    });
  });

  it("keeps professional Medicare billing in Part B / CMS-1500 context", () => {
    const context = resolveBillingContext({
      sourceNote: "Physician professional claim.",
      payer: "Medicare FFS",
      extracted: {
        encounter: { billing_entity_type: "professional", claim_form: "CMS-1500" },
      },
    });

    expect(context).toMatchObject({
      billing_entity_type: "professional",
      claim_form: "CMS-1500",
      medicare_billing_part: "B",
    });
  });

  it("does not assume a generic UB-04 is hospital outpatient or Part B", () => {
    const context = resolveBillingContext({
      sourceNote: "Institutional UB-04 / 837I claim.",
      payer: "Medicare FFS",
    });

    expect(context).toMatchObject({
      billing_entity_type: "unknown",
      claim_form: "UB-04",
      pos_missing: false,
      medicare_billing_part: null,
    });
    expect(context.issues.join(" ")).toContain("inpatient versus outpatient");
  });

  it("does not permit an empty procedure placeholder or incomplete inpatient claim to be billable", () => {
    const report = {
      diagnoses: [
        { icd10_cm: "A40.3", icd10_description: "Sepsis due to Streptococcus pneumoniae" },
      ],
      procedures: [{ cpt: "", description: "Inpatient facility claim (UB-04)" }],
    };
    const emptyCode = buildCanonicalBillableClaim({
      report,
      blockingIssues: [],
      unverifiedCount: 0,
      claimForm: "UB-04",
    });
    expect(emptyCode.validation_result.verdict).toBe("FIX_REQUIRED");
    expect(emptyCode.validation_result.invariant_violations.join(" ")).toContain(
      "no CPT/HCPCS code",
    );

    const inpatient = buildCanonicalBillableClaim({
      report: {
        ...report,
        procedures: [
          {
            cpt: "99223",
            description: "Initial hospital inpatient care",
            evidence_quote: "inpatient hospital",
          },
        ],
      },
      blockingIssues: [],
      unverifiedCount: 0,
      claimForm: "UB-04",
      inpatientFacility: true,
    });
    expect(inpatient.validation_result.verdict).toBe("FIX_REQUIRED");
    expect(inpatient.validation_result.blocking_issues.join(" ")).toContain("ICD-10-PCS");
    expect(inpatient.procedures).toHaveLength(0);
  });
});

describe("specificity and evidence regression cases", () => {
  it("upgrades documented paroxysmal atrial fibrillation from unspecified AF", () => {
    expect(
      correctAtrialFibrillationSpecificity(
        [{ icd10_cm: "I48.91", evidence_quote: "Paroxysmal atrial fibrillation" }],
        "Paroxysmal atrial fibrillation.",
      ),
    ).toMatchObject([{ from: "I48.91", to: "I48.0" }]);
  });

  it("selects the I13 combination when hypertension, heart failure, and CKD coexist", () => {
    const dx = [
      { icd10_cm: "I11.0" },
      { icd10_cm: "I12.9" },
      { icd10_cm: "I50.23" },
      { icd10_cm: "N18.32" },
    ];
    expect(correctHypertensionWithHeartAndCkd(dx)).toMatchObject({
      correction: { from: "I11.0", to: "I13.0" },
      removeIndexes: [1],
    });
    expect(
      correctHypertensionWithHeartAndCkd([...dx.slice(0, 3), { icd10_cm: "N18.6" }])?.correction.to,
    ).toBe("I13.2");
    expect(
      correctHypertensionWithHeartAndCkd(
        dx,
        "Hypertension is unrelated to chronic kidney disease.",
      ),
    ).toBeNull();
  });

  it("normalizes dash variants for matching but retains the original evidence quote", () => {
    const quote = "EF 30-35%";
    const report = {
      diagnoses: [{ icd10_cm: "I50.23", evidence_quote: quote }],
      procedures: [],
    };
    expect(verifyEvidenceQuotes(report, "EF 30–35%.")).toEqual([]);
    expect((report.diagnoses as Array<{ evidence_quote: string }>)[0]?.evidence_quote).toBe(quote);
  });

  it("does not mark Medicare coverage verified when no applicable LCD reference is found", async () => {
    const report: {
      rcm_summary: { scores: { medical_necessity: { verified: boolean } } };
      validation?: { lcd_ncd_references?: string[] };
    } = {
      rcm_summary: { scores: { medical_necessity: { verified: true } } },
    };
    const turso = {
      execute: async (query: string | { sql: string }) => {
        const sql = typeof query === "string" ? query : query.sql;
        return sql.includes("COUNT(*) AS n FROM cms_article") ? { rows: [{ n: 1 }] } : { rows: [] };
      },
    };

    await verifyLcdNcdMedicalNecessity(
      turso,
      [{ icd10_cm: "A40.3" }],
      [{ cpt: "93010", dx_pointers: [1] }],
      report,
      [],
      null,
      "Medicare FFS",
      "2026-12-14",
    );

    expect(report.rcm_summary.scores.medical_necessity.verified).toBe(false);
    expect(report.validation?.lcd_ncd_references).toEqual([]);
  });
});
