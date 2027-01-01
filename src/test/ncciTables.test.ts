import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { beforeAll, describe, expect, it } from "vitest";
import { ncciMueTableForLine, ncciPtpTableForPos } from "@/lib/rcm/ncci-tables";
import { applyUniversalCmsRules } from "@/lib/rcm/guards/universal-cms-rules.guard";
import { trimMedicalText } from "@/lib/ocr/medicalFilter";

const db = createClient({ url: ":memory:" });

beforeAll(async () => {
  const ddl = readFileSync(join(process.cwd(), "turso/schema.sql"), "utf8").replace(/--.*$/gm, "");
  for (const stmt of ddl
    .split(";")
    .map((x) => x.trim())
    .filter(Boolean)) {
    await db.execute(stmt);
  }
  await db.execute({
    sql: "INSERT INTO cpt_codes (hcpcs, mod, description, status_code, work_rvu, glob_days, mult_proc, bilat_surg, asst_surg, pctc_ind) VALUES (?, '', ?, 'A', 1, '000', '0', '0', '0', '0')",
    args: ["12001", "Simple repair of superficial wounds"],
  });
  await db.execute({
    sql: "INSERT INTO cpt_codes (hcpcs, mod, description, status_code, work_rvu, glob_days, mult_proc, bilat_surg, asst_surg, pctc_ind) VALUES (?, '', ?, 'A', 1, 'XXX', '0', '0', '0', '0')",
    args: ["99283", "Emergency department visit, moderate"],
  });
  // Practitioner MUE = 2, Hospital MUE = 4
  await db.execute({
    sql: "INSERT INTO ncci_mue_limits (code, max_units, mai, rationale) VALUES ('12001', 2, '3', 'Practitioner limit')",
  });
  await db.execute({
    sql: "INSERT INTO ncci_mue_hospital_limits (code, max_units, mai, rationale) VALUES ('12001', 4, '3', 'Hospital limit')",
  });
  // DME MUE = 1
  await db.execute({
    sql: "INSERT INTO ncci_mue_dme_limits (code, max_units, mai, rationale) VALUES ('E0601', 1, '2', 'DME CPAP limit')",
  });
  // Hospital-only PTP edit (99283 + 12001 indicator 1)
  await db.execute({
    sql: "INSERT INTO ncci_ptp_hospital_edits (column_1, column_2, modifier, rationale) VALUES ('12001', '99283', '1', 'Hospital NCCI edit')",
  });
});

describe("setting-aware NCCI table routing", () => {
  it("routes Hospital POS to hospital tables and DME/home to DME MUE", () => {
    expect(ncciPtpTableForPos("11")).toBe("ncci_ptp_edits");
    expect(ncciPtpTableForPos("22")).toBe("ncci_ptp_hospital_edits");
    expect(ncciPtpTableForPos("23")).toBe("ncci_ptp_hospital_edits");
    expect(ncciMueTableForLine("12001", "11")).toBe("ncci_mue_limits");
    expect(ncciMueTableForLine("12001", "22")).toBe("ncci_mue_hospital_limits");
    expect(ncciMueTableForLine("E0601", "11")).toBe("ncci_mue_dme_limits");
    expect(ncciMueTableForLine("A4253", "12")).toBe("ncci_mue_dme_limits");
  });

  it("applies Hospital MUE & Hospital PTP edits in POS 23 while using Practitioner MUE in POS 11", async () => {
    const officeProcs = [
      {
        cpt: "12001",
        line_number: 1,
        place_of_service: "11",
        units: { value: 3 },
        modifiers: [],
      },
    ];
    const officeIssues: string[] = [];
    await applyUniversalCmsRules(
      db,
      "Superficial laceration repair 2 cm.",
      officeProcs,
      [],
      officeIssues,
      "2027-01-15",
      [],
    );
    expect(officeIssues.some((i) => i.includes("MUE Violation on 12001"))).toBe(true);

    const hospProcs = [
      {
        cpt: "99283",
        line_number: 1,
        place_of_service: "23",
        units: { value: 1 },
        modifiers: [],
      },
      {
        cpt: "12001",
        line_number: 2,
        place_of_service: "23",
        units: { value: 3 },
        modifiers: [],
      },
    ];
    const hospIssues: string[] = [];
    await applyUniversalCmsRules(
      db,
      "ED visit with superficial laceration repair.",
      hospProcs,
      [],
      hospIssues,
      "2027-01-15",
      [],
    );
    expect(hospIssues.some((i) => i.includes("MUE Violation on 12001"))).toBe(false);
    expect(hospIssues.some((i) => i.includes("NCCI PTP Conflict (Indicator 1): 99283"))).toBe(true);
  });

  it("retains Vitals/Physical Exam and PMH in medicalFilter while dropping ROS", () => {
    const res = trimMedicalText([
      "Chief Complaint: Right knee laceration after fall.\n\n" +
        "HPI: Patient presents to the clinic today after falling on concrete and sustaining a laceration to the right knee. " +
        "Bleeding was controlled with direct pressure at home. Denies loss of consciousness, head injury, or numbness.\n\n" +
        "Review of Systems:\nNegative for fever, chills, or chest pain.\n\n" +
        "Past Medical History:\nType 2 diabetes mellitus, hypertension\n\n" +
        "Vitals:\nBP 132/82, HR 78, BMI 36.4\n\n" +
        "Physical Exam:\n3 cm laceration on right knee, clean edges, repaired with 4-0 nylon sutures.\n\n" +
        "Assessment:\nOpen wound of right knee (S81.011A). Plan: Sutures removed in 10 days.",
    ]);
    expect(res.fellBack).toBe(false);
    expect(res.text).toContain("BMI 36.4");
    expect(res.text).toContain("3 cm laceration");
    expect(res.text).toContain("Type 2 diabetes");
    expect(res.text).not.toMatch(/Negative for fever/);
  });
});
