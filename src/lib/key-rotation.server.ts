// Server-only: multi-key rotation for free-tier providers (K-EXAONE, Gemini, Jina).
// Tries active keys in priority order (least-recently-used first inside a
// priority). On 429 / quota errors the key is put on cooldown and the next
// key is tried automatically.
import { db } from "./config.server";

export type Provider = "exaone" | "gemini" | "jina" | "umls" | "openfda" | "xai";

export class KeyExhaustedError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type KeyRow = { id: string; api_key: string; label: string };

const ENV_FALLBACK: Record<Provider, string[]> = {
  exaone: ["EXAONE_API_KEY"],
  gemini: ["GEMINI_API_KEY"],
  jina: ["JINA_API_KEY"],
  umls: ["UMLS_API_KEY"],
  openfda: ["OPENFDA_API_KEY"],
  xai: ["XAI_API_KEY", "GROQ_API_KEY"],
};
const PROVIDER_LABEL: Record<Provider, string> = {
  exaone: "K-EXAONE",
  gemini: "Gemini",
  jina: "Jina",
  umls: "UMLS (NLM)",
  openfda: "openFDA",
  xai: "xAI Grok",
};
const COOLDOWN_429_MS = 2 * 60_000; // per-minute free-tier limit
const COOLDOWN_QUOTA_MS = 60 * 60_000; // daily quota / bad key

async function loadKeys(provider: Provider): Promise<KeyRow[]> {
  const nowIso = new Date().toISOString();
  try {
    const { data } = await db()
      .from("api_keys")
      .select("id, api_key, label, cooldown_until")
      .eq("provider", provider)
      .eq("is_active", true)
      .or(`cooldown_until.is.null,cooldown_until.lt.${nowIso}`)
      .order("priority", { ascending: true })
      .order("last_used_at", { ascending: true, nullsFirst: true });
    return (data ?? []) as KeyRow[];
  } catch {
    return [];
  }
}

async function mark(id: string, patch: Record<string, unknown>) {
  try {
    await db().from("api_keys").update(patch).eq("id", id);
  } catch {
    /* bookkeeping is best-effort */
  }
}

/** Run `fn` with a key; rotate to the next key on rate-limit/quota errors. */
export async function withProviderKey<T>(
  provider: Provider,
  fn: (key: string) => Promise<T>,
): Promise<T> {
  const keys = await loadKeys(provider);
  const envKeys = ENV_FALLBACK[provider]
    .map((name) => ({ name, key: process.env[name] }))
    .filter((entry): entry is { name: string; key: string } => !!entry.key);
  const candidates: Array<{ id: string | null; key: string; label: string }> = [
    ...keys.map((k) => ({ id: k.id, key: k.api_key, label: k.label })),
    ...envKeys.map(({ name, key }) => ({ id: null, key, label: `env:${name}` })),
  ];
  if (candidates.length === 0) {
    throw new Error(`No active ${PROVIDER_LABEL[provider]} API key. Add one in Admin → API Keys.`);
  }

  let lastErr: KeyExhaustedError | null = null;
  for (const c of candidates) {
    try {
      const out = await fn(c.key);
      if (c.id) {
        await mark(c.id, {
          last_used_at: new Date().toISOString(),
          last_error: null,
          fail_count: 0,
        });
        // usage counter (non-atomic is fine for a free-tier counter)
        try {
          const { data } = await db()
            .from("api_keys")
            .select("usage_count")
            .eq("id", c.id)
            .maybeSingle();
          await mark(c.id, { usage_count: Number(data?.usage_count ?? 0) + 1 });
        } catch {
          /* ignore */
        }
      }
      return out;
    } catch (e) {
      if (e instanceof KeyExhaustedError) {
        lastErr = e;
        if (c.id) {
          const ms = e.status === 429 ? COOLDOWN_429_MS : COOLDOWN_QUOTA_MS;
          await mark(c.id, {
            last_error: `${e.status}: ${e.message}`.slice(0, 300),
            cooldown_until: new Date(Date.now() + ms).toISOString(),
            last_used_at: new Date().toISOString(),
          });
        }
        continue; // rotate to next key
      }
      throw e; // non-key errors (bad request, network) are not retried with another key
    }
  }
  throw new KeyExhaustedError(
    lastErr?.status ?? 0,
    `All ${provider} API keys are rate-limited or invalid${
      lastErr?.status ? ` (HTTP ${lastErr.status})` : ""
    } (${lastErr?.message ?? "no details"}). Add more keys in Admin → API Keys or retry shortly.`,
  );
}
