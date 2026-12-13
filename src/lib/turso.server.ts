// Server-only: Turso (libSQL) access for CMS reference tables.
// Credentials: Admin panel (system_config) first, then env vars.
// Everything degrades gracefully when Turso isn't configured yet.
import { createClient, type Client } from "@libsql/client/web";
import { getConfig } from "./config.server";

let cached: { key: string; client: Client } | null = null;

export async function getTurso(): Promise<Client | null> {
  const url = await getConfig("turso_database_url", "TURSO_DATABASE_URL");
  const token = await getConfig("turso_auth_token", "TURSO_AUTH_TOKEN");
  if (!url) return null;
  const key = `${url}|${token ?? ""}`;
  if (cached?.key === key) return cached.client;
  // @libsql/client/web speaks HTTP/WebSocket only: use https:// (libsql:// is auto-mapped).
  const client = createClient({ url, ...(token ? { authToken: token } : {}) });
  cached = { key, client };
  return client;
}

export async function testTurso(): Promise<{
  ok: boolean;
  message: string;
  tables?: Record<string, number | null>;
}> {
  const c = await getTurso();
  if (!c) return { ok: false, message: "Turso credentials not set." };
  try {
    const tables: Record<string, number | null> = {};
    const failures: string[] = [];
    for (const t of ["cpt_codes", "ncci_ptp_edits", "ncci_mue_limits", "hcpcs_codes"]) {
      try {
        const r = await c.execute(`SELECT COUNT(*) AS n FROM ${t}`);
        tables[t] = Number(r.rows[0]?.["n"] ?? 0);
      } catch (error) {
        tables[t] = null;
        failures.push(`${t}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (Object.values(tables).every((count) => count === null)) {
      return {
        ok: false,
        message: failures[0] ?? "Turso did not return any CMS tables.",
        tables,
      };
    }
    return {
      ok: true,
      message: failures.length
        ? `Connected with table errors: ${failures.join("; ")}`
        : "Connected.",
      tables,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
