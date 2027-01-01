// Server-only: zero-AI-cost compliance verification of a coding report.
//  - Turso (CMS tables): code validity, global days, modifier eligibility,
//    NCCI PTP bundling, MUE unit limits, HCPCS active/coverage.
//  - NLM (free): ICD-10-CM validation + official descriptions, HCPCS II,
//    RxNorm drug validation.
// Every step is best-effort: missing Turso credentials or an NLM outage never
// breaks the pipeline; the result just records what could not be checked.
import { getTurso } from "./turso.server";
import { verifyIcd10, verifyHcpcs, lookupRxNorm } from "./nlm.server";
import { ncciMueTableForLine, ncciPtpTableForPos, normalizePos } from "./rcm/ncci-tables";

type Row = Record<string, unknown>;
type CmsRow = Record<string, string | number | null>;
const str = (v: unknown) => (v == null ? "" : String(v).trim());

export type ComplianceFinding = {
  severity: "error" | "warning" | "info";
  area:
    | "cpt"
    | "modifier"
    | "ncci"
    | "mue"
    | "hcpcs"
    | "icd10"
    | "rxnorm"
    | "excludes1"
    | "addon"
    | "em_level"
    | "context"
    | "dx_guard"
    | "pointer"
    | "g2211"
    | "clia"
    | "ecg"
    | "global"
    | "missed_charge"
    | "coverage"
    | "evidence"
    | "stale_text";
  line?: number | null;
  code?: string;
  message: string;
  suggestion?: string;
  /** coverage findings may carry a safe auto-fix (point the line to a covered diagnosis already on the claim) */
  fix?: { kind: "repoint"; line: number | null; code: string; dx: string };
};

export type ComplianceResult = {
  turso_available: boolean;
  turso_error?: string;
  nlm_available: boolean;
  findings: ComplianceFinding[];
  icd10: Array<{ code: string; valid: boolean | null; official_description: string | null }>;
  lines: Array<{
    line: number | null;
    code: string;
    units: number;
    modifiers: string[];
    cms?: CmsRow | null;
  }>;
  drugs: Array<{ name: string; matched: boolean | null; rxcui?: string; rxnorm_name?: string }>;
  summary: { errors: number; warnings: number };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rcm?: { em: any; em_audit: any; rules_version: string };
  coverage?: {
    checked: boolean;
    reason?: string;
    state?: string;
    contractors?: string[];
    articles?: number;
    evaluated?: number;
    supported?: number;
  };
  checked_at: string;
};

type Report = {
  diagnoses?: Array<{ icd10_cm?: string | null; icd10_description?: string | null }>;
  procedures?: Array<{
    line_number?: number | null;
    cpt?: string | null;
    hcpcs?: string | null;
    place_of_service?: string | null;
    modifiers?: Array<{ code?: string } | string>;
    units?: { value?: number } | number;
  }>;
};

const PRICING_MODS = new Set(["26", "TC", "50", "51", "80", "82", "AS"]);
const X_MODS = new Set(["59", "XE", "XS", "XP", "XU"]);
// NCCI-associated modifiers that legitimately satisfy a modifier-indicator-1 edit (E/M + procedure uses 25/24/57 etc.).
const NCCI_ASSOC_MODS = new Set([
  "24",
  "25",
  "27",
  "57",
  "58",
  "78",
  "79",
  "91",
  "59",
  "XE",
  "XS",
  "XP",
  "XU",
  "LT",
  "RT",
  "LC",
  "LD",
  "LM",
  "RC",
  "RI",
  "FA",
  "TA",
  "E1",
  "E2",
  "E3",
  "E4",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "T1",
  "T2",
  "T3",
  "T4",
  "T5",
  "T6",
  "T7",
  "T8",
  "T9",
]);

async function resolveCoverageState(extracted: unknown): Promise<string | null> {
  const enc = (extracted as { encounter?: { facility_state?: string | null } } | null)?.encounter;
  const fromNote = (enc?.facility_state ?? "").toString().trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(fromNote)) return fromNote;
  try {
    const { getConfig } = await import("./config.server");
    const d = ((await getConfig("coverage_default_state")) ?? "").trim().toUpperCase();
    return /^[A-Z]{2}$/.test(d) ? d : null;
  } catch {
    return null;
  }
}

function placeholders(n: number) {
  return Array(n).fill("?").join(",");
}

