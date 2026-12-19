import { describe, expect, it } from "vitest";
import fs from "node:fs";
import {
  checkPointers,
  checkG2211,
  checkClia,
  checkEcg,
  checkEmWithProcedure,
  scanDocQuality,
  sanitizeValidation,
  finalizeReport,
  autoCorrectEm,
  reviewClaim,
} from "@/lib/rcm/claim-review";
import { scanMissedCharges } from "@/lib/rcm/missed-charges";
import { checkDxGuards } from "@/lib/rcm/dx-guards";

const dxs = (n: number) => Array.from({ length: n }, (_, i) => ({ icd10_cm: `E11.${i}` }));
const proc = (cpt: string, extra: Record<string, unknown> = {}) => ({
  cpt,
  modifiers: [],
  dx_pointers: [1],
  place_of_service: "11",
  ...extra,
});

const FIXTURE = process.env["FAKE_MR_PATH"] ?? "";
describe("pointers", () => {
  it("accepts valid 1-based pointers", () =>
    expect(
      checkPointers({
        diagnoses: dxs(3),
        procedures: [proc("99214", { dx_pointers: [1, 2, 3] })],
      }).filter((f) => f.severity !== "info"),
    ).toEqual([]));
  it("rejects out-of-range, zero-based, >4 and missing pointers", () => {
    const f = checkPointers({
      diagnoses: dxs(3),
      procedures: [
        proc("99214", { dx_pointers: [0, 1] }),
        proc("17000", { dx_pointers: [4] }),
        proc("93000", { dx_pointers: [1, 2, 3, 3, 2] }),
        proc("83036", { dx_pointers: [] }),
      ],
    });
    expect(f.some((x) => x.message.includes("0-based"))).toBe(true);
    expect(f.some((x) => x.message.includes("points to diagnosis 4"))).toBe(true);
    expect(f.some((x) => x.message.includes("allows 4"))).toBe(true);
    expect(f.some((x) => x.message.includes("no diagnosis pointer"))).toBe(true);
  });
});

describe("G2211", () => {
  const extracted = { mdm_inputs: { problems: [{ type: "chronic_exacerbation", label: "DM" }] } };
  it("warns when G2211 rides on a modifier-25 E/M", () => {
    const f = checkG2211(
      { procedures: [proc("99214", { modifiers: [{ code: "25" }] }), proc("G2211")] },
      "Medicare",
      "",
      extracted,
    );
    expect(f.some((x) => x.severity === "warning" && x.code === "G2211")).toBe(true);
  });
  it("no warning when the other service is a vaccine administration", () => {
    expect(
      checkG2211(
        {
          procedures: [
            proc("99214", { modifiers: [{ code: "25" }] }),
            proc("G0008"),
            proc("G2211"),
          ],
        },
        "Medicare",
        "",
        extracted,
      ).some((x) => x.severity === "warning"),
    ).toBe(false);
  });
  it("errors when G2211 has no office E/M; suggests it for Medicare chronic care without 25", () => {
    expect(
      checkG2211({ procedures: [proc("G2211")] }, "Medicare", "", extracted)[0]?.severity,
    ).toBe("error");
    expect(
      checkG2211({ procedures: [proc("99214")] }, "Medicare", "", extracted).some((x) =>
        x.suggestion?.includes("longitudinal"),
      ),
    ).toBe(true);
    expect(checkG2211({ procedures: [proc("99214")] }, "Aetna", "", extracted)).toEqual([]);
    expect(
      checkG2211({ procedures: [proc("99214")] }, "Medicare Advantage", "", extracted),
    ).toEqual([]);
  });
});

describe("CLIA / ECG / global", () => {
  it("QW missing on 83036 with waived note", () =>
    expect(checkClia({ procedures: [proc("83036")] }, "CLIA-waived analyzer")[0]?.severity).toBe(
      "warning",
    ));
  it("QW present is fine", () =>
    expect(
      checkClia(
        { procedures: [proc("83036", { modifiers: [{ code: "QW" }] })] },
        "CLIA-waived analyzer",
      ),
    ).toEqual([]));
  it("93000 in hospital POS is flagged", () =>
    expect(checkEcg({ procedures: [proc("93000", { place_of_service: "22" })] }, "").length).toBe(
      1,
    ));
  it("E/M with 010-day procedure without 25 is flagged; with 25 it is not", () => {
    const g = new Map([["17000", "010"]]);
    expect(
      checkEmWithProcedure(
        [
          { code: "99214", modifiers: [] },
          { code: "17000", modifiers: [] },
        ],
        g,
      ).length,
    ).toBe(1);
    expect(
      checkEmWithProcedure(
        [
          { code: "99214", modifiers: ["25"] },
          { code: "17000", modifiers: [] },
        ],
        g,
      ),
    ).toEqual([]);
  });
});

