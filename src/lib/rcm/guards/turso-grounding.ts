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
          continue;
        }
      }

      // Exclude "unspecified open wound" options when clinical note specifies "laceration"
      if (descLower.includes("unspecified open wound") && note.includes("laceration")) {
        continue;
      }

      seen.add(code);
      results.push({ code, description: desc });
    }
  }

  return results;
}

/**
 * General Turso ICD-10 Specificity Resolver:
 * Queries `icd10_codes` by category prefix when the AI selects an "unspecified" code
 * despite explicit clinical qualifiers (e.g., laceration vs unspecified wound, laterality, encounter type).
 */
export async function resolveSpecificIcdFromTurso(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  currentCode: string,
  officialDesc: string,
  evidenceContext: string,
): Promise<{ code: string; description: string } | null> {
  if (!turso?.execute) return null;
  const descLower = officialDesc.toLowerCase();
  const ctxLower = evidenceContext.toLowerCase();

  // Only upgrade when the current code is an "unspecified" injury/condition code
  if (!descLower.includes("unspecified")) return null;

  const categoryPrefix = currentCode.trim().toUpperCase().slice(0, 3);
  if (categoryPrefix.length < 3) return null;

  const res = await turso.execute({
    sql: `SELECT code, long_description FROM icd10_codes WHERE code LIKE ? AND is_billable = 1 ORDER BY code ASC`,
    args: [`${categoryPrefix}%`],
  });

  const wantsLaceration = /\blaceration\b/.test(ctxLower) && !/\bforeign\s+body\b/.test(ctxLower);
  const wantsRight = /\bright\b/.test(ctxLower) && !/\bleft\b/.test(ctxLower);
  const wantsLeft = /\bleft\b/.test(ctxLower) && !/\bright\b/.test(ctxLower);
  const wantsInitial = descLower.includes("initial encounter");
  const wantsSubsequent = descLower.includes("subsequent encounter");
  // Anatomical qualifier mapping (e.g., forehead/cheek/chin -> "other part of head")
  const wantsOtherHead = categoryPrefix === "S01" && /\b(forehead|brow|temple|cheek|chin|jaw)\b/.test(ctxLower);

  let best: { code: string; description: string; score: number } | null = null;

  for (const row of res.rows ?? []) {
    const candCode = String(row.code ?? "");
    const candDesc = String(row.long_description ?? "");
    const cLow = candDesc.toLowerCase();
    if (!candCode || candCode === currentCode) continue;

    // Preserve encounter episode (initial vs subsequent)
    if (wantsInitial && !cLow.includes("initial encounter")) continue;
    if (wantsSubsequent && !cLow.includes("subsequent encounter")) continue;

    let score = 0;
    if (wantsLaceration) {
      if (!cLow.includes("laceration without foreign body")) continue;
      score += 10;
    }
    if (wantsRight) {
      if (!cLow.includes("right")) continue;
      score += 5;
    }
    if (wantsLeft) {
      if (!cLow.includes("left")) continue;
      score += 5;
    }
    if (wantsOtherHead && cLow.includes("other part of head")) {
      score += 8;
    }

    if (score > 0 && (!best || score > best.score)) {
      best = { code: candCode, description: candDesc, score };
    }
  }

  return best ? { code: best.code, description: best.description } : null;
}

/**
 * General Turso CPT Descriptor & Numeric Range Matcher:
 * Queries `cpt_codes` by official CMS descriptor keywords + numeric size band (e.g., "2.6 cm to 7.5 cm")
 * so repair complexity, anatomical site, and length bands come directly from the Turso database.
 */
export async function resolveCptByDescriptorAndSize(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  args: {
    requiredKeywords: string[];
    excludedKeywords?: string[];
    sizeCm?: number | null;
  },
): Promise<{ hcpcs: string; description: string; work_rvu: number; glob_days: string } | null> {
  if (!turso?.execute || args.requiredKeywords.length === 0) return null;

  const likeClauses = args.requiredKeywords.map(() => `LOWER(description) LIKE ?`).join(" AND ");
  const likeParams = args.requiredKeywords.map((kw) => `%${kw.toLowerCase()}%`);

  const res = await turso.execute({
    sql: `SELECT hcpcs, description, work_rvu, glob_days FROM cpt_codes
          WHERE ${likeClauses}
            AND (mod IS NULL OR mod = '')
            AND (status_code IS NULL OR status_code NOT IN ('D', 'I'))
          ORDER BY hcpcs ASC`,
    args: likeParams,
  });

  const excluded = (args.excludedKeywords ?? []).map((e) => e.toLowerCase());

  for (const row of res.rows ?? []) {
    const hcpcs = String(row.hcpcs ?? "");
    const desc = String(row.description ?? "");
    const dLow = desc.toLowerCase();

    if (excluded.some((ex) => dLow.includes(ex))) continue;

    if (args.sizeCm !== undefined && args.sizeCm !== null) {
      // Parse CMS range descriptors like "2.5 cm or less", "2.6 cm to 5.0 cm", "over 30.0 cm"
      const lessMatch = /(\d+(?:\.\d+)?)\s*cm\s+or\s+less/i.exec(dLow);
      const rangeMatch = /(\d+(?:\.\d+)?)\s*cm\s+to\s+(\d+(?:\.\d+)?)\s*cm/i.exec(dLow);
      const overMatch = /over\s+(\d+(?:\.\d+)?)\s*cm/i.exec(dLow);

      let fits = false;
      if (lessMatch && args.sizeCm <= parseFloat(lessMatch[1]!)) fits = true;
      else if (rangeMatch && args.sizeCm >= parseFloat(rangeMatch[1]!) && args.sizeCm <= parseFloat(rangeMatch[2]!)) fits = true;
      else if (overMatch && args.sizeCm > parseFloat(overMatch[1]!)) fits = true;

      if (!fits) continue;
    }

    return {
      hcpcs,
      description: desc,
      work_rvu: parseFloat(String(row.work_rvu || "0")) || 0,
      glob_days: String(row.glob_days || ""),
    };
  }

  return null;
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
