import { describe, it, expect, beforeAll } from "vitest";
import { createClient } from "@libsql/client";
import {
  evaluateCoverage,
  applyCoverageRepoints,
  type CoverageArticleRow,
} from "@/lib/rcm/coverage";
import { runCoverageCheck } from "@/lib/coverage.server";

const art = (o: Partial<CoverageArticleRow>): CoverageArticleRow => ({
  article_id: 1001,
  article_version: 3,
  title: "Destruction",
  lcd_title: "Destruction of Premalignant Lesions",
  contractors: ["TEST MAC NJ"],
  cpt_groups: [1],
  cpt_group_count: 1,
  cov_group_count: 1,
  nc_group_count: 1,
  cov_hits: [],
  nc_hits: [],
  cov_total: 2,
  nc_total: 1,
  sample_cov: ["L57.0", "L56.8"],
  ...o,
});

describe("evaluateCoverage (pure)", () => {
  const lines = [{ line: 2, code: "17000", pointed: ["N40.0"] }];
  it("supported -> no finding", () => {
    const r = evaluateCoverage({
      lines: [{ line: 2, code: "17000", pointed: ["L57.0"] }],
      claimDx: ["L57.0"],
      articlesByCode: new Map([
        ["17000", [art({ cov_hits: [{ icd10: "L57.0", grp: 1, asterisk: false }] })]],
      ]),
      state: "NJ",
    });
    expect(r.findings).toHaveLength(0);
    expect(r.supported).toBe(1);
  });
  it("covered dx already on the claim -> warning + safe repoint fix", () => {
    const r = evaluateCoverage({
      lines,
      claimDx: ["N40.0", "L57.0"],
      articlesByCode: new Map([
        ["17000", [art({ cov_hits: [{ icd10: "L57.0", grp: 1, asterisk: false }] })]],
      ]),
      state: "NJ",
    });
    expect(r.findings[0]!.fix).toEqual({ kind: "repoint", line: 2, code: "17000", dx: "L57.0" });
  });
  it("no documented covered dx -> warning/query, no fix, never invents a diagnosis", () => {
    const r = evaluateCoverage({
      lines,
      claimDx: ["N40.0"],
      articlesByCode: new Map([["17000", [art({})]]]),
      state: "NJ",
    });
    expect(r.findings[0]!.fix).toBeUndefined();
    expect(r.findings[0]!.suggestion).toMatch(/Do not add a diagnosis that is not documented/);
  });
  it("non-covered list hit -> explicit warning", () => {
    const r = evaluateCoverage({
      lines: [{ line: 1, code: "17000", pointed: ["L82.0"] }],
      claimDx: ["L82.0"],
      articlesByCode: new Map([["17000", [art({ nc_hits: [{ icd10: "L82.0", grp: 1 }] })]]]),
      state: "NJ",
    });
    expect(r.findings[0]!.message).toMatch(/NOT supporting/);
  });
  it("asterisk (conditional) support is only informational", () => {
    const r = evaluateCoverage({
      lines: [{ line: 1, code: "17000", pointed: ["L56.8"] }],
      claimDx: ["L56.8"],
      articlesByCode: new Map([
        ["17000", [art({ cov_hits: [{ icd10: "L56.8", grp: 1, asterisk: true }] })]],
      ]),
      state: "NJ",
    });
    expect(r.findings[0]!.severity).toBe("info");
  });
  it("multi-group articles: pairing is assumed -> no auto-fix, flagged", () => {
    const r = evaluateCoverage({
      lines: [{ line: 1, code: "83036", pointed: ["Z79.4"] }],
      claimDx: ["Z79.4", "E11.65"],
      articlesByCode: new Map([
        [
          "83036",
          [
            art({
              cpt_group_count: 2,
              cov_group_count: 2,
              cov_hits: [{ icd10: "E11.65", grp: 1, asterisk: false }],
            }),
          ],
        ],
      ]),
      state: "NJ",
    });
    expect(r.findings[0]!.fix).toBeUndefined();
    expect(r.findings[0]!.message).toMatch(/assumed/);
  });
  it("an article with no covered list cannot produce 'not supported'", () => {
    const r = evaluateCoverage({
      lines,
      claimDx: ["N40.0"],
      articlesByCode: new Map([["17000", [art({ cov_total: 0, nc_total: 0 })]]]),
      state: "NJ",
    });
    expect(r.findings).toHaveLength(0);
  });
});

