import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { writeAudit } from "./audit.functions";
import { testAiProviderConnection } from "./ai-gateway.server";

// Admin-only. All writes go through the caller's own client, so the RLS
// policies (has_role admin) are the real enforcement; this check just gives a
// clean error message.
async function assertAdmin(supabase: SupabaseClient, userId: string) {
  const { data } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .eq("role", "admin")
    .maybeSingle();
  if (!data) throw new Error("Admin access required");
}

const mask = (k: string) => (k.length <= 8 ? "••••" : `${k.slice(0, 4)}••••${k.slice(-4)}`);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tbl = (s: SupabaseClient, name: string) => (s as any).from(name);

const provider = z.enum(["exaone", "gemini", "jina", "umls", "openfda", "xai"]);

export const listApiKeys = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await tbl(context.supabase, "api_keys")
      .select(
        "id, provider, label, api_key, is_active, priority, usage_count, fail_count, last_error, last_used_at, cooldown_until, created_at",
      )
      .order("provider")
      .order("priority");
    if (error) throw new Error(error.message);
    return ((data ?? []) as Array<Record<string, unknown>>).map((k) => ({
      ...k,
      api_key: undefined,
      masked_key: mask(String(k["api_key"])),
    })) as unknown as Array<{
      id: string;
      provider: "exaone" | "gemini" | "jina" | "umls" | "openfda" | "xai";
      label: string;
      masked_key: string;
      is_active: boolean;
      priority: number;
      usage_count: number;
      fail_count: number;
      last_error: string | null;
      last_used_at: string | null;
      cooldown_until: string | null;
      created_at: string;
    }>;
  });

export const saveApiKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        provider,
        label: z.string().trim().min(1).max(80),
        api_key: z.string().trim().min(8).max(300).optional(), // omit on edit to keep existing
        priority: z.number().int().min(0).max(1000).default(0),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    if (data.id) {
      const patch: Record<string, unknown> = {
        label: data.label,
        priority: data.priority,
        provider: data.provider,
      };
      if (data.api_key) {
        patch["api_key"] = data.api_key;
        patch["cooldown_until"] = null;
        patch["last_error"] = null;
      }
      const { error } = await tbl(context.supabase, "api_keys").update(patch).eq("id", data.id);
      if (error) throw new Error(error.message);
    } else {
      if (!data.api_key) throw new Error("API key is required");
      const { error } = await tbl(context.supabase, "api_keys").insert({
        provider: data.provider,
        label: data.label,
        api_key: data.api_key,
        priority: data.priority,
        created_by: context.userId,
      });
      if (error) throw new Error(error.message);
    }
    await writeAudit(
      context.supabase,
      context.userId,
      data.id ? "apikey.updated" : "apikey.created",
      "api_key",
      data.id ?? null,
      { provider: data.provider, label: data.label },
    );
    return { ok: true };
  });

export const setApiKeyActive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), is_active: z.boolean() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const patch: Record<string, unknown> = { is_active: data.is_active };
    if (data.is_active) patch["cooldown_until"] = null; // re-enabling clears cooldown
    const { error } = await tbl(context.supabase, "api_keys").update(patch).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteApiKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { error } = await tbl(context.supabase, "api_keys").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    await writeAudit(context.supabase, context.userId, "apikey.deleted", "api_key", data.id, null);
    return { ok: true };
  });

// ---- Integrations config (Turso + model) ----
const CONFIG_KEYS = {
  turso_database_url: false,
  turso_auth_token: true,
  gemini_model: false,
  coverage_default_state: false,
} as const;

export const getIntegrationConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data } = await tbl(context.supabase, "system_config").select("key, value");
    const map = new Map<string, string>(
      ((data ?? []) as Array<{ key: string; value: string }>).map((r) => [r.key, r.value]),
    );
    return {
      turso_database_url: map.get("turso_database_url") ?? "",
      turso_token_set: !!map.get("turso_auth_token"),
      gemini_model: map.get("gemini_model") ?? "",
      coverage_default_state: map.get("coverage_default_state") ?? "",
      env_turso_url: !!process.env["TURSO_DATABASE_URL"],
      env_turso_token: !!process.env["TURSO_AUTH_TOKEN"],
    };
  });

export const saveIntegrationConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        turso_database_url: z.string().trim().max(300).optional(),
        turso_auth_token: z.string().trim().max(2000).optional(), // empty/undefined = keep existing
        clear_turso_token: z.boolean().optional(),
        gemini_model: z.string().trim().max(80).optional(),
        coverage_default_state: z.string().trim().max(2).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const rows: Array<{
      key: string;
      value: string | null;
      is_secret: boolean;
      updated_by: string;
      updated_at: string;
    }> = [];
    const now = new Date().toISOString();
    const push = (key: keyof typeof CONFIG_KEYS, value: string | null) =>
      rows.push({
        key,
        value,
        is_secret: CONFIG_KEYS[key],
        updated_by: context.userId,
        updated_at: now,
      });
    if (data.turso_database_url !== undefined) {
      const u = data.turso_database_url;
      if (u && !/^(libsql|https|wss|ws|http):\/\//.test(u))
        throw new Error("Turso URL must start with libsql:// or https://");
      push("turso_database_url", u || null);
    }
    if (data.clear_turso_token) push("turso_auth_token", null);
    else if (data.turso_auth_token) push("turso_auth_token", data.turso_auth_token);
    if (data.gemini_model !== undefined) push("gemini_model", data.gemini_model || null);
    if (data.coverage_default_state !== undefined)
      push(
        "coverage_default_state",
        data.coverage_default_state ? data.coverage_default_state.toUpperCase() : null,
      );
    if (rows.length > 0) {
      const { error } = await tbl(context.supabase, "system_config").upsert(rows);
      if (error) throw new Error(error.message);
    }
    await writeAudit(context.supabase, context.userId, "config.updated", "system_config", null, {
      keys: rows.map((r) => r.key),
    });
    return { ok: true };
  });

export const testTursoConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { invalidateConfig } = await import("./config.server");
    invalidateConfig();
    const { testTurso } = await import("./turso.server");
    return testTurso();
  });

export const testAiConnections = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const [exaone, gemini, grok] = await Promise.all([
      testAiProviderConnection("exaone"),
      testAiProviderConnection("gemini"),
      testAiProviderConnection("xai"),
    ]);
    return [exaone, gemini, grok];
  });

/** Lets any signed-in user's UI know whether CMS checks are live (no secrets returned). */
export const getIntegrationStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const { getConfig } = await import("./config.server");
    const url = await getConfig("turso_database_url", "TURSO_DATABASE_URL");
    return { turso_configured: !!url };
  });