const note = FIXTURE !== "" && fs.existsSync(FIXTURE) ? fs.readFileSync(FIXTURE, "utf8") : "";
describe.skipIf(!note)("fake MR doc quality", () => {
  it("hypoglycemia query, garbled order query, medication drift", () => {
    const q = scanDocQuality(note, ["E11.22", "N18.32", "E11.65"]);
    const topics = q.map((x) => x.topic).join(" | ");
    expect(topics).toContain("Hypoglycemia documented, not coded");
    expect(topics).toContain("Unclear statement: ");
    expect(topics.toLowerCase()).toContain("metformin");
    expect(topics.toLowerCase()).toContain("amlodipine");
  });
  it("hypoglycemia query disappears once E11.649 is coded", () => {
    expect(
      scanDocQuality(note, ["E11.22", "E11.649"]).some((x) => x.topic.startsWith("Hypoglycemia")),
    ).toBe(false);
  });
});

describe("missed charges: broader services", () => {
  it("injection, vaccine, UA, strep, spirometry performed; ordered ones ignored", () => {
    const t =
      "Ceftriaxone 1 g given IM in the office today.\nFlu vaccine administered today.\nUrinalysis dipstick performed in office today.\nRapid strep test performed today.\nSpirometry performed today: FEV1 2.1 L.\nChest x-ray ordered.\nSpirometry scheduled next week.";
    const codes = scanMissedCharges(t, [{ code: "99213", modifiers: [] }]).map((x) => x.code);
    expect(codes).toEqual(
      expect.arrayContaining(["96372", "90471", "81000-81003", "87880", "94010"]),
    );
  });
  it("nothing flagged when the matching codes are billed", () => {
    const t = "Ceftriaxone 1 g given IM in the office today.";
    expect(scanMissedCharges(t, [{ code: "96372", modifiers: [] }])).toEqual([]);
  });
  it("tobacco counselling with minutes, ACP with minutes", () => {
    const f = scanMissedCharges(
      "Tobacco cessation counseling provided, 6 minutes.\nAdvance care planning discussed for 25 minutes today.",
      [],
    );
    expect(f.map((x) => x.code).sort()).toEqual(["99406", "99497"]);
  });
});

describe("dx guards: general rules", () => {
  it("I10 + N18 -> I12, I10 + I12, E11.9 with complications, BMI without obesity dx", () => {
    expect(
      checkDxGuards([
        { code: "I10", text: "" },
        { code: "N18.32", text: "" },
      ]).some((f) => f.suggestion.includes("I12")),
    ).toBe(true);
    expect(
      checkDxGuards([
        { code: "I10", text: "" },
        { code: "I12.9", text: "" },
        { code: "N18.32", text: "" },
      ]).some((f) => f.message.includes("combination")),
    ).toBe(true);
    expect(
      checkDxGuards([
        { code: "E11.9", text: "" },
        { code: "E11.42", text: "" },
      ]).some((f) => f.severity === "error"),
    ).toBe(true);
    expect(
      checkDxGuards([{ code: "Z68.34", text: "BMI 34.7" }]).some((f) => f.message.includes("BMI")),
    ).toBe(true);
  });
  it("uncertain wording is an outpatient error but fine for a symptom code or inpatient", () => {
    expect(
      checkDxGuards([
        { code: "J44.9", text: "possible early COPD", quote: "possible early COPD" },
      ]).some((f) => f.severity === "error"),
    ).toBe(true);
    expect(
      checkDxGuards([{ code: "R05.3", text: "possible early COPD", quote: "possible early COPD" }]),
    ).toEqual([]);
    expect(
      checkDxGuards([{ code: "J44.9", text: "probable COPD", quote: "probable COPD" }], {
        inpatient: true,
      }),
    ).toEqual([]);
  });
  it("integral symptom attributed to a coded disease is an info note", () => {
    expect(
      checkDxGuards([
        { code: "R53.83", text: "Fatigue. Likely multifactorial: hyperglycemia and CKD." },
      ]).some((f) => f.severity === "info"),
    ).toBe(true);
  });
});

