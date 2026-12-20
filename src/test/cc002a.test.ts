// Regression for record CC-002A (established patient, high MDM, in-office ECG, anticoagulant + insulin changes).
// The raw report below is what the model returned; the claim gate must correct it using GENERAL rules only.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runFinalClaimGate } from "@/lib/rcm/guards/claim-gate.validator";
import { isDiagnosticTestCode, resolveEcgComponent } from "@/lib/rcm/component-billing";
import {
  bleedingDocumented,
  correctAnticoagulantCoagulopathy,
  correctDiabetesHypoglycemia,
  repairEvidenceKey,
} from "@/lib/rcm/dx-corrections";
import { enforceUniversalModifiers } from "@/lib/rcm/rule-engine";
import { checkDxGuards } from "@/lib/rcm/dx-guards";

const NOTE = readFileSync(join(process.cwd(), "src/test/fixtures/cc-002a-encounter.txt"), "utf8");

// Minimal CMS stub: every ICD-10 code exists and is billable; CPT rows carry the real PFS indicators.
const CPT: Record<string, { glob: string; pctc: string; desc: string }> = {
  "99215": { glob: "XXX", pctc: "0", desc: "Office/outpatient visit est" },
  "93000": { glob: "XXX", pctc: "4", desc: "Electrocardiogram complete" },
  "93005": { glob: "XXX", pctc: "3", desc: "Electrocardiogram tracing" },
  "93010": { glob: "XXX", pctc: "2", desc: "Electrocardiogram report" },
};
const stub = {
  execute: async ({ sql, args }: { sql: string; args?: unknown[] }) => {
    const a = String(args?.[0] ?? "");
    if (/FROM icd10_codes WHERE code = \?/.test(sql))
      return { rows: [{ code: a, is_billable: 1, long_description: `Description of ${a}` }] };
    if (/FROM cpt_codes/.test(sql) && CPT[a])
      return {
        rows: [
          {
            hcpcs: a,
            description: CPT[a]!.desc,
            work_rvu: 1,
            glob_days: CPT[a]!.glob,
            mult_proc: "0",
            bilat_surg: "0",
            pctc_ind: CPT[a]!.pctc,
            asst_surg: "0",
            status_code: "A",
          },
        ],
      };
    return { rows: [] };
  },
};

const rawReport = () => ({
  diagnoses: [
    {
      icd10_cm: "I50.23",
      evidence_quote: "Acute on chronic systolic heart failure exacerbation",
      reasoning: "HF",
    },
    {
      icd10_cm: "I48.21",
      // the model truncated the key name
      evidence_quot:
        "Permanent atrial fibrillation with rapid ventricular response, supratherapeutic INR (4.5).",
      reasoning: "AF",
    },
    {
      icd10_cm: "N18.4",
      evidence_quote: "CKD stage 4, acute-on-chronic worsening (Cr 2.8 from 2.2).",
      reasoning: "CKD",
    },
    {
      icd10_cm: "E11.69",
      evidence_quote: "Type 2 diabetes with recent hypoglycemic episodes",
      reasoning: "Type 2 diabetes with recent hypoglycemic episodes",
    },
    { icd10_cm: "J44.9", evidence_quote: "COPD, stable.", reasoning: "COPD" },
    {
      icd10_cm: "D68.32",
      evidence_quote:
        "Permanent atrial fibrillation with rapid ventricular response, supratherapeutic INR (4.5).",
      reasoning: "Supratherapeutic INR due to warfarin therapy",
    },
  ],
  procedures: [
    {
      cpt: "99215",
      line_number: 1,
      modifiers: [],
      dx_pointers: [1, 2, 3, 6],
      place_of_service: "11",
      units: { value: 1 },
      evidence_quote:
        "Medical decision making: high complexity (acute on chronic systolic heart failure exacerbation,",
    },
    {
      cpt: "93010",
      line_number: 2,
      modifiers: [],
      dx_pointers: [2],
      place_of_service: "11",
      units: { value: 1 },
      evidence_quote:
        "12-lead ECG performed in office, reviewed and independently interpreted by the provider",
    },
  ],
  primary_diagnosis_index: 0,
});

describe("CC-002A through the claim gate (general rules, no case-specific code)", () => {
  it("bills the in-office ECG as global 93000 and never adds modifier 25 for a diagnostic test", async () => {
    const out = await runFinalClaimGate(stub, NOTE, rawReport());
    const codes = out.procedures.map((p: { cpt: string }) => p.cpt);
    expect(codes).toEqual(["99215", "93000"]);
    const em = out.procedures[0];
    expect(
      (em.modifiers ?? []).map((m: { code?: string } | string) =>
        typeof m === "string" ? m : m.code,
      ),
    ).not.toContain("25");
  });

  it("codes diabetes with hypoglycemia as E11.649 and supratherapeutic INR without bleeding as R79.1", async () => {
    const out = await runFinalClaimGate(stub, NOTE, rawReport());
    const dx = out.diagnoses.map((d: { icd10_cm: string }) => d.icd10_cm);
    expect(dx).toContain("E11.649");
    expect(dx).not.toContain("E11.69");
    expect(dx).toContain("R79.1");
    expect(dx).not.toContain("D68.32");
    // the correct, more specific codes the model chose are left alone
    expect(dx).toEqual(expect.arrayContaining(["I50.23", "I48.21", "N18.4", "J44.9"]));
  });

  it("recovers the quote the model emitted under a mangled key instead of blocking I48.21", async () => {
    const out = await runFinalClaimGate(stub, NOTE, rawReport());
    const af = out.diagnoses.find((d: { icd10_cm: string }) => d.icd10_cm === "I48.21");
    expect(af.evidence_verified).toBe(true);
    expect(out.final_recommendation.missing_items.join(" ")).not.toMatch(/I48\.21/);
  });

  it("keeps the 4-pointer limit and points the E/M at the highest-ranked diagnoses", async () => {
    const out = await runFinalClaimGate(stub, NOTE, rawReport());
    const em = out.procedures[0];
    expect(em.dx_pointers.length).toBeLessThanOrEqual(4);
    expect(em.dx_pointers).toEqual([1, 2, 3, 4]); // HF, AF, CKD, diabetes (insulin changed)
    expect(JSON.stringify(out)).not.toMatch(/P4: Diagnosis/);
  });
});

