import { describe, expect, it } from "vitest";
import { runDeterministicRuleEngine, type CorrectionEntry } from "@/lib/rcm/rule-engine";
import { buildCanonicalBillableClaim } from "@/lib/rcm/billable-claim";
import {
  autoCorrectEm,
  reviewClaim,
  sanitizeValidation,
  verifyEvidenceQuotes,
} from "@/lib/rcm/claim-review";

describe("General Coding Improvement Framework — Regression Suite (T1–T10)", () => {
  it("Law 3: Never silently downcodes physician-documented high-complexity MDM (SURG-001A)", () => {
    const note =
      "History of Present Illness: Acute calculous cholecystitis. Physical Exam: RUQ tenderness. Medical Decision Making: High complexity. Decision for surgery scheduled for tomorrow.";
    const report = {
      diagnoses: [
        {
          icd10_cm: "K80.00",
          icd10_description: "Calculus of gallbladder with acute cholecystitis without obstruction",
          evidence_quote: "Acute calculous cholecystitis",
        },
      ],
      primary_diagnosis_index: 0,
      procedures: [
        {
          line_number: 1,
          cpt: "99223",
          description: "Initial hospital inpatient care",
          modifiers: [],
          dx_pointers: [1],
          place_of_service: "21",
          evidence_quote: "Medical Decision Making: High complexity",
        },
      ],
    };

    const extracted = {
      mdm_inputs: {
        category: "hospital_initial",
        problems: [{ type: "acute_systemic", label: "Acute cholecystitis" }],
        data: { unique_tests_reviewed: 2 },
        risk: { elective_major_surgery_no_risk_factors: true },
        documented_level: "high",
      },
    };

    const emFix = autoCorrectEm(report, extracted, true, note);
    expect(emFix.change).toBeNull();
    expect((emFix.report["procedures"] as Array<{ cpt: string }>)[0]?.cpt).toBe("99223");

    const rev = reviewClaim({
      report: emFix.report,
      recordText: note,
      payer: "Medicare Part B",
      extracted,
    });
    expect(rev.verdict).toBe("FIX_FIRST");
    expect(rev.queries.some((q) => q.topic.includes("99223"))).toBe(true);
  });

  it("Part 2 & 3 (SURG-002A): Appends Mod 57 on E/M and Mod 51 on secondary procedure", () => {
    const note =
      "Acute calculous cholecystitis without obstruction and reducible umbilical hernia without gangrene. Decision for surgery made today.";
    const procedures: Array<Record<string, unknown>> = [
      {
        line_number: 1,
        cpt: "99223",
        modifiers: [],
        dx_pointers: [1],
        evidence_quote: "Decision for surgery made today.",
      },
      {
        line_number: 2,
        cpt: "47563",
        modifiers: [],
        dx_pointers: [1],
        evidence_quote: "Acute calculous cholecystitis",
      },
      {
        line_number: 3,
        cpt: "49585",
        modifiers: [],
        dx_pointers: [2],
        evidence_quote: "reducible umbilical hernia",
      },
    ];
    const corrections: CorrectionEntry[] = [];
    const blockingIssues: string[] = [];

    runDeterministicRuleEngine({
      sourceNote: note,
      procedures,
      cptMetaMap: {
        "99223": { glob_days: "XXX", work_rvu: 3.86 },
        "47563": { glob_days: "090", work_rvu: 11.47 },
        "49585": { glob_days: "090", work_rvu: 6.59 },
      },
      corrections,
      blockingIssues,
    });

    const emMods = (procedures[0]?.["modifiers"] as Array<{ code: string }>).map((m) => m.code);
    const secMods = (procedures[2]?.["modifiers"] as Array<{ code: string }>).map((m) => m.code);
    expect(emMods).toContain("57");
    expect(secMods).toContain("51");
    expect(corrections.length).toBeGreaterThanOrEqual(2);
  });

  it("Part 2.2 & 3.6 & 3.7 (SURG-003A): Maps lesion size bands, pending pathology -> benign 114xx, and RT/LT + Mod 51", () => {
    const note =
      "Excision of 2.2 cm pigmented lesion of right forearm and 1.5 cm pigmented lesion of left forearm. Specimen sent to pathology.";
    const procedures: Array<Record<string, unknown>> = [
      {
        line_number: 1,
        cpt: "99204",
        modifiers: [],
        dx_pointers: [1],
        evidence_quote: "pigmented lesion",
      },
      {
        line_number: 2,
        cpt: "11604",
        modifiers: [],
        dx_pointers: [2],
        evidence_quote: "2.2 cm pigmented lesion of right forearm",
      },
      {
        line_number: 3,
        cpt: "11602",
        modifiers: [],
        dx_pointers: [3],
        evidence_quote: "1.5 cm pigmented lesion of left forearm",
      },
    ];
    const corrections: CorrectionEntry[] = [];
    const blockingIssues: string[] = [];

    runDeterministicRuleEngine({
      sourceNote: note,
      procedures,
      cptMetaMap: {
        "99204": { glob_days: "XXX", work_rvu: 2.6 },
        "11403": { glob_days: "010", work_rvu: 2.2 },
        "11402": { glob_days: "010", work_rvu: 1.7 },
      },
      corrections,
      blockingIssues,
    });

    expect(procedures[1]?.["cpt"]).toBe("11403");
    expect(procedures[2]?.["cpt"]).toBe("11402");
    expect((procedures[1]?.["modifiers"] as Array<{ code: string }>).map((m) => m.code)).toContain(
      "RT",
    );
    expect((procedures[2]?.["modifiers"] as Array<{ code: string }>).map((m) => m.code)).toEqual(
      expect.arrayContaining(["LT", "51"]),
    );
  });

  it("Part 2.1 (IM-001A): Maps great toe / first MTP arthrocentesis without US to 20600-RT", () => {
    const note =
      "Arthrocentesis of the right first MTP joint (great toe) performed without ultrasound guidance.";
    const procedures: Array<Record<string, unknown>> = [
      {
        line_number: 1,
        cpt: "20611",
        modifiers: [],
        dx_pointers: [1],
        evidence_quote: "right first MTP joint (great toe)",
      },
    ];
    const corrections: CorrectionEntry[] = [];
    const blockingIssues: string[] = [];

    runDeterministicRuleEngine({
      sourceNote: note,
      procedures,
      cptMetaMap: { "20600": { glob_days: "000", work_rvu: 0.66 } },
      corrections,
      blockingIssues,
    });

    expect(procedures[0]?.["cpt"]).toBe("20600");
    expect((procedures[0]?.["modifiers"] as Array<{ code: string }>).map((m) => m.code)).toContain(
      "RT",
    );
  });

  it("Law 1, 2 & 5 (ORTH-001A): Enforces bilateral DX pointers parity and removes phantom primary #N findings", () => {
    const report: Record<string, unknown> = {
      primary_diagnosis_index: 0,
      diagnoses: [
        {
          icd10_cm: "M23.221",
          icd10_description: "Derangement of right medial meniscus",
          evidence_quote: "right medial meniscus",
        },
        {
          icd10_cm: "M23.222",
          icd10_description: "Derangement of left medial meniscus",
          evidence_quote: "left medial meniscus",
        },
      ],
      procedures: [
        {
          line_number: 1,
          cpt: "29881",
          description: "Arthroscopy, knee, surgical; with meniscectomy",
          modifiers: [{ code: "50", rationale: "Bilateral" }],
          dx_pointers: [1, 2],
          place_of_service: "24",
          evidence_quote: "bilateral medial meniscectomy",
        },
      ],
    };

    const sanitized = sanitizeValidation(
      {
        overall: "FIX_REQUIRED",
        guideline_checks: [
          {
            area: "Sequencing",
            status: "FAIL",
            detail: "Primary diagnosis is #3 which is out of order.",
          },
        ],
        required_changes: ["Verify primary is #3"],
      },
      report,
    );
    expect(sanitized.removed).toBe(2);
    expect(sanitized.validation["overall"]).toBe("VALIDATED");

    const claim = buildCanonicalBillableClaim({
      report,
      blockingIssues: [],
      unverifiedCount: 0,
      payer: "General",
      claimForm: "CMS-1500",
    });
    expect(claim.procedures[0]?.dx_pointers_zero_based).toEqual([0, 1]);
    expect(claim.procedures[0]?.dx_pointers_one_based).toEqual([1, 2]);
    expect(claim.validation_result.verdict).toBe("READY_TO_BILL");
    expect(claim.validation_result.invariants_passed).toBe(true);
  });

  it("Law 4: Rejects ellipsis truncation and trailing negation omissions in evidence quotes", () => {
    const note =
      "Patient has reducible umbilical hernia, however no gangrene or obstruction is present.";
    const report: Record<string, unknown> = {
      diagnoses: [
        {
          icd10_cm: "K42.1",
          icd10_description: "Umbilical hernia with gangrene",
          evidence_quote: "Patient has reducible umbilical hernia",
        },
        {
          icd10_cm: "K42.9",
          icd10_description: "Umbilical hernia without obstruction or gangrene",
          evidence_quote: "Patient has ... umbilical hernia",
        },
      ],
      procedures: [],
    };

    const findings = verifyEvidenceQuotes(report, note);
    expect(findings.length).toBe(2);
    expect(findings[0]?.area).toBe("evidence");
    expect(findings[1]?.message).toContain("ellipsis");
  });
});
