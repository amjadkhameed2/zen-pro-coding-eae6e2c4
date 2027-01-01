-- ZenPro Coding — Turso (libSQL) CMS reference tables used by the coding gate.
-- Reference only: every statement is IF NOT EXISTS, so running it never alters or drops existing data.
-- Run:  turso db shell <your-db> < turso/schema.sql
-- Columns below are exactly the ones the app reads (see src/lib/rcm/guards/*.ts). Load the CMS files into them:
--   icd10_codes  <- CMS ICD-10-CM code descriptions (is_billable = 1 for valid leaf codes)
--   cpt_codes    <- CMS Physician Fee Schedule RVU file (RVU26*.csv)
--   hcpcs_codes  <- CMS HCPCS Level II alpha-numeric file
--   ncci_ptp_edits / ncci_mue_limits <- CMS NCCI practitioner PTP edits and MUE tables
-- LCD/NCD coverage tables (cms_lcd, cms_article_*, ...) come from the CMS Medicare Coverage Database load and are optional.

CREATE TABLE IF NOT EXISTS icd10_codes (
  code              TEXT PRIMARY KEY,           -- e.g. E11.649 (no dot is also accepted by the app's LIKE lookups)
  is_billable       INTEGER NOT NULL DEFAULT 1, -- 1 = valid leaf code, 0 = category header
  long_description  TEXT NOT NULL,
  short_description TEXT
);

CREATE TABLE IF NOT EXISTS cpt_codes (
  hcpcs       TEXT NOT NULL,   -- CPT/HCPCS code, e.g. 99215, 93000
  mod         TEXT,            -- NULL/'' = global row; '26' = professional, 'TC' = technical
  description TEXT,
  status_code TEXT,            -- PFS status (A = active)
  work_rvu    REAL,
  glob_days   TEXT,            -- 000, 010, 090, XXX, YYY, ZZZ
  mult_proc   TEXT,            -- multiple-procedure indicator
  bilat_surg  TEXT,
  asst_surg   TEXT,
  pctc_ind    TEXT,            -- PC/TC indicator: 1 diagnostic test, 2 professional, 3 technical, 4 global-only
  PRIMARY KEY (hcpcs, mod)
);

CREATE TABLE IF NOT EXISTS hcpcs_codes (
  code              TEXT PRIMARY KEY,
  long_description  TEXT,
  short_description TEXT,
  coverage_code     TEXT,
  effective_date    TEXT,
  termination_date  TEXT
);

CREATE TABLE IF NOT EXISTS ncci_ptp_edits (
  column_1  TEXT NOT NULL,   -- comprehensive code
  column_2  TEXT NOT NULL,   -- component code (bundled into column_1)
  modifier  TEXT,            -- 0 = never, 1 = modifier allowed, 9 = not applicable
  rationale TEXT,
  PRIMARY KEY (column_1, column_2)
);

CREATE TABLE IF NOT EXISTS ncci_mue_limits (
  code      TEXT PRIMARY KEY,
  max_units INTEGER NOT NULL,
  mai       TEXT,            -- MUE adjudication indicator
  rationale TEXT
);

CREATE TABLE IF NOT EXISTS ncci_ptp_hospital_edits (
  column_1  TEXT NOT NULL,
  column_2  TEXT NOT NULL,
  modifier  TEXT,
  rationale TEXT,
  PRIMARY KEY (column_1, column_2)
);

CREATE TABLE IF NOT EXISTS ncci_mue_hospital_limits (
  code      TEXT PRIMARY KEY,
  max_units INTEGER NOT NULL,
  mai       TEXT,
  rationale TEXT
);

CREATE TABLE IF NOT EXISTS ncci_mue_dme_limits (
  code      TEXT PRIMARY KEY,
  max_units INTEGER NOT NULL,
  mai       TEXT,
  rationale TEXT
);

CREATE INDEX IF NOT EXISTS idx_icd10_desc ON icd10_codes (long_description);
CREATE INDEX IF NOT EXISTS idx_cpt_hcpcs ON cpt_codes (hcpcs);
CREATE INDEX IF NOT EXISTS idx_ptp_col2 ON ncci_ptp_edits (column_2);
CREATE INDEX IF NOT EXISTS idx_ptp_hosp_col2 ON ncci_ptp_hospital_edits (column_2);