describe("general rules, tested on their own", () => {
  it("diagnostic tests never need modifier 25 (PC/TC indicator or code range)", () => {
    for (const c of ["93000", "93005", "93010", "93306", "94010", "95813", "92557", "93880"])
      expect(isDiagnosticTestCode(c)).toBe(true);
    for (const c of ["11042", "96372", "20610", "99215", "93451"])
      expect(isDiagnosticTestCode(c)).toBe(false);

    const corrections: never[] = [];
    const proc = (cpt: string) => ({ cpt, line_number: 1, modifiers: [] as unknown[] });
    const em = proc("99214");
    enforceUniversalModifiers(
      "Established patient visit. EKG performed in office.",
      [em, { ...proc("93000"), line_number: 2 }],
      { "93000": { glob_days: "XXX", pctc_ind: "4" } },
      corrections,
      [],
    );
    expect(em.modifiers).toEqual([]);
  });

  it("still appends 25 for a real minor procedure on the same day", () => {
    const em = { cpt: "99214", line_number: 1, modifiers: [] as unknown[] };
    const proc = { cpt: "11102", line_number: 2, modifiers: [] as unknown[] };
    enforceUniversalModifiers(
      "Established patient visit for rash. Separate evaluation. Skin biopsy performed today.",
      [em, proc],
      { "11102": { glob_days: "000", pctc_ind: "0" } },
      [],
      [],
    );
    expect(JSON.stringify(em.modifiers)).toContain("25");
  });

  it("ECG component resolves from setting and documentation", () => {
    const here =
      "12-lead ECG performed in office, reviewed and independently interpreted by the provider: sinus rhythm.";
    expect(resolveEcgComponent({ code: "93010", pos: "11", note: here })?.to).toBe("93000");
    expect(resolveEcgComponent({ code: "93000", pos: "11", note: here })).toBeNull();
    // facility: professional only stays professional
    expect(resolveEcgComponent({ code: "93010", pos: "21", note: here })).toBeNull();
    // outside ECG merely reviewed -> not the practice's tracing
    expect(
      resolveEcgComponent({
        code: "93010",
        pos: "11",
        note: "Reviewed outside ECG from the hospital; interpreted by me.",
      }),
    ).toBeNull();
    // tracing in office but no interpretation documented -> technical component only
    expect(
      resolveEcgComponent({
        code: "93010",
        pos: "11",
        note: "EKG performed in office today; result pending.",
      })?.to,
    ).toBe("93005");
  });

  it("diabetes hypoglycemia: E1x.649 / E1x.641 for any diabetes type, only with hypoglycemia in the evidence", () => {
    const fix = (code: string, q: string, rec = "") =>
      correctDiabetesHypoglycemia([{ icd10_cm: code, evidence_quote: q }], rec)[0]?.to;
    expect(fix("E11.69", "Type 2 diabetes with hypoglycemic episodes")).toBe("E11.649");
    expect(fix("E10.9", "Type 1 diabetes, hypoglycemia this week")).toBe("E10.649");
    expect(fix("E11.8", "T2DM with hypoglycemia with coma")).toBe("E11.641");
    expect(fix("E11.9", "Type 2 diabetes mellitus, stable")).toBeUndefined();
    expect(fix("E11.649", "Type 2 diabetes with hypoglycemia")).toBeUndefined();
    expect(fix("E11.22", "Diabetic CKD; no hypoglycemia")).toBeUndefined();
  });

  it("anticoagulant coagulopathy needs documented bleeding", () => {
    const dx = [{ icd10_cm: "D68.32", evidence_quote: "supratherapeutic INR 4.5 on warfarin" }];
    expect(
      correctAnticoagulantCoagulopathy(dx, "INR 4.5 on warfarin. No bleeding. Hold warfarin.")[0]
        ?.to,
    ).toBe("R79.1");
    expect(
      correctAnticoagulantCoagulopathy(dx, "INR 4.5 on warfarin with epistaxis and gum bleeding."),
    ).toEqual([]);
    expect(bleedingDocumented("denies any bleeding or bruising")).toBe(false);
    expect(bleedingDocumented("melena since yesterday")).toBe(true);
  });

  it("repairs mangled evidence keys", () => {
    const row: Record<string, unknown> = { icd10_cm: "I48.21", evidence_quot: "quote text" };
    expect(repairEvidenceKey(row)).toBe(true);
    expect(row["evidence_quote"]).toBe("quote text");
    expect(repairEvidenceKey({ evidence_quote: "ok" })).toBe(false);
  });

  it("does not warn that hypoglycemia is 'past only' when the note shows the insulin dose was reduced for it", () => {
    const findings = checkDxGuards(
      [{ code: "E11.649", text: "Type 2 diabetes with recent hypoglycemic episodes" }],
      { recordText: NOTE },
    );
    expect(findings.filter((f) => /past episode/i.test(f.message))).toEqual([]);
    const without = checkDxGuards([
      { code: "E11.649", text: "Type 2 diabetes with recent hypoglycemic episodes" },
    ]);
    expect(without.some((f) => /past episode/i.test(f.message))).toBe(true);
  });
});
