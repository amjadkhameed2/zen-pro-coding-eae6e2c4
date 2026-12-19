import { describe, it, expect } from "vitest";
import {
  checkDxCoverage,
  finalizeReport,
  posIsConsistent,
  claimLines,
} from "@/lib/rcm/claim-review";
import { applyClaimCorrections } from "@/lib/rcm/claim-corrections";

const base = (ptr: number[]) => ({
  diagnoses: [
    {
      icd10_cm: "M23.221",
      icd10_description:
        "Derangement of posterior horn of medial meniscus due to old tear or injury, right knee",
    },
    {
      icd10_cm: "M23.222",
      icd10_description:
        "Derangement of posterior horn of medial meniscus due to old tear or injury, left knee",
    },
  ],
  primary_diagnosis_index: 0,
  procedures: [
    { cpt: "29881", modifiers: ["50"], units: 1, dx_pointers: ptr, place_of_service: "24" },
  ],
  documentation_gaps: [
    {
      area: "Documentation",
      description: "Procedure-only note lacks E/M documentation",
      severity: "low",
    },
  ],
});
const REC = "Place of service (POS) 24\nProcedure: arthroscopic partial medial meniscectomy";

describe("bilateral / orphan dx", () => {
  it("accepts both laterality pointers", () =>
    expect(checkDxCoverage(base([1, 2])).filter((f) => f.severity !== "info")).toEqual([]));
  it("flags a one-sided pointer and auto-fixes it", () => {
    expect(checkDxCoverage(base([1])).some((f) => f.severity === "warning")).toBe(true);
    const r = applyClaimCorrections(base([1]) as never, REC);
    expect(claimLines(r.report as never)[0]!.pointers).toEqual([1, 2]);
    expect(checkDxCoverage(r.report as never).filter((f) => f.severity === "warning")).toEqual([]);
  });
  it("flags an unlinked primary diagnosis", () => {
    const rep = { ...base([2]) };
    expect(checkDxCoverage(rep).some((f) => f.severity === "warning" && f.code === "M23.221")).toBe(
      true,
    );
  });
});

describe("validation cleanup", () => {
  it("POS 24 stated in the record is not a failure; E/M gap dropped for procedure-only claim", () => {
    expect(posIsConsistent(base([1, 2]) as never, REC)).toBe(true);
    const v = {
      guideline_checks: [
        {
          guideline: "Place of Service",
          status: "FAIL",
          detail: "POS 24 - verify appropriateness",
        },
      ],
      required_changes: ["Verify and confirm Place of Service 24 appropriateness"],
    };
    const out = finalizeReport(
      base([1, 2]) as never,
      v,
      { verdict: "READY_TO_BILL", reasons: [] },
      REC,
    ) as Record<string, unknown>;
    expect((out["compliance_validation"] as Record<string, unknown>)["overall"]).toBe("VALIDATED");
    expect(out["documentation_gaps"]).toEqual([]);
  });
  it("keeps a POS failure when the record does not state that POS", () => {
    const v = {
      guideline_checks: [
        {
          guideline: "Place of Service",
          status: "FAIL",
          detail: "POS 24 - verify appropriateness",
        },
      ],
    };
    const out = finalizeReport(
      base([1, 2]) as never,
      v,
      { verdict: "READY_TO_BILL", reasons: [] },
      "no pos here",
    ) as Record<string, unknown>;
    expect((out["compliance_validation"] as Record<string, unknown>)["overall"]).toBe(
      "FIX_REQUIRED",
    );
  });
});
