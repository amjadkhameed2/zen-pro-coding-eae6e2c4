// Server-only: fetches the Medicare Articles that apply to the claim's codes for the provider's state (MAC) and date
// of service from the cms_* tables in Turso (loaded by load-cms-coverage-to-turso.mjs), then runs the pure evaluator.
import { claimLines } from "./rcm/claim-review";
import {
  evaluateCoverage,
  type CoverageArticleRow,
  type CoverageFinding,
  type CoverageLine,
} from "./rcm/coverage";

type Exec = {
  execute: (
    q: { sql: string; args?: unknown[] } | string,
  ) => Promise<{ rows: Array<Record<string, unknown>> }>;
};
const num = (v: unknown) => Number(v ?? 0);
const ph = (n: number) => Array(n).fill("?").join(",");

export type CoverageRun = {
  checked: boolean;
  reason?: string;
  state?: string;
  contractors?: string[];
  articles?: number;
  evaluated?: number;
  supported?: number;
  findings: CoverageFinding[];
};

export async function runCoverageCheck(
  turso: Exec,
  a: { report: Record<string, unknown>; dos: string; state: string },
): Promise<CoverageRun> {
  const none = (reason: string): CoverageRun => ({
    checked: false,
    reason,
    state: a.state,
    findings: [],
  });
  const dxArr = (Array.isArray(a.report["diagnoses"]) ? a.report["diagnoses"] : []) as Array<
    Record<string, unknown>
  >;
  const dxCodes = dxArr.map((d) =>
    String(d["icd10_cm"] ?? "")
      .trim()
      .toUpperCase(),
  );
  const lines = claimLines(a.report);
  if (lines.length === 0 || dxCodes.length === 0) return none("no lines or diagnoses");
  const zeroBased = lines.some(
    (l) => Array.isArray(l.pointers) && (l.pointers as unknown[]).includes(0),
  );
  const cl: CoverageLine[] = lines.map((l) => ({
    line: l.index + 1,
    code: l.code,
    pointed: (Array.isArray(l.pointers) ? (l.pointers as unknown[]).map(Number) : [])
      .map((n) => dxCodes[n - (zeroBased ? 0 : 1)] ?? "")
      .filter(Boolean),
  }));

  let stateId: number | null = null;
  try {
    const s = await turso.execute({
      sql: "SELECT state_id FROM cms_state WHERE abbrev = ?",
      args: [a.state.toUpperCase()],
    });
    stateId = s.rows[0] ? num(s.rows[0]["state_id"]) : null;
  } catch {
    return none("cms_ coverage tables are not loaded in Turso");
  }
  if (stateId == null) return none(`unknown state ${a.state}`);

  const con = await turso.execute({
    sql: `SELECT DISTINCT cs.contractor_id AS id, COALESCE(c.name, '') AS name FROM cms_contractor_state cs LEFT JOIN cms_contractor c ON c.contractor_id = cs.contractor_id
          WHERE cs.state_id = ? AND cs.active_date <= ? AND (cs.term_date IS NULL OR cs.term_date = '' OR cs.term_date >= ?)`,
    args: [stateId, a.dos, a.dos],
  });
  if (con.rows.length === 0) return none(`no MAC found for ${a.state} on ${a.dos}`);
  const cids = con.rows.map((r) => num(r["id"]));
  const cname = new Map(
    con.rows.map((r) => [num(r["id"]), String(r["name"] || `contractor ${r["id"]}`)]),
  );

  const codes = [...new Set(cl.map((l) => l.code))];
  const arts = await turso.execute({
    sql: `SELECT h.code AS code, h.article_id AS aid, h.article_version AS ver, h.grp AS grp, a.title AS title
          FROM cms_article_hcpc h JOIN cms_article a ON a.article_id = h.article_id AND a.article_version = h.article_version
          WHERE h.code IN (${ph(codes.length)})
            AND EXISTS (SELECT 1 FROM cms_article_contractor ac WHERE ac.article_id = h.article_id AND ac.article_version = h.article_version AND ac.contractor_id IN (${ph(cids.length)}))
            AND (a.eff_date IS NULL OR a.eff_date <= ?) AND (a.end_date IS NULL OR a.end_date = '' OR a.end_date >= ?) AND (a.retire_date IS NULL OR a.retire_date = '' OR a.retire_date > ?)`,
    args: [...codes, ...cids, a.dos, a.dos, a.dos],
  });
  if (arts.rows.length === 0)
    return {
      checked: true,
      state: a.state,
      contractors: [...cname.values()],
      articles: 0,
      evaluated: 0,
      supported: 0,
      findings: [],
    };

  const ids = [...new Set(arts.rows.map((r) => num(r["aid"])))];
  const key = (id: unknown, v: unknown) => `${num(id)}|${num(v)}`;
  const idsSql = ph(ids.length);
  const [cptG, covC, ncC, covH, ncH, lcd, conn] = await Promise.all([
    turso.execute({
      sql: `SELECT article_id, article_version, COUNT(DISTINCT grp) AS g FROM cms_article_hcpc WHERE article_id IN (${idsSql}) GROUP BY 1,2`,
      args: ids,
    }),
    turso.execute({
      sql: `SELECT article_id, article_version, COUNT(*) AS n, COUNT(DISTINCT grp) AS g FROM cms_article_icd_cov WHERE article_id IN (${idsSql}) GROUP BY 1,2`,
      args: ids,
    }),
    turso.execute({
      sql: `SELECT article_id, article_version, COUNT(*) AS n, COUNT(DISTINCT grp) AS g FROM cms_article_icd_nc WHERE article_id IN (${idsSql}) GROUP BY 1,2`,
      args: ids,
    }),
    turso.execute({
      sql: `SELECT article_id, article_version, icd10, grp, asterisk FROM cms_article_icd_cov WHERE article_id IN (${idsSql}) AND icd10 IN (${ph(dxCodes.length)})`,
      args: [...ids, ...dxCodes],
    }),
    turso.execute({
      sql: `SELECT article_id, article_version, icd10, grp FROM cms_article_icd_nc WHERE article_id IN (${idsSql}) AND icd10 IN (${ph(dxCodes.length)})`,
      args: [...ids, ...dxCodes],
    }),
    turso
      .execute({
        sql: `SELECT al.article_id, al.article_version, l.title FROM cms_article_lcd al JOIN cms_lcd l ON l.lcd_id = al.lcd_id WHERE al.article_id IN (${idsSql})`,
        args: ids,
      })
      .catch(() => ({ rows: [] })),
    turso.execute({
      sql: `SELECT article_id, article_version, contractor_id FROM cms_article_contractor WHERE article_id IN (${idsSql}) AND contractor_id IN (${ph(cids.length)})`,
      args: [...ids, ...cids],
    }),
  ]);
  const gmap = (r: { rows: Array<Record<string, unknown>> }, f: string) =>
    new Map(r.rows.map((x) => [key(x["article_id"], x["article_version"]), num(x[f])]));
  const cptGc = gmap(cptG, "g"),
    covN = gmap(covC, "n"),
    covGc = gmap(covC, "g"),
    ncN = gmap(ncC, "n"),
    ncGc = gmap(ncC, "g");

  const samples = new Map<string, string[]>();
  for (const k of new Set(arts.rows.map((r) => key(r["aid"], r["ver"])))) {
    const [id, v] = k.split("|");
    const s = await turso.execute({
      sql: "SELECT icd10 FROM cms_article_icd_cov WHERE article_id = ? AND article_version = ? LIMIT 6",
      args: [Number(id), Number(v)],
    });
    samples.set(
      k,
      s.rows.map((r) => String(r["icd10"])),
    );
  }

  const byCode = new Map<string, CoverageArticleRow[]>();
  const built = new Map<string, CoverageArticleRow>();
  for (const r of arts.rows) {
    const code = String(r["code"]);
    const k = key(r["aid"], r["ver"]);
    const ck = `${code}|${k}`;
    let row = built.get(ck);
    if (!row) {
      row = {
        article_id: num(r["aid"]),
        article_version: num(r["ver"]),
        title: String(r["title"] ?? ""),
        lcd_title:
          (lcd.rows.find((x) => key(x["article_id"], x["article_version"]) === k)?.["title"] as
            string | undefined) ?? null,
        contractors: [
          ...new Set(
            conn.rows
              .filter((x) => key(x["article_id"], x["article_version"]) === k)
              .map((x) => cname.get(num(x["contractor_id"])) ?? ""),
          ),
        ].filter(Boolean),
        cpt_groups: [],
        cpt_group_count: cptGc.get(k) ?? 1,
        cov_group_count: covGc.get(k) ?? 0,
        nc_group_count: ncGc.get(k) ?? 0,
        cov_hits: covH.rows
          .filter((x) => key(x["article_id"], x["article_version"]) === k)
          .map((x) => ({
            icd10: String(x["icd10"]).toUpperCase(),
            grp: num(x["grp"]),
            asterisk: String(x["asterisk"]).toUpperCase() === "Y",
          })),
        nc_hits: ncH.rows
          .filter((x) => key(x["article_id"], x["article_version"]) === k)
          .map((x) => ({ icd10: String(x["icd10"]).toUpperCase(), grp: num(x["grp"]) })),
        cov_total: covN.get(k) ?? 0,
        nc_total: ncN.get(k) ?? 0,
        sample_cov: samples.get(k) ?? [],
      };
      built.set(ck, row);
      const list = byCode.get(code) ?? [];
      if (list.length < 12) list.push(row);
      byCode.set(code, list);
    }
    row.cpt_groups.push(num(r["grp"]));
  }

  const ev = evaluateCoverage({
    lines: cl,
    claimDx: dxCodes,
    articlesByCode: byCode,
    state: a.state.toUpperCase(),
  });
  return {
    checked: true,
    state: a.state,
    contractors: [...cname.values()],
    articles: ids.length,
    evaluated: ev.evaluated,
    supported: ev.supported,
    findings: ev.findings,
  };
}
