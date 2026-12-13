import { beforeEach, describe, expect, it, vi } from "vitest";

type KeyRow = {
  id: string;
  provider: string;
  api_key: string;
  label: string;
  is_active: boolean;
  priority: number;
  usage_count: number;
  cooldown_until: string | null;
  last_used_at: string | null;
  last_error?: string | null;
};
const rows: KeyRow[] = [];

// Minimal in-memory stand-in for the supabase query builder used by key-rotation.server.ts
vi.mock("@/lib/config.server", () => {
  const builder = (table: string) => {
    const filters: Array<(r: KeyRow) => boolean> = [];
    let patch: Partial<KeyRow> | null = null;
    const api = {
      select: () => api,
      update: (p: Partial<KeyRow>) => ((patch = p), api),
      eq: (col: string, val: unknown) => (filters.push((r) => (r as never)[col] === val), api),
      or: () => api,
      order: () => api,
      maybeSingle: async () => ({ data: rows.find((r) => filters.every((f) => f(r))) ?? null }),
      then: (resolve: (v: unknown) => void) => {
        const hit = rows.filter((r) => filters.every((f) => f(r)));
        if (patch) hit.forEach((r) => Object.assign(r, patch));
        resolve({
          data: hit
            .filter((r) => !r.cooldown_until || new Date(r.cooldown_until) < new Date())
            .sort((a, b) => a.priority - b.priority),
        });
      },
    };
    void table;
    return api;
  };
  return { db: () => ({ from: builder }) };
});

import { KeyExhaustedError, withProviderKey } from "@/lib/key-rotation.server";

const mk = (id: string, priority: number): KeyRow => ({
  id,
  provider: "gemini",
  api_key: `key-${id}`,
  label: id,
  is_active: true,
  priority,
  usage_count: 0,
  cooldown_until: null,
  last_used_at: null,
});

describe("withProviderKey", () => {
  beforeEach(() => {
    rows.length = 0;
    rows.push(mk("a", 0), mk("b", 1));
  });

  it("rotates to the next key on 429 and cools the exhausted key down", async () => {
    const used: string[] = [];
    const out = await withProviderKey("gemini", async (key) => {
      used.push(key);
      if (key === "key-a") throw new KeyExhaustedError(429, "RESOURCE_EXHAUSTED");
      return "ok";
    });
    expect(out).toBe("ok");
    expect(used).toEqual(["key-a", "key-b"]);
    expect(rows.find((r) => r.id === "a")?.cooldown_until).not.toBeNull();
    expect(rows.find((r) => r.id === "b")?.cooldown_until).toBeNull();
  });

  it("does not rotate on ordinary errors", async () => {
    const used: string[] = [];
    await expect(
      withProviderKey("gemini", async (key) => {
        used.push(key);
        throw new Error("bad request");
      }),
    ).rejects.toThrow("bad request");
    expect(used).toEqual(["key-a"]);
  });

  it("fails clearly when every key is exhausted", async () => {
    await expect(
      withProviderKey("gemini", async () => {
        throw new KeyExhaustedError(429, "quota");
      }),
    ).rejects.toThrow(/All gemini API keys/);
  });

  it("uses a saved GroqCloud gsk key from the xai provider pool", async () => {
    rows.length = 0;
    rows.push({ ...mk("groq", 0), provider: "xai", api_key: "gsk_saved_key" });
    await expect(withProviderKey("xai", async (key) => key)).resolves.toBe("gsk_saved_key");
  });
});
