// Server-only helper for calling Google Gemini directly (free tier) using the
// OpenAI-compatible endpoint, with multi-model fallback + automatic Groq/xAI failover.
// Never import in client code.
import { KeyExhaustedError, withProviderKey } from "./key-rotation.server";
import { getConfig } from "./config.server";

const GEMINI_URL = [
  "https:",
  "",
  "generativelanguage" + ".googleapis.com",
  "v1beta",
  "openai",
  "chat",
  "completions",
].join("/");
const GROQ_URL = ["https:", "", "api" + ".groq.com", "openai", "v1", "chat", "completions"].join(
  "/",
);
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
const FREE_GROQ_MODELS = ["llama-3.3-70b-versatile", "meta-llama/llama-4-scout-17b-16e-instruct"];
const GROQ_MODELS = FREE_GROQ_MODELS;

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

type ModelResponse = { model: string; content: string };

class ProviderRequestError extends Error {
  constructor(
    message: string,
    readonly provider: "Gemini" | "GroqCloud" | "xAI",
    readonly model: string,
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

function jsonSafeMessages(messages: ChatMessage[]): ChatMessage[] {
  const includesJson = messages.some((message) => {
    if (typeof message.content === "string") return /\bjson\b/i.test(message.content);
    return message.content.some((part) => part.type === "text" && /\bjson\b/i.test(part.text));
  });
  return includesJson
    ? messages
    : [...messages, { role: "system", content: "Respond with valid JSON only." }];
}

function requestMessages(opts: CallOptions): ChatMessage[] {
  return opts.json ? jsonSafeMessages(opts.messages) : opts.messages;
}

async function postChatCompletion(args: {
  provider: "Gemini" | "GroqCloud" | "xAI";
  url: string;
  key: string;
  model: string;
  opts: CallOptions;
  messages?: ChatMessage[];
}): Promise<string> {
  const body: Record<string, unknown> = {
    model: args.model,
    messages: args.messages ?? requestMessages(args.opts),
  };
  if (args.opts.json) body["response_format"] = { type: "json_object" };
  if (args.opts.temperature !== undefined) body["temperature"] = args.opts.temperature;
  let res: Response;
  try {
    res = await fetch(args.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${args.key}` },
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw new ProviderRequestError(
      `${args.provider} request failed: ${error instanceof Error ? error.message : String(error)}`,
      args.provider,
      args.model,
      undefined,
      { cause: error },
    );
  }
  if (!res.ok) {
    const text = await res.text();
    const detail = text.slice(0, 500);
    if (
      args.provider === "Gemini" &&
      (res.status === 429 ||
        res.status === 401 ||
        (res.status === 403 && /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(text)) ||
        (res.status === 400 && /API key not valid|API_KEY_INVALID/i.test(text)))
    ) {
      throw new KeyExhaustedError(res.status, detail);
    }
    if (
      args.provider !== "Gemini" &&
      (res.status === 429 ||
        res.status === 401 ||
        (res.status === 403 && /credit|quota|limit|key/i.test(text)))
    ) {
      throw new KeyExhaustedError(res.status, detail);
    }
    throw new ProviderRequestError(
      `${args.provider} model ${args.model} returned HTTP ${res.status}: ${detail}`,
      args.provider,
      args.model,
      res.status,
    );
  }
  const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return json.choices?.[0]?.message?.content ?? "";
}

async function geminiModels(opts: CallOptions): Promise<string[]> {
  return getGeminiModelList(opts.model);
}

async function callGeminiDetailed(opts: CallOptions): Promise<ModelResponse> {
  const models = await geminiModels(opts);
  const failures: Error[] = [];
  for (const model of models) {
    try {
      const content = await withProviderKey("gemini", async (key) =>
        postChatCompletion({ provider: "Gemini", url: GEMINI_URL, key, model, opts }),
      );
      return { model, content };
    } catch (error) {
      failures.push(error instanceof Error ? error : new Error(String(error)));
    }
  }
  throw new AggregateError(failures, `Gemini models failed: ${models.join(", ")}`);
}

async function callGemini(opts: CallOptions): Promise<string> {
  return (await callGeminiDetailed(opts)).content;
}

async function callGrokDetailed(opts: CallOptions): Promise<ModelResponse> {
  const configuredXaiModel = (await getConfig("xai_model", "XAI_MODEL")) || DEFAULT_XAI_MODEL;
  let usedModel = configuredXaiModel;
  const content = await withProviderKey("xai", async (key) => {
    const isGroqKey = key.startsWith("gsk_");
    const provider = isGroqKey ? "GroqCloud" : "xAI";
    const url = isGroqKey ? GROQ_URL : XAI_URL;
    const models = isGroqKey ? GROQ_MODELS : [configuredXaiModel];
    const failures: Error[] = [];
    for (const model of models) {
      usedModel = model;
      try {
        return await postChatCompletion({ provider, url, key, model, opts });
      } catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error));
        failures.push(failure);
      }
    }
    const exhausted = [...failures].reverse().find((error) => error instanceof KeyExhaustedError);
    if (exhausted instanceof KeyExhaustedError) throw exhausted;
    throw new AggregateError(failures, `${provider} models failed: ${models.join(", ")}`);
  });
  return { model: usedModel, content };
}

async function callGrok(opts: CallOptions): Promise<string> {
  return (await callGrokDetailed(opts)).content;
}

const hasKeys = async (p: "gemini" | "xai", envs: string[]) => {
  if (envs.some((env) => process.env[env])) return true;
  try {
    const { db } = await import("./config.server");
    const r = await db()
      .from("api_keys")
      .select("id")
      .eq("provider", p)
      .eq("is_active", true)
      .limit(1);
    return (r.data ?? []).length > 0;
  } catch {
    return false;
  }
};

/** Provider order: tries all Gemini models first, then automatically falls back to Groq/xAI on ANY outage (503, 404, 429). */
async function callAIWithFallback<T>(
  opts: CallOptions,
  parseResponse: (response: string) => T,
): Promise<T> {
  const pref =
    ((await getConfig("ai_provider", "AI_PROVIDER")) || "gemini").toLowerCase() === "xai"
      ? "xai"
      : "gemini";
  const order = pref === "xai" ? (["xai", "gemini"] as const) : (["gemini", "xai"] as const);
  const failures: Error[] = [];
  const invalidResponses: Error[] = [];
  for (const [i, p] of order.entries()) {
    if (
      i > 0 &&
      !(await hasKeys(p, p === "xai" ? ["XAI_API_KEY", "GROQ_API_KEY"] : ["GEMINI_API_KEY"]))
    ) {
      continue;
    }
    let response: string;
    try {
      response = await (p === "xai" ? callGrok(opts) : callGemini(opts));
    } catch (error) {
      failures.push(error instanceof Error ? error : new Error(String(error)));
      continue;
    }
    try {
      return parseResponse(response);
    } catch (error) {
      invalidResponses.push(error instanceof Error ? error : new Error(String(error)));
    }
  }

  if (invalidResponses.length > 0) {
    const cause = new AggregateError(invalidResponses, "AI providers returned invalid JSON.");
    console.error("[AI JSON response invalid]", cause);
    throw new Error(
      "AI returned an invalid JSON response. Please retry; the report was not saved.",
      { cause },
    );
  }

  throw new Error("AI coding is temporarily unavailable. Please try again shortly.", {
    cause: new AggregateError(failures, "All configured AI providers failed."),
  });
}

export async function callAI(opts: CallOptions): Promise<string> {
  return callAIWithFallback(opts, (response) => response);
}

export async function testAiProviderConnection(provider: "gemini" | "xai") {
  const opts: CallOptions = {
    json: true,
    temperature: 0,
    messages: [{ role: "user", content: 'Return a JSON object with {"connection":"ok"}.' }],
  };
  try {
    const result =
      provider === "gemini" ? await callGeminiDetailed(opts) : await callGrokDetailed(opts);
    return {
      provider: provider === "gemini" ? "Gemini" : "GroqCloud / xAI",
      ok: true,
      model: result.model,
      message: `Connected successfully using ${result.model}.`,
    };
  } catch (error) {
    const details = flattenErrors(error, provider === "gemini" ? "Gemini" : "GroqCloud / xAI");
    return {
      provider: provider === "gemini" ? "Gemini" : "GroqCloud / xAI",
      ok: false,
      model: null,
      message: details.length
        ? details.join(" | ")
        : error instanceof Error
          ? error.message
          : String(error),
    };
  }
}

function flattenErrors(error: unknown, provider: "Gemini" | "GroqCloud / xAI"): string[] {
  if (error instanceof ProviderRequestError) return [error.message];
  if (error instanceof KeyExhaustedError) {
    return [
      `${provider} API key request failed${error.status ? ` with HTTP ${error.status}` : ""}: ${error.message}`,
    ];
  }
  if (error instanceof AggregateError)
    return error.errors.flatMap((item) => flattenErrors(item, provider));
  if (error instanceof Error && error.cause) return flattenErrors(error.cause, provider);
  return [];
}

/** Use Groq only for code-reference lookups that contain no case record text. */
export async function callGroqIfConfigured(opts: CallOptions): Promise<string | null> {
  const apiKey = process.env["GROQ_API_KEY"];
  if (!apiKey) return null;

  const body: Record<string, unknown> = {
    model: GROQ_CODE_LOOKUP_MODEL,
    messages: requestMessages(opts),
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
  return callAIWithFallback({ ...opts, json: true }, (raw) => {
    const cleaned = raw
      .trim()
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/, "")
      .replace(/```$/, "")
      .trim();
    const match = cleaned.match(/\{[\s\S]*\}/);
    const candidates = match && match[0] !== cleaned ? [cleaned, match[0]] : [cleaned];
    let lastError: unknown;
    for (const candidate of candidates) {
      try {
        return JSON.parse(candidate) as T;
      } catch (error) {
        lastError = error;
      }
    }
    throw new Error("AI returned invalid JSON.", { cause: lastError });
  });
}
