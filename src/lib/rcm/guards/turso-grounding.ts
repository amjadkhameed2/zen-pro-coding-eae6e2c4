// src/lib/rcm/guards/turso-grounding.ts
import { createClient } from "@libsql/client"; // Turso client

export interface TursoCodeRow {
  code: string;
  description: string;
}

/**
 * 1. Fetch entire ICD-10 subcategory family from Turso BEFORE LLM picks a code.
 * Example: If candidate is K42.10 or K42.1, fetch ALL K42.% codes from CMS table in Turso
 * so the LLM can compare K42.0, K42.1, and K42.9 side-by-side.
 */
export async function fetchCodeFamilyFromTurso(
  turso: ReturnType<typeof createClient>,
  seedCodeOrKeyword: string
): Promise<TursoCodeRow[]> {
  const clean = seedCodeOrKeyword.trim().toUpperCase();

  // If it looks like an ICD-10 code (e.g. K42.10 or K42.1), pull the 3-char root family (K42%)
  if (/^[A-Z]\d{2}/.test(clean)) {
    const rootCategory = clean.slice(0, 3); // "K42"
    const res = await turso.execute({
      sql: `SELECT code, description FROM icd10_codes WHERE code LIKE ? AND is_billable = 1 ORDER BY code ASC`,
      args: [`${rootCategory}%`],
    });
    return res.rows.map((r) => ({
      code: String(r.code),
      description: String(r.description),
    }));
  }

  // Otherwise search by clinical keyword in Turso
  const res = await turso.execute({
    sql: `SELECT code, description FROM icd10_codes WHERE description LIKE ? AND is_billable = 1 LIMIT 25`,
    args: [`%${seedCodeOrKeyword.trim()}%`],
  });
  return res.rows.map((r) => ({
    code: String(r.code),
    description: String(r.description),
  }));
}

/**
 * 2. Smart CMS Description Filter (Handles "without obstruction or gangrene" logic)
 * Prevents picking a "with complication" code when the medical note does NOT document that complication.
 */
export function rankTursoCandidatesByNote(
  sourceNote: string,
  candidates: TursoCodeRow[]
): TursoCodeRow[] {
  const note = sourceNote.toLowerCase();

  return candidates.filter((item) => {
    const desc = item.description.toLowerCase();

    // Check if CMS description requires "with X" (excluding "without X")
    const withMatch = desc.match(/\bwith\s+([a-z\s]+?)(?:,|$|\bwithout\b)/);
    if (withMatch) {
      const requiredCondition = withMatch[1].trim();
      // Ignore generic phrases like "with mention of"
      if (requiredCondition && !note.includes(requiredCondition)) {
        return false; // Drop code because note does NOT document this complication!
      }
    }
    return true;
  });
}
