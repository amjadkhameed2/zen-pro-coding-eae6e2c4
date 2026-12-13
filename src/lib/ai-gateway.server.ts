// Server-only helper for calling Google Gemini directly (free tier) using the
// OpenAI-compatible endpoint, with multi-model fallback + automatic Groq/xAI failover.
// Never import in client code.
import { KeyExhaustedError, withProviderKey } from "./key-rotation.server";
import { getConfig } from "./config.server";

const GEMINI_URL = ["https:", "", "generativelanguage" + ".googleapis.com", "v1beta", "openai", "chat", "completions"].join("/");
const GROQ_URL = ["https:", "", "api" + ".groq.com", "openai", "v1", "chat", "completions"].join("/");
const XAI_URL = ["https:", "", "api" + ".x.ai", "v1", "chat", "completions"].join("/");



const GROQ_CODE_LOOKUP_MODEL = "openai/gpt-oss-120b";
export const DEFAULT_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_XAI_MODEL = "grok-4";

// Free Gemini models tried in order if primary/override model returns 503/404/429
const FREE_GEMINI_FALLBACKS = [
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
];

// Free Groq models (used automatically when key starts with "gsk_")
const FREE_GROQ_MODELS = [
  "llama-3.3-70b-versatile",
  "meta-llama/llama-4-scout-17b-16e-instruct",
];

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content:
    | string
    | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;
};

type CallOptions = {
  model?: string;
  messages: ChatMessage[];
  json?: boolean;
  temperature?: number;
};

function normalizeModel(m?: string): string {
  if (!m) return DEFAULT_MODEL;
  return m.startsWith("google/") ? DEFAULT_MODEL : m;
}

async function getGeminiModelList(optModel?: string): Promise<string[]> {
  const rawOverride = (await getConfig("gemini_model")) || "";
  const overrideList = rawOverride
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const seed = overrideList.length > 0 ? overrideList : [normalizeModel(optModel)];
  const combined = [...seed, ...FREE_GEMINI_FALLBACKS];
  return Array.from(new Set(combined));
}

async function callGemini(opts: CallOptions): Promise<string> {
  const modelsToTry = await getGeminiModelList(opts.model);
  let lastErr: unknown = null;

  for (const model of modelsToTry) {
    try {
      const body: Record<string, unknown> = { model, messages: opts.messages };
      if (opts.json) body["response_format"] = { type: "json_object" };
      if (opts.temperature !== undefined) body["temperature"] = opts.temperature;

      return await withProviderKey("gemini", async (key) => {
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
          throw new Error(`Gemini (${model}) error ${res.status}: ${text.slice(0, 300)}`);
        }
        const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        return json.choices?.[0]?.message?.content ?? "";
      });
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : "";
      // Try next Gemini model if 503 (overloaded), 404 (deprecated model), or 429 (rate-limit)
      if (/503|404|429|UNAVAILABLE|overloaded|not found|high demand/i.test(msg)) {
        continue;
      }
      throw err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error("All Gemini models unavailable");
}

async function callGrok(opts: CallOptions): Promise<string> {
  const configuredXaiModel = await getConfig("xai_model", "XAI_MODEL");

  return withProviderKey("xai", async (key) => {
    const isGroqKey = key.trim().startsWith("gsk_");
    const endpoint = isGroqKey ? GROQ_URL : XAI_URL;
    const modelsToTry = isGroqKey
      ? FREE_GROQ_MODELS
      : [configuredXaiModel || DEFAULT_XAI_MODEL];

    let lastErr: unknown = null;

    for (const model of modelsToTry) {
      try {
                const safeMessages =
          opts.json && !JSON.stringify(opts.messages).toLowerCase().includes("json")
            ? [{ role: "system" as const, content: "Respond strictly in valid JSON format." }, ...opts.messages]
            : opts.messages;

        const body: Record<string, unknown> = { model, messages: safeMessages };
        if (opts.json) body["response_format"] = { type: "json_object" };
        if (opts.temperature !== undefined) body["temperature"] = opts.temperature;


        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const text = await res.text();
          if (res.status === 429 || res.status === 401 || (res.status === 403 && /credit|quota|limit|key/i.test(text))) {
            throw new KeyExhaustedError(res.status, text.slice(0, 200));
          }
          throw new Error(`${isGroqKey ? "Groq" : "xAI"} (${model}) error ${res.status}: ${text.slice(0, 300)}`);
        }
        const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        return json.choices?.[0]?.message?.content ?? "";
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : "";
        if (/503|404|429|overloaded|decommissioned/i.test(msg)) continue;
        throw err;
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error("Grok/Groq provider unavailable");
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

/** Provider order: tries all Gemini models first, then automatically falls back to Groq/xAI on ANY outage (503, 404, 429). */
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
      const msg = e instanceof Error ? e.message : "";
      // Fall back to secondary provider on 503, 404, 429, quota, network, or key errors
      if (!/No active|rate-limited or invalid|API keys are|503|404|405|429|UNAVAILABLE|high demand|fetch failed|timeout/i.test(msg)) {
        throw e;
      }
    }
  }

  console.error("[AI Fallback Exhausted]:", firstErr);
  throw new Error("Something wrong happened, please contact admin.");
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
