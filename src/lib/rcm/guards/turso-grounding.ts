// src/lib/rcm/guards/turso-grounding.ts

export interface TursoHttpClient {
  execute: (stmt: { sql: string; args?: Array<string | number | null> }) => Promise<{ rows: Record<string, unknown>[] }>;
}

export function createTursoHttpClient(): TursoHttpClient | null {
  const env = (typeof import.meta !== "undefined" && (import.meta as any).env) || {};
  const rawUrl = process.env.TURSO_DATABASE_URL || env.TURSO_DATABASE_URL || env.VITE_TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN || env.TURSO_AUTH_TOKEN || env.VITE_TURSO_AUTH_TOKEN;
  if (!rawUrl || !authToken) return null;


  const httpUrl = rawUrl.replace(/^libsql:\/\//i, "https://").replace(/\/$/, "") + "/v2/pipeline";

  return {
    async execute({ sql, args = [] }) {
      const res = await fetch(httpUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          requests: [
            {
              type: "execute",
              stmt: {
                sql,
                args: args.map((v) =>
                  v === null
                    ? { type: "null" }
                    : typeof v === "number"
                    ? { type: "integer", value: String(v) }
                    : { type: "text", value: String(v) }
                ),
              },
            },
            { type: "close" },
          ],
        }),
      });

      if (!res.ok) return { rows: [] };
      const data = await res.json();
      const result = data?.results?.[0]?.response?.result;
      if (!result?.cols || !result?.rows) return { rows: [] };

      const cols: string[] = result.cols.map((c: { name: string }) => c.name);
      const rows = result.rows.map((r: Array<{ value?: string | number | null }>) => {
        const obj: Record<string, unknown> = {};
        cols.forEach((col, idx) => {
          obj[col] = r[idx]?.value ?? null;
        });
        return obj;
      });
      return { rows };
    },
  };
}

export interface GroundedIcdCandidate {
  code: string;
  description: string;
}

export interface GroundedCptMeta {
  hcpcs: string;
  description: string;
  work_rvu: number;
  glob_days: string;
  mult_proc: string;
  bilat_surg: string;
}

export async function getGroundedIcdOptions(
  turso: TursoHttpClient,
  sourceNote: string,
  candidateSeeds: string[]
): Promise<GroundedIcdCandidate[]> {
  const note = sourceNote.toLowerCase();
  const seen = new Set<string>();
  const results: GroundedIcdCandidate[] = [];

  for (const seed of candidateSeeds) {
    const clean = seed.trim().toUpperCase();
    const isCode = /^[A-Z]\d{2}/.test(clean);

    const query = isCode
      ? {
          sql: `SELECT code, long_description FROM icd10_codes WHERE code LIKE ? AND is_billable = 1 ORDER BY code ASC`,
          args: [`${clean.slice(0, 3)}%`],
        }
      : {
          sql: `SELECT code, long_description FROM icd10_codes WHERE long_description LIKE ? AND is_billable = 1 LIMIT 20`,
          args: [`%${seed.trim()}%`],
        };

    const res = await turso.execute(query);

    for (const row of res.rows) {
      const code = String(row.code ?? "");
      const desc = String(row.long_description ?? "");
      if (!code || seen.has(code)) continue;

      const descLower = desc.toLowerCase();
      const withMatch = descLower.match(/\bwith\s+([a-z\s]+?)(?:,|$|\bwithout\b)/);
      if (withMatch) {
        const reqCond = withMatch[1].trim();
        if (reqCond && !note.includes(reqCond)) continue;
      }

      seen.add(code);
      results.push({ code, description: desc });
    }
  }

  return results;
}

export async function getCptMetadataFromTurso(
  turso: TursoHttpClient,
  cptCodes: string[]
): Promise<Record<string, GroundedCptMeta>> {
  const map: Record<string, GroundedCptMeta> = {};

  for (const code of cptCodes) {
    const res = await turso.execute({
      sql: `SELECT hcpcs, description, work_rvu, glob_days, mult_proc, bilat_surg FROM cpt_codes WHERE hcpcs = ? AND (mod IS NULL OR mod = '') LIMIT 1`,
      args: [code.trim()],
    });

    if (res.rows.length > 0) {
      const r = res.rows[0];
      map[code] = {
        hcpcs: String(r.hcpcs ?? ""),
        description: String(r.description || ""),
        work_rvu: parseFloat(String(r.work_rvu || "0")) || 0,
        glob_days: String(r.glob_days || ""),
        mult_proc: String(r.mult_proc || ""),
        bilat_surg: String(r.bilat_surg || ""),
      };
    }
  }

  return map;
}
