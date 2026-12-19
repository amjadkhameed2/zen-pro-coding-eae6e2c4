// Medicare coverage check (LCD Billing & Coding Articles) - PURE evaluation, no database access.
// The database side lives in lib/coverage.server.ts.
//
// What an Article says: "CPT group N is covered when billed with an ICD-10 code of covered group N", and a list of
// ICD-10 codes that do NOT support medical necessity. We compare that with the diagnoses POINTED to each claim line.
// Output is advisory: warnings / queries, plus ONE safe auto-fix: pointing a line to a diagnosis that is already on
// the claim (documented and coded) and is on the article's covered list. Nothing is ever invented.

export type CoverageArticleRow = {
  article_id: number;
  article_version: number;
  title: string;
  lcd_title?: string | null;
  contractors: string[];
  /** group numbers in which this CPT/HCPCS code appears in the article */
  cpt_groups: number[];
  /** number of distinct CPT groups / covered groups / non-covered groups in the whole article */
  cpt_group_count: number;
  cov_group_count: number;
  nc_group_count: number;
  /** claim diagnoses (exact code match) found on the covered / non-covered lists: code -> {group, asterisk} */
  cov_hits: Array<{ icd10: string; grp: number; asterisk: boolean }>;
  nc_hits: Array<{ icd10: string; grp: number }>;
  cov_total: number;
  nc_total: number;
  sample_cov: string[];
};

export type CoverageLine = {
  line: number | null;
  code: string;
  /** diagnosis codes pointed to by this line, in pointer order */
  pointed: string[];
};

export type CoverageFinding = {
  severity: "warning" | "info";
  area: "coverage";
  line: number | null;
  code: string;
  message: string;
  suggestion?: string;
  /** safe auto-fix: add this already-coded diagnosis as the FIRST pointer of the line */
  fix?: { kind: "repoint"; line: number | null; code: string; dx: string };
};

const refOf = (a: CoverageArticleRow) =>
  `Article A${a.article_id}${a.lcd_title ? ` (${a.lcd_title})` : ""}`;

/** group numbers that apply to this line: CPT group ∩ ICD group; null = alignment could not be established */
function relevantGroups(
  a: CoverageArticleRow,
  groupsOfIcd: number[],
): { groups: Set<number>; assumed: boolean } {
  const cpt = new Set(a.cpt_groups);
  const inter = groupsOfIcd.filter((g) => cpt.has(g));
  const multi = a.cpt_group_count > 1 || a.cov_group_count > 1 || a.nc_group_count > 1;
  if (inter.length) return { groups: new Set(inter), assumed: multi };
  return { groups: new Set(groupsOfIcd), assumed: true };
}