export async function runComplianceChecks(opts: {
  report: Report;
  dateOfService?: string | null;
  extracted?: unknown;
  payer?: string | null;
  /** provider/service-location state (2 letters) used to pick the MAC for the LCD/Article coverage check */
  state?: string | null;
}): Promise<ComplianceResult> {
  const findings: ComplianceFinding[] = [];
  const dos =
    opts.dateOfService && /^\d{4}-\d{2}-\d{2}$/.test(opts.dateOfService)
      ? opts.dateOfService
      : null;

  const encPos = normalizePos(
    (opts.extracted as { encounter?: { place_of_service?: string | null } } | null)?.encounter
      ?.place_of_service,
  );
  const lines = (opts.report.procedures ?? [])
    .map((p) => ({
      line: p.line_number ?? null,
      code: str(p.cpt || p.hcpcs).toUpperCase(),
      pos: normalizePos(p.place_of_service) || encPos,
      units: Number(typeof p.units === "number" ? p.units : (p.units?.value ?? 1)) || 1,
      modifiers: (p.modifiers ?? [])
        .map((m) => str(typeof m === "string" ? m : m.code).toUpperCase())
        .filter(Boolean),
    }))
    .filter((l) => l.code);
  const claimPos = lines.find((l) => l.pos)?.pos || encPos;

  const result: ComplianceResult = {
    turso_available: false,
    nlm_available: true,
    findings,
    icd10: [],
    lines: lines.map((l) => ({ ...l, cms: null })),
    drugs: [],
    summary: { errors: 0, warnings: 0 },
    checked_at: new Date().toISOString(),
  };

  // ---------------- Turso / CMS tables ----------------
  const turso = await getTurso().catch(() => null);
  if (turso && lines.length > 0) {
    try {
      const codes = [...new Set(lines.map((l) => l.code))];

      // 1. Physician fee schedule: validity, global days, modifier eligibility
      const cpt = await turso.execute({
        sql: `SELECT * FROM cpt_codes WHERE hcpcs IN (${placeholders(codes.length)}) AND (mod = '' OR mod IS NULL)`,
        args: codes,
      });
      const cptByCode = new Map<string, Row>(
        cpt.rows.map((r) => [str(r["hcpcs"]).toUpperCase(), r as unknown as Row]),
      );
      for (const l of lines) {
        const row = cptByCode.get(l.code);
        const target = result.lines.find((x) => x.line === l.line && x.code === l.code);
        if (target) target.cms = (row as unknown as CmsRow) ?? null;
        if (!row) {
          // Letter-prefixed codes are validated against hcpcs_codes below.
          if (/^\d{4}[0-9FTU]$/.test(l.code)) {
            findings.push({
              severity: "warning",
              area: "cpt",
              line: l.line,
              code: l.code,
              message: `${l.code} not found in the CMS fee schedule table.`,
              suggestion: "Verify the code is valid for this date of service.",
            });
          }
          continue;
        }
        const status = str(row["status_code"]).toUpperCase();
        // PFS status indicators: I = not valid for Medicare (another code is used), N = non-covered,
        // X = excluded from the PFS because another fee schedule pays it (clinical lab CLFS, DME, drugs...). X is NOT an error.
        if (status === "I") {
          findings.push({
            severity: "warning",
            area: "cpt",
            line: l.line,
            code: l.code,
            message: `${l.code} has Medicare status I (not valid for Medicare purposes; Medicare uses another code).`,
            suggestion:
              "Check the Medicare-specific replacement code (often a G-code) if the payer is Medicare.",
          });
        } else if (status === "N") {
          findings.push({
            severity: "warning",
            area: "cpt",
            line: l.line,
            code: l.code,
            message: `${l.code} has Medicare status N (non-covered service).`,
            suggestion:
              "For Medicare, check ABN / GY-GA modifier requirements. Other payers may cover it.",
          });
        } else if (status === "X") {
          const n = Number(l.code);
          const lab = /^\d{5}$/.test(l.code) && n >= 80000 && n <= 89999;
          findings.push({
            severity: "info",
            area: "cpt",
            line: l.line,
            code: l.code,
            message: `${l.code} is not paid under the Physician Fee Schedule (status X); it is paid under ${lab ? "the Clinical Laboratory Fee Schedule (CLFS)" : "another fee schedule"}.${lab ? " It is billable; the PFS RVU/dollar estimate does not apply." : ""}`,
            suggestion: lab
              ? "CLIA-waived tests need modifier QW."
              : "No action unless the payer says otherwise.",
          });
        }
        const glob = str(row["glob_days"]);
        if (["010", "090"].includes(glob)) {
          findings.push({
            severity: "info",
            area: "cpt",
            line: l.line,
            code: l.code,
            message: `${l.code} has a ${glob}-day global surgery period — related E/M visits inside the window are bundled (use 24/25/57 when separately reportable).`,
          });
        }
        // Modifier eligibility
        for (const m of l.modifiers) {
          if (!PRICING_MODS.has(m)) continue;
          const pctc = str(row["pctc_ind"]),
            bilat = str(row["bilat_surg"]),
            mult = str(row["mult_proc"]),
            asst = str(row["asst_surg"]);
          if ((m === "26" || m === "TC") && pctc !== "1") {
            findings.push({
              severity: "error",
              area: "modifier",
              line: l.line,
              code: l.code,
              message: `Modifier ${m} not eligible: PC/TC indicator is ${pctc || "n/a"} (must be 1).`,
              suggestion: `Remove modifier ${m}.`,
            });
          }
          if (m === "50" && bilat !== "1") {
            findings.push({
              severity: "error",
              area: "modifier",
              line: l.line,
              code: l.code,
              message: `Modifier 50 not eligible: bilateral indicator is ${bilat || "n/a"} (must be 1).`,
              suggestion:
                bilat === "3" ? "Report with RT/LT on separate lines." : "Remove modifier 50.",
            });
          }
          if (m === "51" && !["2", "3"].includes(mult)) {
            findings.push({
              severity: "warning",
              area: "modifier",
              line: l.line,
              code: l.code,
              message: `Modifier 51 unlikely valid: multiple-procedure indicator is ${mult || "n/a"} (expected 2 or 3).`,
            });
          }
          if ((m === "80" || m === "82" || m === "AS") && ["1", "9"].includes(asst)) {
            findings.push({
              severity: "error",
              area: "modifier",
              line: l.line,
              code: l.code,
              message: `Assistant-at-surgery modifier ${m} not payable: indicator ${asst}.`,
              suggestion: "Remove the assistant modifier.",
            });
          }
        }
      }

      // 1b. E/M billed with a procedure that has a 000/010/090-day global period (needs modifier 25/57)
      {
        const { checkEmWithProcedure } = await import("./rcm/claim-review");
        const glob = new Map<string, string>();
        for (const [code, row] of cptByCode) glob.set(code, str(row["glob_days"]));
        findings.push(...checkEmWithProcedure(lines, glob));
      }

      // 2. NCCI PTP edits for every pair (setting-aware: Hospital Outpatient vs Practitioner)
      const ptpTable = ncciPtpTableForPos(claimPos);
      const queryPtp = async (sqlTemplate: (table: string) => string, args: string[]) => {
        try {
          return await turso.execute({ sql: sqlTemplate(ptpTable), args });
        } catch {
          if (ptpTable !== "ncci_ptp_edits") {
            return await turso.execute({ sql: sqlTemplate("ncci_ptp_edits"), args });
          }
          throw new Error("NCCI PTP query failed");
        }
      };

      if (codes.length > 1) {
        // Only ACTIVE edits: CMS marks live edits with Deletion Date "*" (or blank). Tables loaded without
        // a deletion_date column (active rows only) fall back to the plain query.
        const ptpArgs = [...codes, ...codes];
        const todayIso = new Date().toISOString().slice(0, 10).replace(/-/g, "");
        const ptp = await queryPtp(
          (tbl) =>
            `SELECT column_1, column_2, modifier, rationale FROM ${tbl}
             WHERE column_1 IN (${placeholders(codes.length)}) AND column_2 IN (${placeholders(codes.length)})
             AND (deletion_date IS NULL OR TRIM(deletion_date) IN ('', '*') OR REPLACE(TRIM(deletion_date), '-', '') > ?)`,
          [...ptpArgs, todayIso],
        ).catch(() =>
          queryPtp(
            (tbl) =>
              `SELECT column_1, column_2, modifier, rationale FROM ${tbl}
               WHERE column_1 IN (${placeholders(codes.length)}) AND column_2 IN (${placeholders(codes.length)})`,
            ptpArgs,
          ),
        );
        for (const r of ptp.rows) {
          const c1 = str(r["column_1"]).toUpperCase(),
            c2 = str(r["column_2"]).toUpperCase();
          const ind = str(r["modifier"]);
          if (c1 === c2 || ind === "9") continue;
          const l1 = lines.find((l) => l.code === c1),
            l2 = lines.find((l) => l.code === c2);
          if (!l1 || !l2) continue;
          if (ind === "0") {
            findings.push({
              severity: "error",
              area: "ncci",
              line: l2.line,
              code: c2,
              message: `NCCI: ${c2} is bundled into ${c1} (modifier indicator 0 — cannot be unbundled).`,
              suggestion: `Remove ${c2} from the claim. ${str(r["rationale"])}`.trim(),
            });
          } else if (ind === "1") {
            const hasX = l2.modifiers.some((m) => NCCI_ASSOC_MODS.has(m));
            const isEm = /^99[2-4]\d\d$/.test(l2.code);
            if (!hasX) {
              findings.push({
                severity: "warning",
                area: "ncci",
                line: l2.line,
                code: c2,
                message: `NCCI: ${c2} bundles into ${c1}; modifier indicator 1 allows unbundling only with documentation of a distinct service.`,
                suggestion: isEm
                  ? "Append modifier 25 to the E/M — only if the E/M is significant and separately identifiable from the procedure."
                  : "Append 59, or the more specific XE (separate encounter), XS (separate structure), XP (separate practitioner) or XU (unusual non-overlapping service) to the column-2 code — only if the record supports it.",
              });
            }
          }
        }
      }

      // 2b. A 59/X{EPSU} modifier on a line that no NCCI edit on this claim requires is unsupported (a common AI error).
      if (codes.length > 1) {
        const edited = new Set<string>();
        try {
          const ptp2 = await queryPtp(
            (tbl) =>
              `SELECT column_2 FROM ${tbl} WHERE column_1 IN (${placeholders(codes.length)}) AND column_2 IN (${placeholders(codes.length)}) AND TRIM(modifier) = '1'`,
            [...codes, ...codes],
          );
          for (const r of ptp2.rows) edited.add(str(r["column_2"]).toUpperCase());
          for (const l of lines) {
            if (
              l.modifiers.some((m) => ["59", "XE", "XS", "XP", "XU"].includes(m)) &&
              !edited.has(l.code)
            ) {
              findings.push({
                severity: "warning",
                area: "modifier",
                line: l.line,
                code: l.code,
                message: `Modifier ${l.modifiers.filter((m) => ["59", "XE", "XS", "XP", "XU"].includes(m)).join("/")} on ${l.code} is not required: no active NCCI edit on this claim lists ${l.code} as a column-2 code.`,
                suggestion: "Remove the modifier unless a payer-specific rule requires it.",
              });
            }
          }
        } catch {
          /* best-effort */
        }
      }

      // 3. MUE limits (setting-aware: Hospital Outpatient vs DME vs Practitioner)
      const codesByMueTable = new Map<string, string[]>();
      for (const l of lines) {
        const tbl = ncciMueTableForLine(l.code, l.pos || claimPos);
        const list = codesByMueTable.get(tbl) ?? [];
        if (!list.includes(l.code)) list.push(l.code);
        codesByMueTable.set(tbl, list);
      }
      for (const [tbl, tblCodes] of codesByMueTable) {
        let mueRows: Row[] = [];
        try {
          const mue = await turso.execute({
            sql: `SELECT code, max_units, mai, rationale FROM ${tbl} WHERE code IN (${placeholders(tblCodes.length)})`,
            args: tblCodes,
          });
          mueRows = mue.rows as unknown as Row[];
        } catch {
          if (tbl !== "ncci_mue_limits") {
            const mue = await turso
              .execute({
                sql: `SELECT code, max_units, mai, rationale FROM ncci_mue_limits WHERE code IN (${placeholders(tblCodes.length)})`,
                args: tblCodes,
              })
              .catch(() => null);
            if (mue) mueRows = mue.rows as unknown as Row[];
          }
        }
        for (const r of mueRows) {
          const code = str(r["code"]).toUpperCase();
          const max = Number(r["max_units"]);
          // sum units for same code across lines (MUE is per day per code)
          const total = lines.filter((l) => l.code === code).reduce((s, l) => s + l.units, 0);
          if (Number.isFinite(max) && total > max) {
            findings.push({
              severity: str(r["mai"]) === "1" ? "error" : "warning",
              area: "mue",
              code,
              message: `MUE: ${total} units of ${code} billed; daily limit is ${max} (MAI ${str(r["mai"]) || "?"}).`,
              suggestion:
                str(r["mai"]) === "3"
                  ? "Limit is clinical-benchmark based; documentation can support a higher count."
                  : "Reduce units to the MUE or split per documented rules.",
            });
          }
        }
      }

      // 3b. Medicare coverage: LCD Billing & Coding Articles for the provider's state (MAC). Advisory only.
      try {
        if (/medicare/i.test(opts.payer ?? "")) {
          const state = (
            opts.state ||
            (await resolveCoverageState(opts.extracted)) ||
            ""
          ).toUpperCase();
          if (!dos) result.coverage = { checked: false, reason: "no date of service" };
          else if (!/^[A-Z]{2}$/.test(state))
            result.coverage = {
              checked: false,
              reason:
                "provider state not known (set a default state in Admin -> Integrations, or the note must show the facility state)",
            };
          else {
            const { runCoverageCheck } = await import("./coverage.server");
            const cov = await runCoverageCheck(turso as never, {
              report: opts.report as never,
              dos,
              state,
            });
            result.coverage = {
              checked: cov.checked,
              ...(cov.reason ? { reason: cov.reason } : {}),
              state,
              ...(cov.contractors ? { contractors: cov.contractors } : {}),
              ...(cov.articles != null ? { articles: cov.articles } : {}),
              ...(cov.evaluated != null ? { evaluated: cov.evaluated } : {}),
              ...(cov.supported != null ? { supported: cov.supported } : {}),
            };
            for (const f of cov.findings)
              findings.push({
                severity: f.severity,
                area: "coverage",
                line: f.line,
                code: f.code,
                message: f.message,
                ...(f.suggestion ? { suggestion: f.suggestion } : {}),
                ...(f.fix ? { fix: f.fix } : {}),
              });
          }
        }
      } catch {
        /* best-effort: coverage tables may not be loaded yet */
      }

      // 4. HCPCS II status & coverage
      const hcpcsCodes = codes.filter((c) => /^[A-V]\d{4}$/.test(c));
      if (hcpcsCodes.length > 0) {
        const h = await turso.execute({
          sql: `SELECT * FROM hcpcs_codes WHERE code IN (${placeholders(hcpcsCodes.length)})`,
          args: hcpcsCodes,
        });
        const byCode = new Map<string, Row>(
          h.rows.map((r) => [str(r["code"]).toUpperCase(), r as unknown as Row]),
        );
        for (const c of hcpcsCodes) {
          const r = byCode.get(c);
          if (!r) {
            findings.push({
              severity: "warning",
              area: "hcpcs",
              code: c,
              message: `${c} not found in the HCPCS table.`,
            });
            continue;
          }
          const normYmd = (v: string) => {
            const d = v.replace(/\D/g, "");
            return d.length === 8 && !/^0+$/.test(d) ? d : "";
          };
          const term = normYmd(str(r["termination_date"]));
          const eff = normYmd(str(r["effective_date"]));
          const dosYmd = dos ? dos.replace(/-/g, "") : "";
          if (term && (!dosYmd || term < dosYmd)) {
            findings.push({
              severity: "error",
              area: "hcpcs",
              code: c,
              message: `${c} was terminated ${term}${dos ? ` (before DOS ${dos})` : ""}.`,
              suggestion: "Replace with the current code.",
            });
          }
          if (eff && dosYmd && eff > dosYmd) {
            findings.push({
              severity: "error",
              area: "hcpcs",
              code: c,
              message: `${c} is not effective until ${eff} (DOS ${dos}).`,
            });
          }
          const cov = str(r["coverage_code"]).toUpperCase();
          if (cov === "D")
            findings.push({
              severity: "warning",
              area: "hcpcs",
              code: c,
              message: `${c} coverage code D: special coverage instructions / not covered by Medicare.`,
            });
          if (cov === "I")
            findings.push({
              severity: "warning",
              area: "hcpcs",
              code: c,
              message: `${c} coverage code I: not valid for Medicare, use another code.`,
            });
        }
      }
      result.turso_available = true;
    } catch (e) {
      result.turso_error = e instanceof Error ? e.message : String(e);
      findings.push({
        severity: "info",
        area: "cpt",
        message: `CMS (Turso) check skipped: ${result.turso_error}`,
      });
    }
  } else if (!turso) {
    result.turso_error = "Turso not configured";
  }

  // ---------------- NLM (free) ----------------
  try {
    const dx = [
      ...new Set(
        (opts.report.diagnoses ?? []).map((d) => str(d.icd10_cm).toUpperCase()).filter(Boolean),
      ),
    ].slice(0, 25);
    const checked = await Promise.allSettled(dx.map((c) => verifyIcd10(c)));
    checked.forEach((r, i) => {
      const code = dx[i];
      if (!code) return;
      if (r.status === "fulfilled") {
        result.icd10.push({
          code,
          valid: !!r.value,
          official_description: r.value?.description ?? null,
        });
        if (!r.value)
          findings.push({
            severity: "error",
            area: "icd10",
            code,
            message: `${code} is not a valid ICD-10-CM code in the NLM table.`,
            suggestion: "Pick a valid, fully specified code (check required 5th–7th characters).",
          });
      } else {
        result.icd10.push({ code, valid: null, official_description: null });
      }
    });
    // If Turso couldn't validate letter-coded HCPCS, fall back to NLM
    if (!result.turso_available) {
      const hc = [...new Set(lines.map((l) => l.code).filter((c) => /^[A-V]\d{4}$/.test(c)))].slice(
        0,
        15,
      );
      const hr = await Promise.allSettled(hc.map((c) => verifyHcpcs(c)));
      hr.forEach((r, i) => {
        const code = hc[i];
        if (code && r.status === "fulfilled" && !r.value)
          findings.push({
            severity: "error",
            area: "hcpcs",
            code,
            message: `${code} not found in the NLM HCPCS Level II table.`,
          });
      });
    }
    // Drugs (RxNorm)
    const names = extractDrugNames(opts.extracted).slice(0, 8);
    const rx = await Promise.allSettled(names.map((n) => lookupRxNorm(n)));
    rx.forEach((r, i) => {
      const name = names[i];
      if (!name) return;
      if (r.status === "fulfilled") {
        const top = r.value[0];
        result.drugs.push({
          name,
          matched: !!top,
          ...(top ? { rxcui: top.rxcui, rxnorm_name: top.name } : {}),
        });
        if (!top)
          findings.push({
            severity: "info",
            area: "rxnorm",
            code: name,
            message: `Medication "${name}" not recognized in RxNorm — check spelling.`,
          });
      } else {
        result.drugs.push({ name, matched: null });
      }
    });
  } catch {
    result.nlm_available = false;
  }

  // ---------------- Deterministic RCM rules (Excludes1, add-on, E/M, clinical context) ----------------
  try {
    const { runRcmRules } = await import("./rcm/rcm-checks");
    const { getRules } = await import("./rcm/rules-store.server");
    const rules = await getRules();
    const rcm = runRcmRules({
      report: opts.report as never,
      extracted: opts.extracted,
      excludes1: rules.excludes1,
      addons: rules.addons,
    });
    findings.push(...rcm.findings);
    result.rcm = { em: rcm.em, em_audit: rcm.emAudit, rules_version: rules.version };
  } catch {
    /* rule engine is additive: never break the pipeline */
  }

  result.summary.errors = findings.filter((f) => f.severity === "error").length;
  result.summary.warnings = findings.filter((f) => f.severity === "warning").length;
  return result;
}

