import { describe, expect, it } from "vitest";
import {
  computeEmLevel,
  auditReportedEm,
  levelByTime,
  dataLevel,
  riskLevel,
  problemsLevel,
} from "@/lib/rcm/em-mdm";

describe("E/M MDM calculator", () => {
  it("2 stable chronic illnesses + prescription management = moderate -> 99214", () => {
    const r = computeEmLevel({
      category: "office_established",
      problems: [
        { type: "stable_chronic", label: "HTN" },
        { type: "stable_chronic", label: "DM2" },
      ],
      data: { unique_tests_ordered: 1 },
      risk: { prescription_drug_management: true },
    });
    expect(r.mdm.problems.level).toBe("moderate");
    expect(r.mdm.data.level).toBe("straightforward");
    expect(r.mdm.risk.level).toBe("moderate");
    expect(r.mdm.level).toBe("moderate"); // 2 of 3
    expect(r.recommended.code).toBe("99214");
  });

  it("median rule: one high element alone does not make high", () => {
    const r = computeEmLevel({
      category: "office_new",
      problems: [{ type: "threat_to_life_or_bodily_function" }],
      data: {},
      risk: { otc_drugs_or_minor_procedure_low_risk: true },
    });
    expect(r.mdm.level).toBe("low");
    expect(r.recommended.code).toBe("99203");
  });

  it("data: 3 category-1 items = moderate, two categories = extensive", () => {
    expect(dataLevel({ unique_tests_ordered: 2, external_notes_sources: 1 }).level).toBe(
      "moderate",
    );
    expect(dataLevel({ unique_tests_ordered: 3, independent_interpretation: true }).level).toBe(
      "high",
    );
    expect(dataLevel({ unique_tests_ordered: 2 }).level).toBe("low");
    expect(dataLevel({ external_discussion: true }).level).toBe("moderate");
  });

  it("risk / problems edge cases", () => {
    expect(riskLevel({ decision_hospitalization_or_escalation: true }).level).toBe("high");
    expect(
      problemsLevel([{ type: "self_limited_minor" }, { type: "self_limited_minor" }]).level,
    ).toBe("low");
    expect(problemsLevel([{ type: "chronic_exacerbation" }]).level).toBe("moderate");
  });

  it("time can raise the level above MDM and unlock prolonged service", () => {
    const base = {
      category: "office_established" as const,
      problems: [{ type: "stable_chronic" as const }],
      data: {},
      risk: { prescription_drug_management: true },
    };
    const r = computeEmLevel({ ...base, total_time_minutes: 58 });
    expect(r.mdm.code).toBe("99213");
    expect(r.time?.code).toBe("99215");
    expect(r.recommended).toEqual({ code: "99215", basis: "time" });
    expect(r.prolonged?.code).toBe("99417"); // 58 >= 55
    const mc = computeEmLevel({ ...base, total_time_minutes: 70, medicare: true });
    expect(mc.prolonged?.code).toBe("G2212"); // 70 >= 69
    expect(
      computeEmLevel({ ...base, total_time_minutes: 68, medicare: true }).prolonged,
    ).toBeNull();
  });

  it("levelByTime handles hospital and ED", () => {
    expect(levelByTime("hospital_subsequent", 36)?.code).toBe("99232");
    expect(levelByTime("ed", 120)).toBeNull();
  });

  it("flags upcoding", () => {
    const r = computeEmLevel({
      category: "office_established",
      problems: [{ type: "stable_chronic" }],
      data: {},
      risk: { prescription_drug_management: true },
    });
    expect(auditReportedEm("99215", r).status).toBe("upcoded");
    expect(auditReportedEm("99213", r).status).toBe("match");
    expect(auditReportedEm("99203", r).status).toBe("category_mismatch");
  });

  it("time spent on a separately billed procedure is not counted toward E/M time (42 total - 8 = 34 -> 99214, not 99215)", () => {
    const base = {
      category: "office_established" as const,
      problems: [{ type: "chronic_exacerbation" as const, label: "DM" }],
      data: { unique_tests_reviewed: 3, independent_historian: true },
      risk: { prescription_drug_management: true },
    };
    const withCarve = computeEmLevel({
      ...base,
      total_time_minutes: 42,
      separately_reported_minutes: 8,
    });
    expect(withCarve.time?.minutes).toBe(34);
    expect(withCarve.recommended.code).toBe("99214");
    expect(auditReportedEm("99215", withCarve).status).toBe("upcoded");
    expect(computeEmLevel({ ...base, total_time_minutes: 42 }).recommended.code).toBe("99215");
  });
});
