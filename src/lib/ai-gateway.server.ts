// Server-only helper for calling K-EXAONE (1st priority) with automatic Gemini & Groq/xAI failover.
// Never import in client code.
import { KeyExhaustedError, withProviderKey } from "./key-rotation.server";
import { getConfig } from "./config.server";

const EXAONE_URL = ["https:", "", "api.exaone.ai", "v1", "chat", "completions"].join("/");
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
export const DEFAULT_EXAONE_MODEL = "k-exaone";
export const DEFAULT_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_XAI_MODEL = "grok-4";

const FREE_GEMINI_FALLBACKS = [
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
];

const FREE_GROQ_MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"];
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
  max_tokens?: number;
  reasoning_effort?: "low" | "high" | "max";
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
    readonly provider: "K-EXAONE" | "Gemini" | "GroqCloud" | "xAI",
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

// K-EXAONE is text-only; flatten any multimodal array content to plain text so full context is preserved
function normalizeExaoneMessages(
  messages: ChatMessage[],
): Array<{ role: string; content: string }> {
  return messages.map((m) => ({
    role: m.role,
    content:
      typeof m.content === "string"
        ? m.content
        : m.content
            .filter((part): part is { type: "text"; text: string } => part.type === "text")
            .map((part) => part.text)
            .join("\n"),
  }));
}

async function postChatCompletion(args: {
  provider: "K-EXAONE" | "Gemini" | "GroqCloud" | "xAI";
  url: string;
  key: string;
  model: string;
  opts: CallOptions;
  messages?: ChatMessage[];
}): Promise<string> {
  const isExaone = args.provider === "K-EXAONE";
  const preparedMessages = args.messages ?? requestMessages(args.opts);

  const body: Record<string, unknown> = {
    model: args.model,
    messages: isExaone ? normalizeExaoneMessages(preparedMessages) : preparedMessages,
  };

  if (isExaone) {
    body["stream"] = false;
    body["max_tokens"] = args.opts.max_tokens ?? 4096;
    body["temperature"] = args.opts.temperature ?? 1.0;
    body["top_p"] = 0.95;
    body["reasoning_effort"] = args.opts.reasoning_effort ?? "low";
  } else {
    if (args.opts.json) body["response_format"] = { type: "json_object" };
    if (args.opts.temperature !== undefined) body["temperature"] = args.opts.temperature;
  }

  let res: Response;
  try {
    res = await fetch(args.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${args.key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(isExaone ? 22_000 : 30_000),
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
        (res.status === 403 && /credit|quota|limit|key|unauthorized/i.test(text)))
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
  return (json.choices?.[0]?.message?.content ?? "").trim();
}

async function callExaoneDetailed(opts: CallOptions): Promise<ModelResponse> {
  const model = (await getConfig("exaone_model", "EXAONE_MODEL")) || DEFAULT_EXAONE_MODEL;
  const content = await withProviderKey("exaone", async (key) =>
    postChatCompletion({ provider: "K-EXAONE", url: EXAONE_URL, key, model, opts }),
  );
  return { model, content };
}

async function callExaone(opts: CallOptions): Promise<string> {
  return (await callExaoneDetailed(opts)).content;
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

const hasKeys = async (p: "exaone" | "gemini" | "xai", envs: string[]) => {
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

/** Provider order: K-EXAONE is 1st priority with full context, then falls back to Gemini -> Groq/xAI. */
async function callAIWithFallback<T>(
  opts: CallOptions,
  parseResponse: (response: string) => T,
): Promise<T> {
  const order = ["exaone", "gemini", "xai"] as const;
  const failures: Error[] = [];
  const invalidResponses: Error[] = [];

  for (const p of order) {
    const envList =
      p === "exaone"
        ? ["EXAONE_API_KEY"]
        : p === "xai"
          ? ["XAI_API_KEY", "GROQ_API_KEY"]
          : ["GEMINI_API_KEY"];

    if (!(await hasKeys(p, envList))) {
      continue;
    }

    let response: string;
    try {
      if (p === "exaone") response = await callExaone(opts);
      else if (p === "xai") response = await callGrok(opts);
      else response = await callGemini(opts);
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

export async function testAiProviderConnection(provider: "exaone" | "gemini" | "xai") {
  const label =
    provider === "exaone" ? "K-EXAONE" : provider === "gemini" ? "Gemini" : "GroqCloud / xAI";

  const opts: CallOptions = {
    json: true,
    temperature: provider === "exaone" ? 1.0 : 0,
    max_tokens: 256,
    reasoning_effort: "low",
    messages: [{ role: "user", content: 'Return a JSON object with {"connection":"ok"}.' }],
  };

  try {
    const result =
      provider === "exaone"
        ? await callExaoneDetailed(opts)
        : provider === "gemini"
          ? await callGeminiDetailed(opts)
          : await callGrokDetailed(opts);
    return {
      provider: label,
      ok: true,
      model: result.model,
      message: `Connected successfully using ${result.model}.`,
    };
  } catch (error) {
    const details = flattenErrors(error, label);
    return {
      provider: label,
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

function flattenErrors(
  error: unknown,
  provider: "K-EXAONE" | "Gemini" | "GroqCloud / xAI",
): string[] {
  if (error instanceof ProviderRequestError) return [error.message];
  if (error instanceof KeyExhaustedError) {
    return [
      `${provider} API key request failed${error.status ? ` with HTTP \${error.status}` : ""}: ${error.message}`,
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
    const matchedJson = match?.[0];
    const candidates = matchedJson && matchedJson !== cleaned ? [cleaned, matchedJson] : [cleaned];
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
