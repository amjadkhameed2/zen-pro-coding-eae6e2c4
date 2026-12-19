import { describe, it, expect } from "vitest";
import { applyClaimCorrections, decisionForSurgery } from "@/lib/rcm/claim-corrections";
import {
  autoCorrectEm,
  emHeldByProviderStatement,
  statedMdmLevel,
  stampDocumentedMdm,
  claimLines,
} from "@/lib/rcm/claim-review";
import { runRcmRules } from "@/lib/rcm/rcm-checks";

const REC =
  "Inpatient admission. Acute calculous cholecystitis confirmed on ultrasound and labs. Surgeon evaluates patient and makes decision to proceed with laparoscopic cholecystectomy tomorrow. Medical decision making: high complexity (decision for major surgery with identified risk factors).";
const extracted = {
  mdm_inputs: {
    em_category: "hospital_initial",
    problems: [{ type: "acute_systemic", label: "cholecystitis" }],
    data: {},
    risk: { elective_major_surgery_with_risk_factors: true },
  },
};
const rep = (code: string) => ({
  diagnoses: [
    {
      icd10_cm: "K80.00",
      icd10_description: "Calculus of gallbladder with acute cholecystitis without obstruction",
    },
  ],
  primary_diagnosis_index: 1,
  procedures: [
    { cpt: code, modifiers: [], units: { value: 1 }, dx_pointers: [1], place_of_service: "21" },
  ],
});

describe("decision for surgery (modifier 57)", () => {
  it("detects the decision with timing", () =>
    expect(decisionForSurgery(REC)).toMatchObject({ found: true, timed: true }));
  it("adds 57 and normalises primary index", () => {
    const r = applyClaimCorrections(rep("99223") as never, REC);
    expect(claimLines(r.report as never)[0]!.modifiers).toEqual(["57"]);
    expect((r.report as Record<string, unknown>)["primary_diagnosis_index"]).toBe(0);
  });
  it("does not add 57 without timing; warns instead", () => {
    const t = "Surgeon makes decision to proceed with cholecystectomy next month.";
    const r = applyClaimCorrections(rep("99223") as never, t);
    expect(claimLines(r.report as never)[0]!.modifiers).toEqual([]);
    expect(r.findings.some((f) => f.area === "modifier")).toBe(true);
  });
  it("no surgery decision, no 57", () =>
    expect(
      claimLines(
        applyClaimCorrections(rep("99223") as never, "Admitted for pneumonia.").report as never,
      )[0]!.modifiers,
    ).toEqual([]));
});

describe("provider-stated MDM is not silently downcoded", () => {
  it("reads the level", () => expect(statedMdmLevel(REC)).toBe("high"));
  it("holds 99223 and does not rewrite it", () => {
    expect(emHeldByProviderStatement(rep("99223") as never, extracted, REC)).not.toBeNull();
    const out = autoCorrectEm(rep("99223") as never, extracted, false, REC);
    expect(out.change).toBeNull();
  });
  it("rules layer warns instead of erroring when stamped", () => {
    const r = runRcmRules({
      report: rep("99223") as never,
      extracted: stampDocumentedMdm(extracted, REC),
    });
    const f = r.findings.filter((x) => x.area === "em_level");
    expect(f.length).toBeGreaterThan(0);
    expect(f.every((x) => x.severity !== "error")).toBe(true);
  });
  it("still downcodes when the provider does not state that level", () => {
    const out = autoCorrectEm(
      rep("99223") as never,
      extracted,
      false,
      "Medical decision making: moderate complexity.",
    );
    expect(out.change?.to).toBe("99222");
  });
});
