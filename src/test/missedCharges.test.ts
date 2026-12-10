import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { scanMissedCharges } from "@/lib/rcm/missed-charges";
import { checkDxGuards } from "@/lib/rcm/dx-guards";

const note = `TESTS PERFORMED IN OFFICE TODAY
1. Point-of-care hemoglobin A1c: 9.4%. Test performed and resulted in office using a CLIA-waived analyzer.
2. 12-lead electrocardiogram, tracing obtained in office, personally interpreted by me today: normal sinus rhythm. Interpretation and report written separately.
Chest x-ray, 2 views, ordered today, to be done at outside radiology.
Spirometry ordered, scheduled for next week.
Ordered: repeat BMP, urine microalbumin, and hemoglobin A1c in 3 months.`;

describe("missed-charge scan", () => {
  it("finds ECG 93000 and POC A1c 83036-QW, not the ordered-only items", () => {
    const f = scanMissedCharges(note, [{ code: "99214", modifiers: ["25"] }, { code: "17000", modifiers: [] }]);
    expect(f.map((x) => x.code).sort()).toEqual(["83036", "93000"]);
    expect(f.find((x) => x.code === "83036")?.suggestion).toContain("QW");
  });
  it("nothing flagged when billed correctly", () => {
    expect(scanMissedCharges(note, [{ code: "93000", modifiers: [] }, { code: "83036", modifiers: ["QW"] }])).toEqual([]);
  });
  it("flags 83036 billed without QW", () => {
    const f = scanMissedCharges(note, [{ code: "93000", modifiers: [] }, { code: "83036", modifiers: [] }]);
    expect(f).toHaveLength(1);
    expect(f[0]?.suggestion).toContain("QW");
  });
  it("ECG only ordered or historical is not flagged", () => {
    expect(scanMissedCharges("ECG ordered for next week.\nPrior ECG normal in 2024.", [])).toEqual([]);
  });
  it("hyperglycemia documented but no E11.65", () => {
    const f = checkDxGuards([{ code: "E11.42", text: "Uncontrolled with hyperglycemia, A1c 9.4%" }]);
    expect(f.some((x) => x.suggestion.includes("E11.65"))).toBe(true);
    expect(checkDxGuards([{ code: "E11.42", text: "Uncontrolled with hyperglycemia" }, { code: "E11.65", text: "hyperglycemia" }])).toEqual([]);
  });
});
