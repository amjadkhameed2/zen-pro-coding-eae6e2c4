/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { writeAudit } from "./audit.functions";

async function assertAdmin(supabase: SupabaseClient, userId: string) {
  const { data } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .eq("role", "admin")
    .maybeSingle();
  if (!data) throw new Error("Admin access required");
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tbl = (s: SupabaseClient, n: string) => (s as any).from(n);

/** The browser uploads the .zip straight to the private 'upgrade-packs' bucket, then calls this. */
export const applyUpgradePack = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        storagePath: z
          .string()
          .min(3)
          .max(300)
          .regex(/^[A-Za-z0-9._\-/ ]+$/),
        filename: z.string().min(1).max(200),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    if (data.storagePath.includes("..")) throw new Error("Invalid path");
    const { applyPack } = await import("./rcm/upgrade-packs.server");
    const r = await applyPack(context.supabase, context.userId, data.storagePath, data.filename);
    await writeAudit(
      context.supabase,
      context.userId,
      "upgrade_pack.applied",
      "upgrade_pack",
      r.id ?? null,
      { status: r.status, name: r.manifest?.name, version: r.manifest?.version },
    );
    return {
      id: r.id,
      status: r.status,
      summary: r.summary,
      name: r.manifest?.name ?? data.filename,
      version: r.manifest?.version ?? "?",
    };
  });

export const listUpgradePacks = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await tbl(context.supabase, "upgrade_packs")
      .select(
        "id, name, version, filename, size_bytes, status, kind, summary, error, created_at, applied_at",
      )
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    const { getRules } = await import("./rcm/rules-store.server");
    const rules = await getRules();
    return {
      packs: (data ?? []) as Array<{
        id: string;
        name: string;
        version: string;
        filename: string;
        size_bytes: number;
        status: string;
        kind: string;
        summary: any;
        error: string | null;
        created_at: string;
        applied_at: string | null;
      }>,
      active: {
        rules_version: rules.version,
        excludes1: rules.excludes1.length,
        addons: rules.addons.length,
        prompt_overrides: Object.keys(rules.prompts),
      },
    };
  });

export const rollbackUpgradePack = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { rollbackPack } = await import("./rcm/upgrade-packs.server");
    await rollbackPack(context.supabase, data.id);
    await writeAudit(
      context.supabase,
      context.userId,
      "upgrade_pack.rolled_back",
      "upgrade_pack",
      data.id,
      null,
    );
    return { ok: true };
  });

export const testFreeApis = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { testApis } = await import("./rcm/free-apis.server");
    return testApis();
  });

export const lookupNpi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ npi: z.string().regex(/^\d{10}$/) }).parse(d))
  .handler(async ({ data }) => {
    const { lookupNpi: look } = await import("./rcm/free-apis.server");
    return look(data.npi);
  });

export const lookupDrugNdc = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ term: z.string().trim().min(2).max(80) }).parse(d))
  .handler(async ({ data }) => {
    const { lookupDrug } = await import("./rcm/free-apis.server");
    return lookupDrug(data.term);
  });
