#!/usr/bin/env node
// Verifies your Turso CMS database works with the coding gate.
//   TURSO_DATABASE_URL=libsql://... TURSO_AUTH_TOKEN=... npm run check:turso
// (or any libSQL URL, e.g. file:./local.db). Read-only: it only runs SELECT statements.
import { createClient } from "@libsql/client";

const url = process.env.TURSO_DATABASE_URL;
if (!url) {
  console.error("Set TURSO_DATABASE_URL (and TURSO_AUTH_TOKEN for a remote database).");
  process.exit(2);
}
const db = createClient({
  url,
  ...(process.env.TURSO_AUTH_TOKEN ? { authToken: process.env.TURSO_AUTH_TOKEN } : {}),
});

// Columns the app reads from each table (src/lib/rcm/guards/*.ts).
const REQUIRED = {
  icd10_codes: ["code", "is_billable", "long_description"],
  cpt_codes: [
    "hcpcs",
    "mod",
    "description",
    "status_code",
    "work_rvu",
    "glob_days",
    "mult_proc",
    "bilat_surg",
    "asst_surg",
    "pctc_ind",
  ],
  hcpcs_codes: ["code", "long_description", "short_description"],
  ncci_ptp_edits: ["column_1", "column_2", "modifier", "rationale"],
  ncci_mue_limits: ["code", "max_units", "mai", "rationale"],
};
const OPTIONAL = [
  "ncci_ptp_hospital_edits",
  "ncci_mue_hospital_limits",
  "ncci_mue_dme_limits",
  "cms_lcd",
  "cms_article",
  "cms_article_icd_cov",
  "cms_article_icd_nc",
  "cms_article_lcd",
  "cms_article_hcpc",
];

let failures = 0;
const ok = (m) => console.log(`  ✔ ${m}`);
const bad = (m) => {
  failures++;
  console.log(`  ✘ ${m}`);
};
const warn = (m) => console.log(`  ! ${m}`);

console.log(`Connecting to ${url.replace(/\/\/.*@/, "//")} ...`);
try {
  await db.execute("SELECT 1");
  ok("connection works");
} catch (e) {
  console.error("  ✘ cannot connect:", e.message);
  process.exit(1);
}

console.log("\nRequired tables and columns");
for (const [table, cols] of Object.entries(REQUIRED)) {
  try {
    const info = await db.execute(`PRAGMA table_info(${table})`);
    if (info.rows.length === 0) {
      bad(`${table}: table is missing (run turso/schema.sql)`);
      continue;
    }
    const have = new Set(info.rows.map((r) => String(r.name)));
    const missing = cols.filter((c) => !have.has(c));
    const n = Number((await db.execute(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n);
    if (missing.length) bad(`${table}: missing column(s) ${missing.join(", ")}`);
    else if (n === 0) bad(`${table}: exists but has 0 rows - load the CMS data`);
    else ok(`${table}: ${n.toLocaleString()} rows, all ${cols.length} required columns present`);
  } catch (e) {
    bad(`${table}: ${e.message}`);
  }
}

console.log("\nOptional coverage tables (LCD/NCD checks)");
for (const t of OPTIONAL) {
  try {
    const n = Number((await db.execute(`SELECT COUNT(*) AS n FROM ${t}`)).rows[0].n);
    n ? ok(`${t}: ${n.toLocaleString()} rows`) : warn(`${t}: empty`);
  } catch {
    warn(`${t}: not present (LCD/NCD coverage checks will be skipped)`);
  }
}

console.log("\nSpot checks (codes the gate relies on)");
const one = async (sql, args) => {
  try {
    return (await db.execute({ sql, args })).rows[0];
  } catch {
    return undefined;
  }
};
for (const code of ["E11.649", "I50.23", "I48.21", "R79.1", "Z79.01"]) {
  const r = await one("SELECT is_billable FROM icd10_codes WHERE code = ? LIMIT 1", [code]);
  r
    ? Number(r.is_billable) === 1
      ? ok(`ICD-10 ${code} present and billable`)
      : bad(`ICD-10 ${code} present but not billable`)
    : bad(`ICD-10 ${code} not found`);
}
for (const code of ["99215", "93000", "93005", "93010"]) {
  const r = await one(
    "SELECT glob_days, pctc_ind, status_code FROM cpt_codes WHERE hcpcs = ? AND (mod IS NULL OR mod = '') LIMIT 1",
    [code],
  );
  r
    ? ok(`CPT ${code}: global=${r.glob_days} PC/TC=${r.pctc_ind} status=${r.status_code}`)
    : bad(`CPT ${code} not found in cpt_codes`);
}
const ecg = await one(
  "SELECT pctc_ind FROM cpt_codes WHERE hcpcs = '93000' AND (mod IS NULL OR mod = '') LIMIT 1",
  [],
);
if (ecg && !["1", "2", "3", "4"].includes(String(ecg.pctc_ind)))
  warn(
    "93000 has no PC/TC indicator 1-4: the app will fall back to its built-in diagnostic-test code ranges",
  );
const mue = await one("SELECT max_units FROM ncci_mue_limits WHERE code = '99215' LIMIT 1", []);
mue ? ok(`MUE 99215 = ${mue.max_units}`) : warn("MUE for 99215 not found");

console.log(failures ? `\n${failures} problem(s) found.` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
