import { beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ gemini_model: "gemini-2.5-flash" }));

vi.mock("@/lib/config.server", () => ({
  getConfig: async (key: string) => config[key as keyof typeof config] ?? null,
  // Only Gemini and Groq/xAI have saved keys in these tests; K-EXAONE (1st priority in production) has none,
  // so routing starts at Gemini and falls back to Groq exactly as the tests expect.
  db: () => ({
    from: () => ({
      select: () => ({
        eq: (_col: string, provider: string) => ({
          eq: () => ({
            limit: async () => ({ data: provider === "exaone" ? [] : [{ id: "key" }] }),
          }),
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/key-rotation.server", () => ({
  KeyExhaustedError: class KeyExhaustedError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
  withProviderKey: async (provider: string, fn: (key: string) => Promise<unknown>) =>
    fn(provider === "gemini" ? "gemini-test-key" : "gsk_saved_test_key"),
}));

import { callAI, callAIJson, testAiProviderConnection } from "@/lib/ai-gateway.server";

function response(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("AI provider routing and fallback", () => {
  beforeEach(() => {
    config.gemini_model = "gemini-2.5-flash";
    vi.restoreAllMocks();
  });

  it("tries comma-separated Gemini models in order before returning", async () => {
    config.gemini_model = "gemini-3.5-flash-lite, gemini-2.5-flash, gemini-2.0-flash";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(404, { error: "model not found" }))
      .mockResolvedValueOnce(response(200, { choices: [{ message: { content: "ok" } }] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(callAI({ messages: [{ role: "user", content: "hello" }] })).resolves.toBe("ok");

    const firstBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(firstBody.model).toBe("gemini-3.5-flash-lite");
    expect(secondBody.model).toBe("gemini-2.5-flash");
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    );
  });

  it.each([
    ["HTTP 503", () => response(503, { error: "UNAVAILABLE overloaded" })],
    ["HTTP 400", () => response(400, { error: "invalid request" })],
    ["fetch failed", () => Promise.reject(new TypeError("fetch failed"))],
  ])("falls back to Groq when Gemini returns %s", async (_label, firstResponse) => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(firstResponse)
      .mockResolvedValueOnce(response(404, { error: "model not found" }))
      .mockResolvedValueOnce(response(404, { error: "model not found" }))
      .mockResolvedValueOnce(response(404, { error: "model not found" }))
      .mockResolvedValueOnce(response(200, { choices: [{ message: { content: '{"ok":true}' } }] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      callAI({ json: true, messages: [{ role: "user", content: "Return an object" }] }),
    ).resolves.toBe('{"ok":true}');

    expect(fetchMock.mock.calls[4]?.[0]).toBe("https://api.groq.com/openai/v1/chat/completions");
    const groqBody = JSON.parse(String(fetchMock.mock.calls[4]?.[1]?.body));
    expect(groqBody.model).toBe("openai/gpt-oss-120b");
    expect(groqBody.response_format).toEqual({ type: "json_object" });
    expect(JSON.stringify(groqBody.messages)).toMatch(/\bjson\b/i);
  });

  it("tries the configured Groq fallback model when the primary is unavailable", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(response(404, { error: "model not found" })))
      .mockResolvedValueOnce(response(404, { error: "model not found" }))
      .mockResolvedValueOnce(response(404, { error: "model not found" }))
      .mockResolvedValueOnce(response(404, { error: "model not found" }))
      .mockResolvedValueOnce(response(404, { error: "model not found" }))
      .mockResolvedValueOnce(response(404, { error: "model not found" }))
      .mockResolvedValueOnce(response(200, { choices: [{ message: { content: "fallback" } }] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(callAI({ messages: [{ role: "user", content: "hello" }] })).resolves.toBe(
      "fallback",
    );

    const primary = JSON.parse(String(fetchMock.mock.calls[4]?.[1]?.body));
    const fallback = JSON.parse(String(fetchMock.mock.calls[5]?.[1]?.body));
    expect(primary.model).toBe("openai/gpt-oss-120b");
    expect(fallback.model).toBe("openai/gpt-oss-20b");
  });

  it("keeps coding-facing provider failures generic", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(503, { error: "UNAVAILABLE" })));
    await expect(callAI({ messages: [{ role: "user", content: "hello" }] })).rejects.toThrow(
      "AI coding is temporarily unavailable.",
    );
  });

  it("tries the secondary provider if the first returns malformed JSON", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        response(200, { choices: [{ message: { content: '{"ok": true,\n unquoted: true}' } }] }),
      )
      .mockResolvedValueOnce(response(200, { choices: [{ message: { content: '{"ok":true}' } }] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      callAIJson<{ ok: boolean }>({ messages: [{ role: "user", content: "Return JSON" }] }),
    ).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls[0]?.[0]).toContain("generativelanguage.googleapis.com");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("https://api.groq.com/openai/v1/chat/completions");
  });

  it("returns a clean error if every provider returns malformed JSON", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          response(200, { choices: [{ message: { content: '{"ok": true,\n unquoted: true}' } }] }),
        ),
    );

    await expect(
      callAIJson({ messages: [{ role: "user", content: "Return JSON" }] }),
    ).rejects.toThrow("AI returned an invalid JSON response.");
    errorSpy.mockRestore();
  });

  it("shows exact provider HTTP status in admin connection diagnostics", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation(() => Promise.resolve(response(404, { error: "model not found" }))),
    );
    const result = await testAiProviderConnection("gemini");
    expect(result.ok).toBe(false);
    expect(result.message).toContain("HTTP 404");
  });
});