export function evaluateCoverage(args: {
  lines: CoverageLine[];
  claimDx: string[];
  articlesByCode: Map<string, CoverageArticleRow[]>;
  state: string;
}): { findings: CoverageFinding[]; evaluated: number; supported: number } {
  const out: CoverageFinding[] = [];
  let evaluated = 0,
    supportedN = 0;
  const claimDx = new Set(args.claimDx.map((c) => c.toUpperCase()));
  for (const ln of args.lines) {
    const arts = (args.articlesByCode.get(ln.code) ?? []).filter(
      (a) => a.cov_total > 0 || a.nc_total > 0,
    );
    if (arts.length === 0) continue; // no applicable Article for this code in this state: nothing to say
    evaluated++;
    const pointed = ln.pointed.map((c) => c.toUpperCase());
    let supported = false;
    let conditional: string | null = null;
    const problems: string[] = [];
    let repoint: { dx: string; art: CoverageArticleRow } | null = null;
    let assumedAny = false;
    let excluded: { dx: string; art: CoverageArticleRow } | null = null;

    for (const a of arts) {
      const covGroups = [...new Set(a.cov_hits.map((h) => h.grp))];
      const { groups: gCov, assumed } = relevantGroups(
        a,
        covGroups.length ? covGroups : [...a.cpt_groups],
      );
      if (assumed) assumedAny = true;
      const inGroup = (grp: number) => gCov.size === 0 || gCov.has(grp) || a.cov_group_count <= 1;
      const covPointed = a.cov_hits.filter((h) => pointed.includes(h.icd10) && inGroup(h.grp));
      const ncPointed = a.nc_hits.filter((h) => pointed.includes(h.icd10));
      if (covPointed.some((h) => !h.asterisk)) {
        supported = true;
        break;
      }
      if (covPointed.length) {
        conditional = `${covPointed[0]!.icd10} (asterisk condition in ${refOf(a)})`;
        continue;
      }
      if (a.cov_total === 0) continue; // article lists no covered codes: cannot judge "not supported"
      // not supported by this article. Is another dx already on the claim on its covered list?
      const alt = a.cov_hits.find(
        (h) => claimDx.has(h.icd10) && !pointed.includes(h.icd10) && !h.asterisk && inGroup(h.grp),
      );
      if (alt && !repoint) repoint = { dx: alt.icd10, art: a };
      if (ncPointed.length && !excluded) excluded = { dx: ncPointed[0]!.icd10, art: a };
      problems.push(refOf(a));
    }
    if (supported) {
      supportedN++;
      continue;
    }
    if (conditional && !repoint) {
      out.push({
        severity: "info",
        area: "coverage",
        line: ln.line,
        code: ln.code,
        message: `${ln.code}: the supporting diagnosis ${conditional} carries a condition in the Article.`,
        suggestion: "Read the asterisk footnote in the Article before billing.",
      });
      continue;
    }
    if (problems.length === 0) continue;

    const where = `${args.state} MAC ${problems.slice(0, 2).join(", ")}`;
    const note = assumedAny
      ? " (the Article has several code groups; the CPT-group to ICD-group pairing was assumed from the group numbers: verify in the Article)"
      : "";
    if (repoint) {
      out.push({
        severity: "warning",
        area: "coverage",
        line: ln.line,
        code: ln.code,
        message: `${ln.code}: none of its pointed diagnoses (${pointed.join(", ") || "none"}) is on the covered list in ${where}, but ${repoint.dx} is already on this claim and IS on the covered list${note}.`,
        suggestion: `Point ${ln.code} to ${repoint.dx} (documented and coded on this claim).`,
        ...(assumedAny
          ? {}
          : { fix: { kind: "repoint" as const, line: ln.line, code: ln.code, dx: repoint.dx } }),
      });
      continue;
    }
    if (excluded) {
      out.push({
        severity: "warning",
        area: "coverage",
        line: ln.line,
        code: ln.code,
        message: `${ln.code}: ${excluded.dx} is listed as NOT supporting medical necessity in ${refOf(excluded.art)} (${args.state} MAC)${note}.`,
        suggestion:
          "Query the provider for a documented diagnosis that supports the service, or consider whether an ABN applies. Do not add a diagnosis that is not documented.",
      });
      continue;
    }
    const ex = arts
      .find((a) => a.sample_cov.length)
      ?.sample_cov.slice(0, 6)
      .join(", ");
    out.push({
      severity: assumedAny ? "info" : "warning",
      area: "coverage",
      line: ln.line,
      code: ln.code,
      message: `${ln.code}: none of its pointed diagnoses (${pointed.join(", ") || "none"}) is on the covered list in ${where}${note}.`,
      suggestion: `Query the provider whether a covered condition is documented${ex ? ` (examples on the list: ${ex})` : ""}; otherwise consider an ABN. Do not add a diagnosis that is not documented.`,
    });
  }
  return { findings: out, evaluated, supported: supportedN };
}

/** Deterministic part of the fix: first pointer = the covered diagnosis already on the claim. */
export function applyCoverageRepoints(
  report: Record<string, unknown>,
  findings: CoverageFinding[],
): { report: Record<string, unknown>; applied: string[]; remaining: CoverageFinding[] } {
  const fixes = findings.filter((f) => f.fix);
  if (fixes.length === 0) return { report, applied: [], remaining: findings };
  const dx = (Array.isArray(report["diagnoses"]) ? report["diagnoses"] : []) as Array<
    Record<string, unknown>
  >;
  const idxOf = (code: string) =>
    dx.findIndex((d) => String(d["icd10_cm"] ?? "").toUpperCase() === code.toUpperCase()) + 1; // 1-based
  const procs = (Array.isArray(report["procedures"]) ? report["procedures"] : []) as unknown[];
  const applied: string[] = [];
  const done = new Set<CoverageFinding>();
  const next = procs.map((p, i) => {
    if (!p || typeof p !== "object") return p;
    const rec = p as Record<string, unknown>;
    const code = String(rec["cpt"] ?? rec["hcpcs"] ?? "").toUpperCase();
    const f = fixes.find(
      (x) =>
        x.fix &&
        x.code === code &&
        (x.fix.line == null || x.fix.line === (rec["line_number"] ?? i + 1)),
    );
    if (!f || !f.fix) return p;
    const n = idxOf(f.fix.dx);
    if (n < 1) return p;
    const old = Array.isArray(rec["dx_pointers"])
      ? (rec["dx_pointers"] as number[]).filter((x) => x !== n)
      : [];
    done.add(f);
    applied.push(
      `${code}: first pointer set to ${f.fix.dx} (covered list of the Medicare Article; diagnosis already on the claim)`,
    );
    return { ...rec, dx_pointers: [n, ...old].slice(0, 4) };
  });
  return {
    report: applied.length ? { ...report, procedures: next } : report,
    applied,
    remaining: findings.filter((f) => !done.has(f)),
  };
}
