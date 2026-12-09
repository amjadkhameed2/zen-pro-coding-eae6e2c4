// Server-only: runtime settings stored in Supabase `system_config`,
// with fallback to environment variables. Never import from client code.
import { supabaseAdmin } from "@/integrations/supabase/client.server";

// Supabase generated types don't know the new tables until Lovable regenerates
// types.ts, so we go through an untyped handle.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const db = () => supabaseAdmin as any;

const cache = new Map<string, { v: string | null; t: number }>();
const TTL_MS = 30_000;

export async function getConfig(key: string, envFallback?: string): Promise<string | null> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL_MS)
    return hit.v ?? (envFallback ? (process.env[envFallback] ?? null) : null);
  let value: string | null = null;
  try {
    const { data } = await db().from("system_config").select("value").eq("key", key).maybeSingle();
    value = (data?.value as string | null) || null;
  } catch {
    value = null; // table missing / DB hiccup -> fall back to env
  }
  cache.set(key, { v: value, t: Date.now() });
  if (value) return value;
  return envFallback ? (process.env[envFallback] ?? null) : null;
}

export function invalidateConfig(key?: string) {
  if (key) cache.delete(key);
  else cache.clear();
}
