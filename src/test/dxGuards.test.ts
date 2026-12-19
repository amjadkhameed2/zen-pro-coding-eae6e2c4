import { describe, expect, it } from "vitest";
import { checkDxGuards } from "@/lib/rcm/dx-guards";

describe("dx guards", () => {
  it("flags morbid obesity code when class 1 / BMI 34.7 is documented", () => {
    const f = checkDxGuards([{ code: "E66.01", text: "Obesity, class 1, BMI 34.7." }]);
    expect(f.some((x) => x.severity === "error" && x.suggestion.includes("E66.811"))).toBe(true);
    expect(f.some((x) => x.message.includes("no Z68"))).toBe(true);
  });
  it("suggests class code instead of E66.9 and accepts it when Z68 is present", () => {
    const f = checkDxGuards([
      { code: "E66.9", text: "Obesity, class 1, BMI 34.7." },
      { code: "Z68.34", text: "BMI 34.7" },
    ]);
    expect(f.some((x) => x.suggestion.includes("E66.811"))).toBe(true);
    expect(f.some((x) => x.message.includes("no Z68"))).toBe(false);
  });
  it("does not flag a correct E66.811 + Z68.34", () => {
    expect(
      checkDxGuards([
        { code: "E66.811", text: "Obesity, class 1, BMI 34.7." },
        { code: "Z68.34", text: "BMI 34.7" },
      ]),
    ).toEqual([]);
  });
  it("chronic cough R05.9 -> R05.3; R05.3 passes", () => {
    expect(
      checkDxGuards([{ code: "R05.9", text: "Chronic cough for 3 months" }])[0]?.suggestion,
    ).toContain("R05.3");
    expect(checkDxGuards([{ code: "R05.3", text: "Chronic cough" }])).toEqual([]);
  });
  it("E11.40 with peripheral neuropathy -> E11.42", () => {
    expect(
      checkDxGuards([{ code: "E11.40", text: "diabetic peripheral neuropathy" }])[0]?.suggestion,
    ).toContain("E11.42");
    expect(checkDxGuards([{ code: "E11.40", text: "diabetic neuropathy" }])).toEqual([]);
  });
  it("E16.x with diabetes code -> E11.649", () => {
    const f = checkDxGuards([
      { code: "E11.22", text: "T2DM with CKD" },
      { code: "E16.0", text: "nocturnal hypoglycemia without coma" },
    ]);
    expect(f.find((x) => x.code === "E16.0")?.suggestion).toContain("E11.649");
  });
  it("E16.x without diabetes is not flagged", () => {
    expect(checkDxGuards([{ code: "E16.2", text: "hypoglycemia" }])).toEqual([]);
  });
});

import { runRcmRules } from "@/lib/rcm/rcm-checks";
describe("E/M time carve-out fallback", () => {
  it("reads 'including 8 minutes for cryotherapy' from the cited quote and does not allow 99215 by time", () => {
    const report = {
      diagnoses: [],
      procedures: [
        {
          cpt: "99215",
          line_number: 1,
          modifiers: [{ code: "25" }],
          evidence_quote: "Total time ... 42 minutes, including 8 minutes for cryotherapy.",
        },
      ],
    };
    const extracted = {
      mdm_inputs: {
        em_category: "office_established",
        problems: [{ type: "chronic_exacerbation", label: "DM" }],
        data: { unique_tests_reviewed: 3 },
        risk: { prescription_drug_management: true },
        total_time_minutes: 42,
      },
    };
    const r = runRcmRules({ report, extracted });
    expect(r.em?.time?.minutes).toBe(34);
    expect(r.em?.recommended.code).toBe("99214");
    expect(r.emAudit?.status).toBe("upcoded");
  });
});
