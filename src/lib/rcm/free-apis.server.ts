// Server-only: free public medical-billing / CMS / NLM / FDA APIs.
// Every call is time-boxed and defensive: a failure returns { ok:false } and never
// breaks coding. Only NON-PHI lookups are made (codes, terms, NPIs) - never record text.
//
//  NPPES NPI Registry      free, no key           https://npiregistry.cms.hhs.gov/api/
//  CMS Coverage (MCD) API  free, no key (token)   https://api.coverage.cms.gov/
//  UMLS / SNOMED crosswalk free key (NLM account) https://uts-ws.nlm.nih.gov/
//  openFDA NDC             free, key optional     https://api.fda.gov/drug/ndc.json
//  NLM Clinical Tables     free, no key           (see nlm.server.ts, ICD-10-CM search)
import { KeyExhaustedError, withProviderKey } from "../key-rotation.server";

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function getJson(url: string, init: RequestInit = {}, timeoutMs = 9000): Promise<unknown> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: ctl.signal,
      headers: { Accept: "application/json", ...(init.headers ?? {}) },
    });
    if (res.status === 429 || res.status === 401 || res.status === 403)
      throw new KeyExhaustedError(res.status, `HTTP ${res.status}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}
const fail = <T>(e: unknown): ApiResult<T> => ({
  ok: false,
  error: e instanceof Error ? e.message : String(e),
});

// ------------------------------------------------------------------ NPPES
export type NpiInfo = {
  npi: string;
  name: string;
  type: string;
  taxonomy: string | null;
  state: string | null;
  active: boolean;
};
export async function lookupNpi(npi: string): Promise<ApiResult<NpiInfo | null>> {
  if (!/^\d{10}$/.test(npi)) return { ok: false, error: "NPI must be 10 digits" };
  try {
    const j = (await getJson(`https://npiregistry.cms.hhs.gov/api/?version=2.1&number=${npi}`)) as {
      results?: Array<Record<string, any>>;
    };
    const r = j.results?.[0];
    if (!r) return { ok: true, data: null };
    const b = r["basic"] ?? {};
    const tax = (r["taxonomies"] ?? []).find((t: any) => t.primary) ?? (r["taxonomies"] ?? [])[0];
    const addr = (r["addresses"] ?? [])[0];
    return {
      ok: true,
      data: {
        npi,
        name: b.organization_name ?? [b.first_name, b.last_name].filter(Boolean).join(" "),
        type: r["enumeration_type"] === "NPI-2" ? "organization" : "individual",
        taxonomy: tax?.desc ?? null,
        state: addr?.state ?? null,
        active: (b.status ?? "A") === "A",
      },
    };
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- openFDA
export type NdcInfo = {
  brand: string | null;
  generic: string | null;
  ndc: string | null;
  route: string[];
  form: string | null;
};
export async function lookupDrug(term: string): Promise<ApiResult<NdcInfo[]>> {
  const q = term.replace(/["\\]/g, "").slice(0, 80);
  if (!q) return { ok: false, error: "empty term" };
  const run = async (key: string | null) => {
    const url = `https://api.fda.gov/drug/ndc.json?search=${encodeURIComponent(`(brand_name:"${q}" OR generic_name:"${q}")`)}&limit=5${key ? `&api_key=${encodeURIComponent(key)}` : ""}`;
    const j = (await getJson(url)) as { results?: Array<Record<string, any>> };
    return (j.results ?? []).map((r) => ({
      brand: r["brand_name"] ?? null,
      generic: r["generic_name"] ?? null,
      ndc: r["product_ndc"] ?? null,
      route: r["route"] ?? [],
      form: r["dosage_form"] ?? null,
    }));
  };
  try {
    try {
      return { ok: true, data: await withProviderKey("openfda", run) };
    } catch (e) {
      if (e instanceof Error && /No active/.test(e.message))
        return { ok: true, data: await run(null) }; // key optional
      throw e;
    }
  } catch (e) {
    if (e instanceof Error && /HTTP 404/.test(e.message)) return { ok: true, data: [] };
    return fail(e);
  }
}

// ------------------------------------------------------------------- UMLS
export type UmlsConcept = { cui: string; name: string };
export async function umlsSearch(term: string): Promise<ApiResult<UmlsConcept[]>> {
  try {
    const data = await withProviderKey("umls", async (k) => {
      const j = (await getJson(
        `https://uts-ws.nlm.nih.gov/rest/search/current?string=${encodeURIComponent(term)}&sabs=SNOMEDCT_US&returnIdType=code&pageSize=5&apiKey=${encodeURIComponent(k)}`,
      )) as { result?: { results?: Array<{ ui: string; name: string }> } };
      return (j.result?.results ?? [])
        .filter((r) => r.ui && r.ui !== "NONE")
        .map((r) => ({ cui: r.ui, name: r.name }));
    });
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}
/** SNOMED CT code -> ICD-10-CM candidates via UMLS crosswalk (suggestions, never auto-coded). */
export async function snomedToIcd10(
  snomedCode: string,
): Promise<ApiResult<Array<{ code: string; name: string }>>> {
  try {
    const data = await withProviderKey("umls", async (k) => {
      const j = (await getJson(
        `https://uts-ws.nlm.nih.gov/rest/crosswalk/current/source/SNOMEDCT_US/${encodeURIComponent(snomedCode)}?targetSource=ICD10CM&apiKey=${encodeURIComponent(k)}`,
      )) as { result?: Array<{ ui: string; name: string }> };
      return (j.result ?? []).map((r) => ({ code: r.ui, name: r.name }));
    });
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}

// ----------------------------------------------- CMS Medicare Coverage DB
// The MCD API hands out a short-lived Bearer token from /v1/metadata/license-agreement.
let mcdToken: { v: string; exp: number } | null = null;
async function mcdAuth(): Promise<Record<string, string>> {
  if (!mcdToken || mcdToken.exp < Date.now()) {
    const j = (await getJson("https://api.coverage.cms.gov/v1/metadata/license-agreement")) as {
      data?: Array<{ Token?: string }>;
    };
    const tok = j.data?.[0]?.Token;
    if (!tok) throw new Error("no MCD token");
    mcdToken = { v: tok, exp: Date.now() + 50 * 60_000 }; // tokens last ~1h
  }
  return { Authorization: `Bearer ${mcdToken.v}` };
}

export type CoverageDoc = {
  id: string;
  version: string | number | null;
  title: string;
  kind: "LCD" | "Article" | "NCD";
  revised: string | null;
  url?: string;
};
export async function mcdFinalLcds(keyword: string): Promise<ApiResult<CoverageDoc[]>> {
  try {
    const j = (await getJson(
      "https://api.coverage.cms.gov/v1/reports/local-coverage-final-lcds/",
      { headers: await mcdAuth() },
      15000,
    )) as { data?: Array<Record<string, any>> };
    const kw = keyword.toLowerCase();
    const docs = (j.data ?? [])
      .filter((r) =>
        String(r["title"] ?? "")
          .toLowerCase()
          .includes(kw),
      )
      .slice(0, 10)
      .map((r) => ({
        id: String(r["document_display_id"] ?? r["document_id"] ?? ""),
        version: r["document_version"] ?? null,
        title: String(r["title"] ?? ""),
        kind: "LCD" as const,
        revised: (r["last_updated"] ?? r["effective_date"] ?? null) as string | null,
        ...(r["url"] ? { url: String(r["url"]) } : {}),
      }));
    return { ok: true, data: docs };
  } catch (e) {
    return fail(e);
  }
}

/** Covered ICD-10 codes of an LCD/Article (billing-and-coding group). Returns [] if unavailable. */
export async function mcdCoveredIcd10(
  kind: "article" | "lcd",
  id: string,
  ver: string | number,
): Promise<ApiResult<string[]>> {
  try {
    const path =
      kind === "article"
        ? `/v1/data/article/icd10-covered?articleid=${encodeURIComponent(id)}&ver=${ver}`
        : `/v1/data/lcd/icd10-covered?lcdid=${encodeURIComponent(id)}&ver=${ver}`;
    const j = (await getJson(
      `https://api.coverage.cms.gov${path}`,
      { headers: await mcdAuth() },
      15000,
    )) as { data?: Array<Record<string, any>> };
    return {
      ok: true,
      data: (j.data ?? [])
        .map((r) => String(r["icd10_code_id"] ?? r["icd10_code"] ?? ""))
        .filter(Boolean),
    };
  } catch (e) {
    return fail(e);
  }
}

/** Connectivity probes used by the Admin "Test" buttons. */
export async function testApis(): Promise<Record<string, { ok: boolean; detail: string }>> {
  const out: Record<string, { ok: boolean; detail: string }> = {};
  const nppes = await lookupNpi("1003000126"); // public sample NPI
  out["nppes"] = {
    ok: nppes.ok,
    detail: nppes.ok
      ? nppes.data
        ? `found: ${nppes.data.name}`
        : "reachable (no match)"
      : nppes.error,
  };
  const fda = await lookupDrug("lisinopril");
  out["openfda"] = { ok: fda.ok, detail: fda.ok ? `${fda.data.length} NDC result(s)` : fda.error };
  try {
    await mcdAuth();
    out["cms_mcd"] = { ok: true, detail: "token issued" };
  } catch (e) {
    out["cms_mcd"] = { ok: false, detail: String(e instanceof Error ? e.message : e) };
  }
  const u = await umlsSearch("type 2 diabetes mellitus");
  out["umls"] = { ok: u.ok, detail: u.ok ? `${u.data.length} concept(s)` : u.error };
  return out;
}
