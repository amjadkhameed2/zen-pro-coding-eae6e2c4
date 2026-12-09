// Server-only: Jina AI live search (s.jina.ai) with key rotation,
// token controls (top 3, snippets only, no images) and a Supabase cache.
import { KeyExhaustedError, withProviderKey } from "./key-rotation.server";
import { db } from "./config.server";

export type SearchHit = { title: string; url: string; snippet: string };
export type SearchScope = "coverage" | "general";

const SITE_FILTER = "site:cms.gov OR site:aapc.com";
const MAX_RESULTS = 3;
const SNIPPET_CHARS = 280;
const CACHE_DAYS = 30;

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function jinaSearch(
  query: string,
  scope: SearchScope = "general",
): Promise<{ results: SearchHit[]; cached: boolean; query: string }> {
  const q = scope === "coverage" ? `${query.trim()} ${SITE_FILTER}` : query.trim();
  const hash = await sha256(q.toLowerCase().replace(/\s+/g, " "));

  // 1. cache
  try {
    const { data } = await db()
      .from("search_cache")
      .select("results, hit_count, expires_at")
      .eq("query_hash", hash)
      .maybeSingle();
    if (data && new Date(data.expires_at).getTime() > Date.now()) {
      await db()
        .from("search_cache")
        .update({ hit_count: (data.hit_count ?? 0) + 1 })
        .eq("query_hash", hash);
      return { results: data.results as SearchHit[], cached: true, query: q };
    }
  } catch {
    /* cache unavailable -> go live */
  }

  // 2. live search with key rotation
  const results = await withProviderKey("jina", async (key) => {
    const res = await fetch(`https://s.jina.ai/${encodeURIComponent(q)}`, {
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
        "X-Retain-Images": "none",
        "X-Respond-With": "no-content", // titles/urls/descriptions only -> far fewer tokens
      },
    });
    if (!res.ok) {
      const text = await res.text();
      if ([401, 402, 403, 429].includes(res.status))
        throw new KeyExhaustedError(res.status, text.slice(0, 200));
      throw new Error(`Jina error ${res.status}: ${text.slice(0, 200)}`);
    }
    const json = (await res.json()) as {
      data?: Array<{ title?: string; url?: string; description?: string; content?: string }>;
    };
    return (json.data ?? []).slice(0, MAX_RESULTS).map((r) => ({
      title: (r.title ?? "").slice(0, 160),
      url: r.url ?? "",
      snippet: (r.description || r.content || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, SNIPPET_CHARS),
    }));
  });

  // 3. write cache (best effort)
  try {
    await db()
      .from("search_cache")
      .upsert({
        query_hash: hash,
        query: q,
        results,
        hit_count: 0,
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + CACHE_DAYS * 86_400_000).toISOString(),
      });
  } catch {
    /* ignore */
  }

  return { results, cached: false, query: q };
}
