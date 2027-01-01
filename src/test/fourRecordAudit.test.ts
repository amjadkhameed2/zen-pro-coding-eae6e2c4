import { describe, expect, it } from "vitest";
import { runFinalClaimGate } from "@/lib/rcm/guards/claim-gate.validator";
import { scanMissedCharges } from "@/lib/rcm/missed-charges";
import { checkDxGuards } from "@/lib/rcm/dx-guards";
import { runRcmRules } from "@/lib/rcm/rcm-checks";
import { resolvePayerContext, resolveBillingContext } from "@/lib/rcm/payer";

function createMockTurso(opts: { lcdCoveredCodes?: string[] } = {}) {
  const icdMap: Record<string, string> = {
    "J44.1": "Chronic obstructive pulmonary disease with (acute) exacerbation",
    "I10": "Essential (primary) hypertension",
    "E11.40": "Type 2 diabetes mellitus with diabetic neuropathy, unspecified",
    "E11.42": "Type 2 diabetes mellitus with diabetic polyneuropathy",
    "M23.221": "Derangement of posterior horn of medial meniscus due to old tear or injury, right knee",
    "R53.82": "Chronic fatigue, unspecified",
    "R53.83": "Other fatigue",
    "E03.9": "Hypothyroidism, unspecified",
  };
  const cptMap: Record<string, { desc: string; glob: string; rvu: number }> = {
    "99213": { desc: "Office or other outpatient visit, established patient, low MDM", glob: "XXX", rvu: 1.3 },
    "99214": { desc: "Office or other outpatient visit, established patient, moderate MDM", glob: "XXX", rvu: 1.92 },
    "71046": { desc: "Radiologic examination, chest; 2 views", glob: "XXX", rvu: 0.22 },
    "94010": { desc: "Spirometry, including graphic record", glob: "XXX", rvu: 0.17 },
    "29881": { desc: "Arthroscopy, knee, surgical; with meniscectomy (medial OR lateral)", glob: "090", rvu: 7.77 },
  };

  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    execute: async (query: any) => {
      const sql = typeof query === "string" ? query : String(query?.sql ?? "");
      const args = Array.isArray(query?.args) ? query.args : [];

      if (/FROM\s+icd10_codes/i.test(sql)) {
        const code = String(args[0] ?? "").toUpperCase();
        if (icdMap[code]) {
          return { rows: [{ code, is_billable: 1, long_description: icdMap[code] }] };
        }
        return { rows: [] };
      }
      if (/FROM\s+cpt_codes/i.test(sql)) {
        if (/pctc_ind/i.test(sql)) return { rows: [] };
        const code = String(args[0] ?? "").toUpperCase();
        const hit = cptMap[code];
        if (hit) {
          return {
            rows: [
              {
                hcpcs: code,
                description: hit.desc,
                work_rvu: hit.rvu,
                glob_days: hit.glob,
                mult_proc: "0",
                bilat_surg: "0",
                pctc_ind: "0",
                asst_surg: "0",
                status_code: "A",
              },
            ],
          };
        }
        return { rows: [] };
      }
      if (/SELECT\s+COUNT\(\*\)\s+AS\s+n\s+FROM\s+cms_article\b/i.test(sql)) {
        return { rows: [{ n: 1 }] };
      }
      if (/FROM\s+cms_article\b/i.test(sql) && /JOIN\s+cms_article_hcpc/i.test(sql)) {
        const code = String(args[0] ?? "").toUpperCase();
        if (code === "71046") {
          return { rows: [{ article_id: 57497, article_version: 1, title: "Chest X-Ray LCD" }] };
        }
        return { rows: [] };
      }
      if (/SELECT\s+COUNT\(\*\)\s+AS\s+n\s+FROM\s+cms_article_icd_cov/i.test(sql)) {
        return { rows: [{ n: 1 }] };
      }
      if (/SELECT\s+COUNT\(\*\)\s+AS\s+n\s+FROM\s+cms_article_icd_nc/i.test(sql)) {
        return { rows: [{ n: 0 }] };
      }
      if (/FROM\s+cms_article_icd_cov/i.test(sql)) {
        const covered = new Set((opts.lcdCoveredCodes ?? []).map((c) => c.toUpperCase()));
        const match = args.find((a: unknown) => covered.has(String(a).toUpperCase()));
        if (match) {
          return { rows: [{ article_id: 57497, title: "Chest X-Ray LCD", icd10: String(match) }] };
        }
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
}

describe("ZenPro 4-Record Audit & Engineering Fix Plan Regression Suite", () => {
  it("Record 01 (Original Medicare COPD): catches unsupported POS 19, LCD mismatch, and contradictory summary", async () => {
    const note = [
      "Original Medicare Part B. Date of Service: 2026-10-15.",
      "Location: Hospital outpatient department.",
      "Assessment: COPD with acute exacerbation. Essential hypertension.",
      "Chest X-ray 2 views ordered for persistent cough and performed today.",
      "Spirometry performed and interpreted today.",
    ].join("\n");

    const rawReport = {
      diagnoses: [
        { icd10_cm: "J44.1", evidence_quote: "COPD with acute exacerbation." },
        { icd10_cm: "I10", evidence_quote: "Essential hypertension." },
      ],
      procedures: [
        {
          line_number: 1,
          cpt: "71046",
          dx_pointers: [1],
          place_of_service: "19",
          evidence_quote: "Chest X-ray 2 views ordered for persistent cough and performed today.",
        },
        {
          line_number: 2,
          cpt: "94010",
          dx_pointers: [1],
          place_of_service: "19",
          evidence_quote: "Spirometry performed and interpreted today.",
        },
      ],
      coder_summary: "All services are fully supported and ready to bill.",
      final_recommendation: { verdict: "READY_TO_BILL" },
      rcm_summary: { scores: { medical_necessity: { score: 100, verified: true, basis: "" } } },
    };

    const res = await runFinalClaimGate(createMockTurso({ lcdCoveredCodes: [] }), note, rawReport, {
      payer: "Original Medicare",
      dosList: ["2026-10-15"],
    });

    expect(res.diagnoses.map((d: { icd10_cm: string }) => d.icd10_cm)).toContain("J44.1");
    expect(res.procedures.map((p: { cpt: string }) => p.cpt)).toEqual(["71046", "94010"]);
    expect(res.validation_result.verdict).toBe("FIX_REQUIRED");
    expect(res.final_recommendation.verdict).toBe("FIX_REQUIRED");
    expect(res.validation_result.denial_risk.reasons.some((r: string) => /POS 19/i.test(r))).toBe(true);
    expect(res.validation_result.denial_risk.reasons.some((r: string) => /LCD/i.test(r))).toBe(true);
    expect(res.coder_summary).not.toMatch(/all services are fully supported/i);
    expect(res.validation_result.scores.clean_claim).toBeLessThan(100);
  });

  it("Record 02 (Medicare Advantage diabetes): upgrades E11.40->E11.42, flags HbA1c/CMP, rejects invented exacerbation", async () => {
    const note = [
      "Insurance: Humana Medicare Advantage PPO. DOS: 2026-10-15.",
      "Assessment: Type 2 diabetes mellitus with diabetic polyneuropathy, increasing foot tingling.",
      "Plan: Continue metformin 1000 mg daily. HbA1c and CMP ordered and collected today.",
    ].join("\n");

    const rawReport = {
      diagnoses: [
        {
          icd10_cm: "E11.40",
          evidence_quote: "Type 2 diabetes mellitus with diabetic polyneuropathy, increasing foot tingling.",
        },
      ],
      procedures: [
        {
          line_number: 1,
          cpt: "99214",
          dx_pointers: [1],
          place_of_service: "11",
          evidence_quote: "Type 2 diabetes mellitus with diabetic polyneuropathy",
        },
      ],
      rcm_summary: { scores: { medical_necessity: { score: 100, verified: true, basis: "" } } },
    };

    const extracted = {
      insurance: { payer_name: "Humana Medicare Advantage PPO" },
      encounter: { date_of_service: "2026-10-15", place_of_service: "11", billing_entity_type: "professional" },
      mdm_inputs: {
        em_category: "office_established",
        problems: [{ type: "chronic_exacerbation", label: "Type 2 diabetes" }],
        data: { unique_tests_ordered: 2 },
        risk: { prescription_drug_management: true },
      },
    };

    const res = await runFinalClaimGate(createMockTurso(), note, rawReport, {
      payer: null,
      dosList: ["2026-10-15"],
      extracted,
    });

    // E11.40 upgraded to E11.42
    expect(res.diagnoses[0].icd10_cm).toBe("E11.42");
    // Payer extracted from insurance.payer_name
    expect(res.payer_context.payer_name).toBe("Humana Medicare Advantage PPO");
    expect(res.payer_context.payer_class).toBe("MEDICARE_ADVANTAGE");
    // Missed lab warnings for HbA1c and CMP
    const missed = scanMissedCharges(note, [{ code: "99214", modifiers: [] }]);
    expect(missed.map((m) => m.code)).toEqual(expect.arrayContaining(["83036", "80053"]));
    expect(missed.every((m) => m.auto === false)).toBe(true);
    // Invented exacerbation & passive prescription drug management caught
    const rcm = runRcmRules({ report: res, extracted, recordText: note });
    expect(rcm.findings.some((f) => /exacerbation/i.test(f.message))).toBe(true);
    expect(rcm.findings.some((f) => /prescription drug management/i.test(f.message))).toBe(true);
    // Cannot be READY_TO_BILL or 100/100
    expect(res.validation_result.verdict).toBe("FIX_REQUIRED");
    expect(res.validation_result.scores.clean_claim).toBeLessThan(100);
  });

  it("Record 03 (Commercial knee surgery): preserves Horizon Commercial PPO, queries M23.221, marks auth NOT_VERIFIED, requires billing entity", async () => {
    const note = [
      "Insurance: Horizon Commercial PPO. DOS: 2026-10-15.",
      "Operative Report: Twisting injury 6 months ago. Complex posterior-horn medial meniscus tear, right knee.",
      "Procedure: Right knee arthroscopic partial medial meniscectomy performed.",
    ].join("\n");

    const rawReport = {
      diagnoses: [
        {
          icd10_cm: "M23.221",
          evidence_quote: "Complex posterior-horn medial meniscus tear, right knee.",
        },
      ],
      procedures: [
        {
          line_number: 1,
          cpt: "29881",
          modifiers: [{ code: "RT", rationale: "Right knee" }],
          dx_pointers: [1],
          place_of_service: "24",
          evidence_quote: "Right knee arthroscopic partial medial meniscectomy performed.",
        },
      ],
      rcm_summary: { scores: { medical_necessity: { score: 100, verified: true, basis: "" } } },
    };

    const extracted = {
      insurance: { payer_name: "Horizon Commercial PPO" },
      encounter: { date_of_service: "2026-10-15", place_of_service: "24" },
    };

    const res = await runFinalClaimGate(createMockTurso(), note, rawReport, {
      payer: null,
      dosList: ["2026-10-15"],
      extracted,
    });

    expect(res.procedures[0].cpt).toBe("29881");
    expect(res.payer_context.payer_name).toBe("Horizon Commercial PPO");
    expect(res.payer_context.payer_class).toBe("COMMERCIAL");
    expect(res.billable_claim.claim_form).toBeNull();
    // Neutral query for traumatic vs old/degenerative meniscal tear
    expect(
      res.rcm_summary.physician_queries.some((q: { topic: string }) =>
        /meniscal tear/i.test(q.topic),
      ),
    ).toBe(true);
    // Prior auth & payer policy must be NOT_VERIFIED, never N/A or PASS
    const authCheck = res.scrubbing.checks.find((c: { check: string }) =>
      /prior authorization/i.test(c.check),
    );
    expect(authCheck?.status).toBe("NOT_CHECKED");
    expect(res.validation_result.verdict).toBe("FIX_REQUIRED");
    expect(res.validation_result.scores.clean_claim).toBeLessThan(100);
  });

  it("Record 04 (Commercial fatigue): corrects R53.82->R53.83, flags CBC/TSH without guessing 85025/85027, rejects uncertain prognosis", async () => {
    const note = [
      "Insurance: Aetna Commercial. DOS: 2026-10-15.",
      "Assessment: Fatigue, unspecified (lasting 2 months). Hypertension, stable. Hypothyroidism, stable.",
      "Plan: CBC and TSH ordered and collected today.",
    ].join("\n");

    const rawReport = {
      diagnoses: [
        { icd10_cm: "R53.82", evidence_quote: "Fatigue, unspecified (lasting 2 months)." },
        { icd10_cm: "I10", evidence_quote: "Hypertension, stable." },
        { icd10_cm: "E03.9", evidence_quote: "Hypothyroidism, stable." },
      ],
      procedures: [
        {
          line_number: 1,
          cpt: "99214",
          dx_pointers: [1, 2, 3],
          place_of_service: "11",
          evidence_quote: "Fatigue, unspecified (lasting 2 months).",
        },
      ],
      rcm_summary: { scores: { medical_necessity: { score: 100, verified: true, basis: "" } } },
    };

    const extracted = {
      insurance: { payer_name: "Aetna Commercial" },
      encounter: { date_of_service: "2026-10-15", place_of_service: "11", billing_entity_type: "professional" },
      mdm_inputs: {
        em_category: "office_established",
        problems: [
          { type: "undiagnosed_new_uncertain_prognosis", label: "Fatigue" },
          { type: "stable_chronic", label: "Hypertension" },
          { type: "stable_chronic", label: "Hypothyroidism" },
        ],
        data: { unique_tests_ordered: 2 },
        risk: { prescription_drug_management: false },
      },
    };

    const res = await runFinalClaimGate(createMockTurso(), note, rawReport, {
      payer: null,
      dosList: ["2026-10-15"],
      extracted,
    });

    expect(res.diagnoses[0].icd10_cm).toBe("R53.83");
    const dxFindings = checkDxGuards([{ code: "R53.82", text: "Fatigue, unspecified (lasting 2 months)" }], {
      recordText: note,
    });
    expect(dxFindings.some((f) => f.severity === "error" && f.suggestion.includes("R53.83"))).toBe(true);

    const missed = scanMissedCharges(note, [{ code: "99214", modifiers: [] }]);
    expect(missed.map((m) => m.code)).toEqual(expect.arrayContaining(["85025/85027", "84443"]));
    expect(missed.every((m) => m.auto === false)).toBe(true);

    const rcm = runRcmRules({ report: res, extracted, recordText: note });
    expect(rcm.findings.some((f) => /uncertain prognosis/i.test(f.message))).toBe(true);
    expect(rcm.em?.recommended.code).toBe("99213");

    expect(res.validation_result.verdict).toBe("FIX_REQUIRED");
    expect(res.validation_result.scores.clean_claim).toBeLessThan(100);
  });

  it("Global invariants: payer fallback and unknown payer never become General", () => {
    const unknown = resolvePayerContext({ casePayer: "General", extracted: {} });
    expect(unknown.payer_name).toBeNull();
    expect(unknown.payer_class).toBe("UNKNOWN");

    const fromExtracted = resolvePayerContext({
      casePayer: null,
      extracted: { insurance: { payer_name: "Horizon Commercial PPO" } },
    });
    expect(fromExtracted.payer_name).toBe("Horizon Commercial PPO");
    expect(fromExtracted.payer_source).toBe("extracted");

    const ctx = resolveBillingContext({
      sourceNote: "Hospital outpatient department",
      procedures: [{ cpt: "71046", place_of_service: "19" }],
    });
    expect(ctx.pos_ambiguous).toBe(true);
    expect(ctx.issues.length).toBeGreaterThan(0);
  });
});