describe("validation clean-up, E/M auto-correction and verdict", () => {
  const report = {
    diagnoses: [{ icd10_cm: "E11.22" }],
    procedures: [proc("99214", { modifiers: [{ code: "25" }] }), proc("17000"), proc("17003")],
    final_recommendation: { verdict: "READY_TO_BILL", statement: "ok", missing_items: [] },
  };
  const validation = {
    overall: "FIX_REQUIRED",
    code_reviews: [
      { code: "17004", code_type: "CPT", verdict: "NOT_BILLABLE" },
      { code: "17000", code_type: "CPT", verdict: "VALID" },
    ],
    guideline_checks: [
      {
        status: "FAIL",
        detail: "17004 requires 15 or more lesions",
        fix: "Replace 17004 with 17003",
      },
      { status: "PASS", detail: "MUE ok", fix: "None" },
    ],
    denial_risks: [{ risk: "Billing 17004 for three lesions", prevention: "Use 17003" }],
    required_changes: ["Replace 17004 with 17003"],
  };
  it("drops stale statements about codes that are no longer on the claim", () => {
    const r = sanitizeValidation(validation, report);
    expect((r.validation["code_reviews"] as unknown[]).length).toBe(1);
    expect((r.validation["guideline_checks"] as Array<{ status: string }>)[0]?.status).toBe(
      "FIXED",
    );
    expect((r.validation["denial_risks"] as unknown[]).length).toBe(0);
    expect(r.validation["overall"]).toBe("VALIDATED");
    expect(r.removed).toBeGreaterThan(0);
  });
  it("keeps FIX_REQUIRED when a current code is bad", () => {
    expect(
      sanitizeValidation(
        { code_reviews: [{ code: "17000", code_type: "CPT", verdict: "NOT_BILLABLE" }] },
        report,
      ).validation["overall"],
    ).toBe("FIX_REQUIRED");
  });
  it("verdict becomes FIX_FIRST with reasons and the AI verdict is kept", () => {
    const out = finalizeReport(report, validation, {
      verdict: "FIX_FIRST",
      reasons: ["Check: ECG missing"],
    }) as { final_recommendation: Record<string, unknown> };
    expect(out.final_recommendation["verdict"]).toBe("FIX_FIRST");
    expect(out.final_recommendation["ai_verdict"]).toBe("READY_TO_BILL");
    expect(out.final_recommendation["missing_items"]).toContain("Check: ECG missing");
  });
  it("auto-corrects an upcoded E/M (99215 -> 99214) using the time carve-out", () => {
    const rep = {
      diagnoses: [],
      procedures: [
        {
          cpt: "99215",
          description: "x",
          modifiers: [{ code: "25" }],
          evidence_quote: "42 minutes, including 8 minutes for cryotherapy.",
        },
      ],
    };
    const ex = {
      mdm_inputs: {
        em_category: "office_established",
        problems: [{ type: "chronic_exacerbation", label: "DM" }],
        data: { unique_tests_reviewed: 3 },
        risk: { prescription_drug_management: true },
        total_time_minutes: 42,
      },
    };
    const r = autoCorrectEm(rep, ex);
    expect(r.change?.to).toBe("99214");
    expect((r.report["procedures"] as Array<{ cpt: string }>)[0]?.cpt).toBe("99214");
    expect(autoCorrectEm({ diagnoses: [], procedures: [{ cpt: "99213" }] }, ex).change).toBeNull();
  });
  it("reviewClaim: blocking items give FIX_FIRST, clean claim gives READY_TO_BILL", () => {
    const bad = reviewClaim({
      report: { diagnoses: dxs(1), procedures: [proc("99214", { dx_pointers: [5] })] },
      recordText: "",
    });
    expect(bad.verdict).toBe("FIX_FIRST");
    // Every billed code must carry a verbatim quote from the record (evidence rule), so the clean claim includes them.
    const quote = "Routine follow-up.";
    const ok = reviewClaim({
      report: {
        diagnoses: dxs(2).map((d) => ({ ...d, evidence_quote: quote })),
        procedures: [proc("99214", { dx_pointers: [1, 2], evidence_quote: quote })],
      },
      recordText: quote,
    });
    expect(ok.verdict).toBe("READY_TO_BILL");
  });
});
