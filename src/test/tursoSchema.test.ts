// Runs the real claim gate against a real libSQL database created from turso/schema.sql, so the app's SQL
// (column names, `mod` handling, PC/TC lookups) is proven compatible with the documented schema.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { beforeAll, describe, expect, it } from "vitest";
import { runFinalClaimGate } from "@/lib/rcm/guards/claim-gate.validator";

const NOTE = readFileSync(join(process.cwd(), "src/test/fixtures/cc-002a-encounter.txt"), "utf8");
const db = createClient({ url: ":memory:" });

beforeAll(async () => {
  const ddl = readFileSync(join(process.cwd(), "turso/schema.sql"), "utf8").replace(/--.*$/gm, "");
  for (const stmt of ddl
    .split(";")
    .map((x) => x.trim())
    .filter(Boolean))
    await db.execute(stmt);
  const icd: Array<[string, string]> = [
    ["I50.23", "Acute on chronic systolic (congestive) heart failure"],
    ["I48.21", "Permanent atrial fibrillation"],
    ["N18.4", "Chronic kidney disease, stage 4 (severe)"],
    ["E11.649", "Type 2 diabetes mellitus with hypoglycemia without coma"],
    ["E11.69", "Type 2 diabetes mellitus with other specified complication"],
    ["J44.9", "Chronic obstructive pulmonary disease, unspecified"],
    ["R79.1", "Abnormal coagulation profile"],
    ["D68.32", "Hemorrhagic disorder due to extrinsic circulating anticoagulants"],
  ];
  for (const [c, d] of icd)
    await db.execute({
      sql: "INSERT INTO icd10_codes (code, is_billable, long_description) VALUES (?, 1, ?)",
      args: [c, d],
    });
  const cpt: Array<[string, string, string]> = [
    ["99215", "Office o/p est hi 40-54 min", "0"],
    ["93000", "Electrocardiogram complete", "4"],
    ["93005", "Electrocardiogram tracing", "3"],
    ["93010", "Electrocardiogram report", "2"],
  ];
  for (const [c, d, p] of cpt)
    await db.execute({
      sql: "INSERT INTO cpt_codes (hcpcs, mod, description, status_code, work_rvu, glob_days, mult_proc, bilat_surg, asst_surg, pctc_ind) VALUES (?, '', ?, 'A', 1, 'XXX', '0', '0', '0', ?)",
      args: [c, d, p],
    });
});

describe("claim gate against a real libSQL database built from turso/schema.sql", () => {
  it("verifies codes, applies the general corrections and raises no database errors", async () => {
    const report = {
      diagnoses: [
        {
          icd10_cm: "I50.23",
          evidence_quote: "Acute on chronic systolic heart failure exacerbation",
          reasoning: "HF",
        },
        {
          icd10_cm: "I48.21",
          evidence_quot: "Permanent atrial fibrillation with rapid ventricular response",
          reasoning: "AF",
        },
        {
          icd10_cm: "N18.4",
          evidence_quote: "CKD stage 4, acute-on-chronic worsening",
          reasoning: "CKD",
        },
        {
          icd10_cm: "E11.69",
          evidence_quote: "Type 2 diabetes with recent hypoglycemic episodes",
          reasoning: "DM hypoglycemia",
        },
        { icd10_cm: "J44.9", evidence_quote: "COPD, stable.", reasoning: "COPD" },
        {
          icd10_cm: "D68.32",
          evidence_quote: "supratherapeutic INR (4.5)",
          reasoning: "INR on warfarin",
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
          evidence_quote: "Medical decision making: high complexity",
        },
        {
          cpt: "93010",
          line_number: 2,
          modifiers: [],
          dx_pointers: [2],
          place_of_service: "11",
          units: { value: 1 },
          evidence_quote: "12-lead ECG performed in office",
        },
      ],
      primary_diagnosis_index: 0,
    };
    const out = await runFinalClaimGate(db, NOTE, report);
    expect(out.procedures.map((p: { cpt: string }) => p.cpt)).toEqual(["99215", "93000"]);
    expect(out.diagnoses.map((d: { icd10_cm: string }) => d.icd10_cm)).toEqual(
      expect.arrayContaining(["E11.649", "R79.1"]),
    );
    const issues = out.final_recommendation.missing_items.join(" | ");
    expect(issues).not.toMatch(
      /Invalid ICD-10|Unverified CPT|Unverified HCPCS|could not complete/i,
    );
    expect(JSON.stringify(out.procedures[0].modifiers ?? [])).not.toContain("25");
  });
});
