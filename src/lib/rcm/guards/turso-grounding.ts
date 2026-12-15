// src/lib/rcm/guards/turso-grounding.ts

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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  sourceNote: string,
  candidateSeeds: string[]
): Promise<GroundedIcdCandidate[]> {
  if (!turso?.execute) return [];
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

    for (const row of res.rows ?? []) {
      const code = String(row.code ?? "");
      const desc = String(row.long_description ?? "");
      if (!code || seen.has(code)) continue;

         const descLower = desc.toLowerCase();
    const withMatch = descLower.match(/\bwith\s+([^;]+?)(?:\bwithout\b|$)/);
    if (withMatch) {
      const requiredItems = (withMatch[1] ?? "")
        .split(/,|\band\b/)
        .map((s) => s.trim())
        .filter((s) => s.length > 2 && !s.startsWith("mention"));

      const missingOrNegated = requiredItems.some((cond) => {
        const isNegated =
          note.includes(`without ${cond}`) ||
          note.includes(`no ${cond}`) ||
          (note.includes("without") && note.includes(`or ${cond}`));
        return !note.includes(cond) || isNegated;
      });

      if (missingOrNegated) {
        continue; // Drop code if ANY required complication is missing or negated in note
      }
    }


      seen.add(code);
      results.push({ code, description: desc });
    }
  }

  return results;
}

export async function getCptMetadataFromTurso(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  cptCodes: string[]
): Promise<Record<string, GroundedCptMeta>> {
  const map: Record<string, GroundedCptMeta> = {};
  if (!turso?.execute) return map;

  for (const code of cptCodes) {
    const res = await turso.execute({
      sql: `SELECT hcpcs, description, work_rvu, glob_days, mult_proc, bilat_surg FROM cpt_codes WHERE hcpcs = ? AND (mod IS NULL OR mod = '') LIMIT 1`,
      args: [code.trim()],
    });

    if ((res.rows ?? []).length > 0) {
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