describe("applyCoverageRepoints", () => {
  it("puts the covered dx first, keeps the rest, max 4, report otherwise unchanged", () => {
    const rep = {
      diagnoses: [{ icd10_cm: "E11.65" }, { icd10_cm: "L57.0" }, { icd10_cm: "N40.0" }],
      procedures: [
        { line_number: 1, cpt: "99214", dx_pointers: [1] },
        { line_number: 2, cpt: "17000", dx_pointers: [3] },
      ],
    };
    const f = [
      {
        severity: "warning" as const,
        area: "coverage" as const,
        line: 2,
        code: "17000",
        message: "m",
        fix: { kind: "repoint" as const, line: 2, code: "17000", dx: "L57.0" },
      },
    ];
    const r = applyCoverageRepoints(rep, f);
    expect((r.report["procedures"] as Array<{ dx_pointers: number[] }>)[1]!.dx_pointers).toEqual([
      2, 3,
    ]);
    expect((r.report["procedures"] as Array<{ dx_pointers: number[] }>)[0]!.dx_pointers).toEqual([
      1,
    ]);
    expect(r.remaining).toHaveLength(0);
  });
});

// ---- database side, seeded in memory with the same tables the loader creates
const DDL = [
  "CREATE TABLE cms_state (state_id INTEGER, abbrev TEXT, name TEXT)",
  "CREATE TABLE cms_contractor (contractor_id INTEGER, contractor_version INTEGER, name TEXT, number TEXT, type_id INTEGER, subtype_id INTEGER, status TEXT)",
  "CREATE TABLE cms_contractor_state (contractor_id INTEGER, state_id INTEGER, active_date TEXT, term_date TEXT)",
  "CREATE TABLE cms_article (article_id INTEGER, article_version INTEGER, article_type INTEGER, title TEXT, eff_date TEXT, end_date TEXT, retire_date TEXT, status TEXT)",
  "CREATE TABLE cms_article_hcpc (article_id INTEGER, article_version INTEGER, code TEXT, grp INTEGER, rng TEXT)",
  "CREATE TABLE cms_article_icd_cov (article_id INTEGER, article_version INTEGER, icd10 TEXT, grp INTEGER, rng TEXT, asterisk TEXT)",
  "CREATE TABLE cms_article_icd_nc (article_id INTEGER, article_version INTEGER, icd10 TEXT, grp INTEGER, rng TEXT)",
  "CREATE TABLE cms_article_contractor (article_id INTEGER, article_version INTEGER, contractor_id INTEGER)",
  "CREATE TABLE cms_article_lcd (article_id INTEGER, article_version INTEGER, lcd_id INTEGER, lcd_version INTEGER)",
  "CREATE TABLE cms_lcd (lcd_id INTEGER, lcd_version INTEGER, title TEXT, eff_date TEXT, end_date TEXT, status TEXT)",
];
const db = createClient({ url: ":memory:" });
beforeAll(async () => {
  for (const s of DDL) await db.execute(s);
  const ins = (sql: string, rows: unknown[][]) =>
    Promise.all(rows.map((r) => db.execute({ sql, args: r as never })));
  await ins("INSERT INTO cms_state VALUES (?,?,?)", [
    [31, "NJ", "New Jersey"],
    [44, "TX", "Texas"],
  ]);
  await ins("INSERT INTO cms_contractor VALUES (?,?,?,?,?,?,?)", [
    [900, 1, "TEST MAC NJ", "900", 12, 2, "A"],
    [901, 1, "TEST MAC TX", "901", 12, 2, "A"],
  ]);
  await ins("INSERT INTO cms_contractor_state VALUES (?,?,?,?)", [
    [900, 31, "2020-01-01", null],
    [901, 44, "2020-01-01", null],
  ]);
  await ins("INSERT INTO cms_article VALUES (?,?,?,?,?,?,?,?)", [
    [1001, 3, 6, "Destruction NJ", "2026-01-01", null, null, "A"],
    [1003, 2, 6, "Destruction TX", "2026-01-01", null, null, "A"],
    [1004, 1, 6, "Future", "2027-01-01", null, null, "A"],
    [1006, 1, 6, "Ended", "2020-01-01", "2021-12-31", null, "A"],
  ]);
  await ins("INSERT INTO cms_article_hcpc VALUES (?,?,?,?,?)", [
    [1001, 3, "17000", 1, "N"],
    [1003, 2, "17000", 1, "N"],
    [1004, 1, "17000", 1, "N"],
    [1006, 1, "17000", 1, "N"],
  ]);
  await ins("INSERT INTO cms_article_icd_cov VALUES (?,?,?,?,?,?)", [
    [1001, 3, "L57.0", 1, "N", "N"],
    [1003, 2, "L57.0", 1, "N", "N"],
    [1004, 1, "L57.0", 1, "N", "N"],
    [1006, 1, "L57.0", 1, "N", "N"],
  ]);
  await ins("INSERT INTO cms_article_contractor VALUES (?,?,?)", [
    [1001, 3, 900],
    [1003, 2, 901],
    [1004, 1, 900],
    [1006, 1, 900],
  ]);
  await ins("INSERT INTO cms_lcd VALUES (?,?,?,?,?,?)", [
    [5001, 7, "Destruction LCD", "2025-01-01", null, "A"],
  ]);
  await ins("INSERT INTO cms_article_lcd VALUES (?,?,?,?)", [[1001, 3, 5001, 7]]);
});

