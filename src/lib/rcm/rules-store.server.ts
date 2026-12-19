// Server-only: admin-uploaded rule data (Upgrade Packs) with a short in-memory cache.
import { db } from "../config.server";
import { BUILTIN_EXCLUDES1, type Excludes1Rule } from "./icd10-excludes";
import type { AddOnRule } from "./addon-codes";

type Cache = {
  t: number;
  excludes1: Excludes1Rule[];
  addons: AddOnRule[];
  prompts: Record<string, string>;
  version: string;
};
let cache: Cache | null = null;
const TTL = 60_000;

export function invalidateRules() {
  cache = null;
}

export async function getRules(): Promise<Cache> {
  if (cache && Date.now() - cache.t < TTL) return cache;
  const excludes1: Excludes1Rule[] = [...BUILTIN_EXCLUDES1];
  const addons: AddOnRule[] = [];
  const prompts: Record<string, string> = {};
  let version = "builtin";
  try {
    const ex = await db()
      .from("icd10_excludes1")
      .select("code, excludes, note")
      .eq("active", true)
      .limit(200_000);
    for (const r of (ex.data ?? []) as Excludes1Rule[]) excludes1.push(r);
    const rp = await db().from("rule_packs").select("kind, data").eq("active", true);
    for (const r of (rp.data ?? []) as Array<{ kind: string; data: unknown }>) {
      if (r.kind === "addon_codes" && Array.isArray(r.data))
        addons.push(...(r.data as AddOnRule[]));
    }
    const po = await db().from("prompt_overrides").select("key, content").eq("active", true);
    for (const p of (po.data ?? []) as Array<{ key: string; content: string }>)
      prompts[p.key] = p.content;
    const up = await db()
      .from("upgrade_packs")
      .select("version")
      .eq("status", "applied")
      .order("created_at", { ascending: false })
      .limit(1);
    version = (up.data?.[0]?.version as string | undefined) ?? "builtin";
  } catch {
    /* tables not migrated yet -> built-in rules only */
  }
  cache = { t: Date.now(), excludes1, addons, prompts, version };
  return cache;
}
