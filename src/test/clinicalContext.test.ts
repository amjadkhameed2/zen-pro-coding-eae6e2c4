import { describe, expect, it } from "vitest";
import { addClinicalContext, classifyClinicalContext } from "@/lib/clinical-context";

describe("classifyClinicalContext", () => {
  it("marks an explicitly denied condition as absent", () => {
    expect(classifyClinicalContext("chest pain", "Patient denies chest pain.")).toEqual({
      assertion: "absent",
      experiencer: "patient",
      temporality: "current",
    });
  });

  it("marks rule-out diagnoses as uncertain", () => {
    expect(
      classifyClinicalContext("pulmonary embolism", "Rule out pulmonary embolism.").assertion,
    ).toBe("uncertain");
  });

  it("distinguishes a family member's condition from the patient's", () => {
    expect(classifyClinicalContext("diabetes", "Father had diabetes.").experiencer).toBe(
      "family_member",
    );
  });

  it("does not carry negation across a contrasting clause", () => {
    expect(
      classifyClinicalContext("cough", "No fever, but the patient has a cough.").assertion,
    ).toBe("present");
  });

  it("adds context fields without changing the existing assessment fields", () => {
    const enriched = addClinicalContext({
      assessment: [
        {
          problem: "hypertension",
          status: "history_of",
          evidence_quote: "History of hypertension.",
        },
      ],
    });
    const assessment = enriched["assessment"];

    expect(Array.isArray(assessment)).toBe(true);
    expect((assessment as unknown[])[0]).toMatchObject({
      problem: "hypertension",
      status: "history_of",
      assertion: "present",
      experiencer: "patient",
      temporality: "historical",
    });
  });
});
import { classifyClinicalContextDetailed, resolveCodingSetting } from "@/lib/clinical-context";

describe("ConText / NegEx upgrade", () => {
  const note = "Denies chest pain or SOB. Rule out acute PE. Father had CAD. History of HTN.";
  it("reproduces the architecture-guide example", () => {
    expect(classifyClinicalContextDetailed("chest pain", note)).toMatchObject({
      assertion: "absent",
      experiencer: "patient",
      temporality: "current",
      coding_action: "do_not_code",
    });
    expect(classifyClinicalContextDetailed("SOB", note)).toMatchObject({ assertion: "absent" });
    expect(classifyClinicalContextDetailed("acute PE", note)).toMatchObject({
      assertion: "uncertain",
      coding_action: "code_symptoms_instead",
    });
    expect(classifyClinicalContextDetailed("CAD", note)).toMatchObject({
      experiencer: "family_member",
      coding_action: "family_history_code",
    });
    expect(classifyClinicalContextDetailed("HTN", note)).toMatchObject({
      assertion: "present",
      temporality: "historical",
      coding_action: "history_code",
    });
  });

  const mixed = "No chest pain, rule out MI, history of CABG, family history of DM";
  it("keeps each list item in its own clause", () => {
    expect(classifyClinicalContextDetailed("chest pain", mixed).assertion).toBe("absent");
    expect(classifyClinicalContextDetailed("MI", mixed).assertion).toBe("uncertain");
    expect(classifyClinicalContextDetailed("CABG", mixed)).toMatchObject({
      assertion: "present",
      temporality: "historical",
    });
    expect(classifyClinicalContextDetailed("DM", mixed)).toMatchObject({
      experiencer: "family_member",
    });
  });

  it("does not treat pseudo-negation as negation", () => {
    expect(classifyClinicalContext("edema", "There is no change in edema.").assertion).toBe(
      "present",
    );
    expect(classifyClinicalContext("PE", "Cannot rule out PE.").assertion).toBe("uncertain");
  });

  it("handles post-negation and consistent-with language", () => {
    expect(classifyClinicalContext("pneumonia", "Pneumonia was ruled out.").assertion).toBe(
      "absent",
    );
    expect(
      classifyClinicalContext("pneumonia", "Findings consistent with pneumonia.").assertion,
    ).toBe("uncertain");
  });

  it("applies the inpatient facility vs professional setting rule", () => {
    const q = "Probable pneumonia.";
    expect(classifyClinicalContextDetailed("pneumonia", q).coding_action).toBe(
      "code_symptoms_instead",
    );
    expect(
      classifyClinicalContextDetailed("pneumonia", q, { setting: "inpatient_facility" })
        .coding_action,
    ).toBe("code_as_diagnosis");
    expect(resolveCodingSetting({ placeOfService: "21", claimType: "facility" })).toBe(
      "inpatient_facility",
    );
    expect(resolveCodingSetting({ placeOfService: "21", claimType: "professional" })).toBe(
      "outpatient",
    );
    expect(resolveCodingSetting({ placeOfService: "11", claimType: "facility" })).toBe(
      "outpatient",
    );
  });

  it("marks resolved and planned conditions", () => {
    expect(classifyClinicalContextDetailed("pneumonia", "Pneumonia has resolved.")).toMatchObject({
      temporality: "resolved",
      coding_action: "history_code",
    });
    expect(
      classifyClinicalContextDetailed("cholecystectomy", "Patient scheduled for cholecystectomy."),
    ).toMatchObject({ temporality: "planned", coding_action: "do_not_code" });
  });
});
