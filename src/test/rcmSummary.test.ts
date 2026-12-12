import { describe, expect, it } from "vitest";
import { parseRcmSummary } from "@/lib/rcm-summary-parser";

const scores = {
  coding_accuracy: { score: 90, basis: "Checks passed" },
  medical_necessity: { score: 80, basis: "Diagnosis links", verified: true },
  documentation: { score: 85, basis: "No gaps" },
  overall: 85,
  label: "Fix before submitting",
};

describe("parseRcmSummary", () => {
  it("normalizes absent or malformed nested collections instead of breaking report rendering", () => {
    const parsed = parseRcmSummary({
      scores,
      evidence: null,
      physician_queries: {},
      corrections: {},
      review: { reasons: null, findings: null },
      rvu: { items: [null], total: "invalid" },
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.evidence).toEqual([]);
    expect(parsed?.physician_queries).toEqual([]);
    expect(parsed?.corrections).toEqual([]);
    expect(parsed?.review).toEqual({ verdict: "", reasons: [], findings: [] });
    expect(parsed?.rvu).toEqual({ items: [], total: 0, conversionFactor: 0 });
  });

  it("omits a summary when its required score breakdown is incomplete", () => {
    expect(parseRcmSummary({ scores: { overall: 85 } })).toBeNull();
  });
});
