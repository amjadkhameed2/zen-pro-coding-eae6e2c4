// Server-only helper for calling Google Gemini directly (free tier) using the
// OpenAI-compatible endpoint, with admin-managed multi-key rotation.
// Same exports as the old Lovable-gateway helper, so callers are unchanged.
// Never import in client code.
import { KeyExhaustedError, withProviderKey } from "./key-rotation.server";
import { getConfig } from "./config.server";

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_CODE_LOOKUP_MODEL = "openai/gpt-oss-120b";
export const DEFAULT_MODEL = "gemini-2.5-flash";

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content:
    | string
    | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;
};

type CallOptions = {
  model?: string; // legacy "google/..." names are normalized
  messages: ChatMessage[];
  json?: boolean;
  temperature?: number;
};

function normalizeModel(m?: string): string {
  if (!m) return DEFAULT_MODEL;
  // Callers still pass "google/gemini-3-flash-preview" from the Lovable era.
  return m.startsWith("google/") ? DEFAULT_MODEL : m;
}

const XAI_URL = "https://api.x.ai/v1/chat/completions";
export const DEFAULT_XAI_MODEL = "grok-4";

async function callGemini(opts: CallOptions): Promise<string> {
  const model = (await getConfig("gemini_model")) || normalizeModel(opts.model);
  const body: Record<string, unknown> = { model, messages: opts.messages };
  if (opts.json) body["response_format"] = { type: "json_object" };
  if (opts.temperature !== undefined) body["temperature"] = opts.temperature;

  return withProviderKey("gemini", async (key) => {
    const res = await fetch(GEMINI_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text();
      const quota = /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(text);
      if (
        res.status === 429 ||
        (res.status === 403 && quota) ||
        res.status === 401 ||
        (res.status === 400 && /API key not valid|API_KEY_INVALID/i.test(text))
      ) {
        throw new KeyExhaustedError(res.status, text.slice(0, 200));
      }
      throw new Error(`Gemini error ${res.status}: ${text.slice(0, 300)}`);
    }
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return json.choices?.[0]?.message?.content ?? "";
  });
}

async function callGrok(opts: CallOptions): Promise<string> {
  const model = (await getConfig("xai_model", "XAI_MODEL")) || DEFAULT_XAI_MODEL;
  const body: Record<string, unknown> = { model, messages: opts.messages };
  if (opts.json) body["response_format"] = { type: "json_object" };
  if (opts.temperature !== undefined) body["temperature"] = opts.temperature;
  return withProviderKey("xai", async (key) => {
    const res = await fetch(XAI_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text();
      if (res.status === 429 || res.status === 401 || (res.status === 403 && /credit|quota|limit|key/i.test(text)))
        throw new KeyExhaustedError(res.status, text.slice(0, 200));
      throw new Error(`xAI Grok error ${res.status}: ${text.slice(0, 300)}`);
    }
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return json.choices?.[0]?.message?.content ?? "";
  });
}

const hasKeys = async (p: "gemini" | "xai", env: string) => {
  if (process.env[env]) return true;
  try {
    const { db } = await import("./config.server");
    const r = await db().from("api_keys").select("id").eq("provider", p).eq("is_active", true).limit(1);
    return (r.data ?? []).length > 0;
  } catch {
    return false;
  }
};

/** Provider order: AI_PROVIDER (gemini | xai, default gemini) first, the other one as automatic fallback when it has keys. */
export async function callAI(opts: CallOptions): Promise<string> {
  const pref = ((await getConfig("ai_provider", "AI_PROVIDER")) || "gemini").toLowerCase() === "xai" ? "xai" : "gemini";
  const order = pref === "xai" ? (["xai", "gemini"] as const) : (["gemini", "xai"] as const);
  let firstErr: unknown = null;
  for (const [i, p] of order.entries()) {
    if (i > 0 && !(await hasKeys(p, p === "xai" ? "XAI_API_KEY" : "GEMINI_API_KEY"))) break;
    try {
      return await (p === "xai" ? callGrok(opts) : callGemini(opts));
    } catch (e) {
      firstErr ??= e;
      // Only fall back on key/quota/availability problems, never on bad requests we'd repeat.
      const msg = e instanceof Error ? e.message : "";
      if (!/No active|rate-limited or invalid|API keys are/i.test(msg)) throw e;
    }
  }
  throw firstErr instanceof Error ? firstErr : new Error("No AI provider available");
}

/** Use Groq only for code-reference lookups that contain no case record text. */
export async function callGroqIfConfigured(opts: CallOptions): Promise<string | null> {
  const apiKey = process.env["GROQ_API_KEY"];
  if (!apiKey) return null;

  const body: Record<string, unknown> = {
    model: GROQ_CODE_LOOKUP_MODEL,
    messages: opts.messages,
  };
  if (opts.json) body["response_format"] = { type: "json_object" };
  if (opts.temperature !== undefined) body["temperature"] = opts.temperature;

  const res = await fetch(GROQ_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    if (res.status === 401) throw new Error("GroqCloud rejected the configured API key.");
    if (res.status === 429) throw new Error("GroqCloud is rate-limited; try again shortly.");
    throw new Error(`GroqCloud request failed (${res.status}).`);
  }

  const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return json.choices?.[0]?.message?.content ?? "";
}

export async function callAIJson<T>(opts: Omit<CallOptions, "json">): Promise<T> {
  const raw = await callAI({ ...opts, json: true });
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/, "")
    .replace(/```$/, "")
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]) as T;
    throw new Error("AI returned non-JSON response");
  }
}