function extractDrugNames(extracted: unknown): string[] {
  const ex = extracted as {
    history?: { medications?: unknown };
    plan?: { medications_administered?: unknown };
    medications?: unknown;
  } | null;
  const lists = [ex?.plan?.medications_administered, ex?.history?.medications, ex?.medications];
  const names: string[] = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const m of list) {
      const raw = typeof m === "string" ? m : str((m as Row)?.["name"]);
      const n = raw.replace(/\d+(\.\d+)?\s*(mg|mcg|g|ml|units?)\b.*$/i, "").trim();
      if (n.length > 2) names.push(n);
    }
  }
  return [...new Set(names)];
}

/** Compact text block for the AI compliance agent (ground-truth data, few tokens). */
export function formatFindingsForPrompt(r: ComplianceResult): string {
  if (r.findings.length === 0 && r.turso_available)
    return "Deterministic CMS/NLM checks: no issues found.";
  const head = `Deterministic checks (CMS tables ${r.turso_available ? "ON" : "OFF"}, NLM ${r.nlm_available ? "ON" : "OFF"}) — treat as authoritative:`;
  return [
    head,
    ...r.findings
      .filter((f) => f.severity !== "info")
      .map(
        (f) =>
          `- [${f.severity.toUpperCase()}][${f.area}]${f.line ? ` line ${f.line}` : ""} ${f.message}${f.suggestion ? ` Fix: ${f.suggestion}` : ""}`,
      ),
  ]
    .join("\n")
    .slice(0, 6000);
}
