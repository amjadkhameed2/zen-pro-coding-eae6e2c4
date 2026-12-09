// Server-only: free NLM / NIH lookups (no API key needed).
// Note: the URLs in the original brief were truncated; these are the real
// endpoints.
const CT = "https://clinicaltables.nlm.nih.gov/api";
const RXNAV = "https://rxnav.nlm.nih.gov/REST";

async function getJson(url: string, timeoutMs = 8000): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`NLM ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

export type CodeHit = { code: string; description: string };

// Clinical Tables response: [totalCount, codes[], extra|null, displayRows[][]]
function parseCT(json: unknown): CodeHit[] {
  const arr = json as [number, string[], unknown, string[][]];
  const rows = arr?.[3] ?? [];
  return rows.flatMap((r) => {
    const code = r[0];
    return code ? [{ code, description: r[1] ?? "" }] : [];
  });
}

export async function searchIcd10cm(terms: string, max = 10): Promise<CodeHit[]> {
  const url = `${CT}/icd10cm/v3/search?sf=code,name&df=code,name&maxList=${max}&terms=${encodeURIComponent(terms)}`;
  return parseCT(await getJson(url));
}

export async function searchHcpcs(terms: string, max = 10): Promise<CodeHit[]> {
  const url = `${CT}/hcpcs/v3/search?sf=code,display&df=code,display&maxList=${max}&terms=${encodeURIComponent(terms)}`;
  return parseCT(await getJson(url));
}

/** Exact-code validation: returns the official description or null if the code is not found. */
export async function verifyIcd10(code: string): Promise<CodeHit | null> {
  const clean = code.trim().toUpperCase();
  const hits = await searchIcd10cm(clean, 10);
  return hits.find((h) => h.code.toUpperCase() === clean) ?? null;
}

export async function verifyHcpcs(code: string): Promise<CodeHit | null> {
  const clean = code.trim().toUpperCase();
  const hits = await searchHcpcs(clean, 10);
  return hits.find((h) => h.code.toUpperCase() === clean) ?? null;
}

export type RxHit = { rxcui: string; name: string; tty?: string };

export async function lookupRxNorm(drugName: string): Promise<RxHit[]> {
  const json = (await getJson(`${RXNAV}/drugs.json?name=${encodeURIComponent(drugName)}`)) as {
    drugGroup?: {
      conceptGroup?: Array<{
        tty?: string;
        conceptProperties?: Array<{ rxcui: string; name: string; tty?: string }>;
      }>;
    };
  };
  const out: RxHit[] = [];
  for (const g of json.drugGroup?.conceptGroup ?? []) {
    for (const c of g.conceptProperties ?? [])
      out.push({ rxcui: c.rxcui, name: c.name, ...(c.tty ? { tty: c.tty } : {}) });
  }
  if (out.length > 0) return out.slice(0, 10);
  // Fallback: approximate (typo-tolerant) match
  const approx = (await getJson(
    `${RXNAV}/approximateTerm.json?term=${encodeURIComponent(drugName)}&maxEntries=5`,
  )) as {
    approximateGroup?: { candidate?: Array<{ rxcui: string; name?: string }> };
  };
  return (approx.approximateGroup?.candidate ?? []).map((c) => ({
    rxcui: c.rxcui,
    name: c.name ?? drugName,
  }));
}