describe("runCoverageCheck (SQL)", () => {
  const report = {
    diagnoses: [{ icd10_cm: "E11.65" }, { icd10_cm: "L57.0" }, { icd10_cm: "N40.0" }],
    procedures: [
      { line_number: 1, cpt: "99214", dx_pointers: [1] },
      { line_number: 2, cpt: "17000", dx_pointers: [3] },
    ],
  };
  it("NJ, DOS in 2026: only the NJ, approved, in-date article applies; finds the repoint", async () => {
    const r = await runCoverageCheck(db as never, { report, dos: "2026-12-02", state: "NJ" });
    expect(r.checked).toBe(true);
    expect(r.articles).toBe(1);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]!.message).toMatch(/A1001 \(Destruction LCD\)/);
    expect(r.findings[0]!.fix?.dx).toBe("L57.0");
  });
  it("correct pointer -> supported, no finding", async () => {
    const ok = { ...report, procedures: [{ line_number: 1, cpt: "17000", dx_pointers: [2] }] };
    const r = await runCoverageCheck(db as never, { report: ok, dos: "2026-12-02", state: "NJ" });
    expect(r.findings).toHaveLength(0);
    expect(r.supported).toBe(1);
  });
  it("Texas uses the Texas article; an old date of service finds nothing for the 2026 article", async () => {
    const tx = await runCoverageCheck(db as never, { report, dos: "2026-12-02", state: "TX" });
    expect(tx.findings[0]!.message).toMatch(/A1003/);
    const old = await runCoverageCheck(db as never, { report, dos: "2025-06-01", state: "NJ" });
    expect(old.articles).toBe(0);
  });
  it("unknown state / missing tables degrade gracefully", async () => {
    expect(
      (await runCoverageCheck(db as never, { report, dos: "2026-12-02", state: "ZZ" })).checked,
    ).toBe(false);
    const empty = createClient({ url: ":memory:" });
    const r = await runCoverageCheck(empty as never, { report, dos: "2026-12-02", state: "NJ" });
    expect(r.checked).toBe(false);
    expect(r.findings).toHaveLength(0);
  });
});
