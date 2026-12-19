// Server-only: paid/denied learning memory (composite encounter key, versioned).
import type { SupabaseClient } from "@supabase/supabase-js";
import { db } from "../config.server";
import {
  ageBandOf,
  buildMemoryKeys,
  codeYearsForDos,
  genderOf,
  gradeMemory,
  inferPlanType,
  validUntilFor,
  type MemoryKeyParts,
  type MemoryRow,
} from "./memory-key";
import { localConcept, textConcept } from "./snomed-local";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (v == null ? "" : String(v).trim());

/** Canonical SNOMED/term set for the problems actually coded as active (context-filtered). */
export function snomedSetFromExtracted(extracted: unknown): string[] {
  const a =
    isRec(extracted) && Array.isArray(extracted["assessment"])
      ? (extracted["assessment"] as unknown[])
      : [];
  const out = new Set<string>();
  for (const it of a) {
    if (!isRec(it)) continue;
    const act = str(it["coding_action"]);
    if (act && act !== "code_as_diagnosis" && act !== "history_code") continue;
    if (str(it["assertion"]) === "absent") continue;
    const term = str(it["problem"]);
    if (!term) continue;
    const c = localConcept(term) ?? textConcept(term);
    out.add(c.snomed ?? c.canonical);
  }
  return [...out];
}

export function partsFromCase(args: {
  payer?: string | null;
  pos?: string | null;
  dos?: string | null;
  extracted: unknown;
  cptSet?: string[];
}): MemoryKeyParts {
  const ex = isRec(args.extracted) ? args.extracted : {};
  const demo = isRec(ex["demographics"]) ? ex["demographics"] : {};
  const enc = isRec(ex["encounter"]) ? ex["encounter"] : {};
  const payer =
    args.payer || str((isRec(ex["insurance"]) ? ex["insurance"] : {})["payer_name"]) || "unknown";
  const years = codeYearsForDos(args.dos ?? null);
  const age = typeof demo["age"] === "number" ? (demo["age"] as number) : null;
  return {
    payer,
    planType: inferPlanType(payer),
    pos: args.pos || str(enc["place_of_service"]) || "NA",
    ageBand: ageBandOf(age),
    gender: genderOf(str(demo["sex"])),
    snomedSet: snomedSetFromExtracted(args.extracted),
    ...(args.cptSet ? { cptSet: args.cptSet } : {}),
    ...years,
  };
}

export async function lookupMemory(
  parts: MemoryKeyParts,
  mode: "context" | "full",
): Promise<{ grade: "trusted" | "cautionary" | "unknown"; rows: MemoryRow[] }> {
  try {
    const keys = await buildMemoryKeys(parts);
    const { data } = await db()
      .from("coding_memory")
      .select("kind, paid_count, denied_count, valid_until, last_carc, cpt_set, icd_set")
      .eq(
        mode === "full" ? "key_hash" : "context_hash",
        mode === "full" ? keys.keyHash : keys.contextHash,
      );
    const rows = (data ?? []) as MemoryRow[];
    return { grade: gradeMemory(rows), rows };
  } catch {
    return { grade: "unknown", rows: [] };
  }
}

export function memoryPromptHint(
  rows: Array<MemoryRow & { cpt_set?: string[]; icd_set?: string[] }>,
): string {
  const live = rows.filter(
    (r) => !r.valid_until || r.valid_until >= new Date().toISOString().slice(0, 10),
  );
  if (!live.length) return "";
  const lines = live
    .slice(0, 6)
    .map(
      (r) =>
        `- ${r.kind === "trusted" ? "PAID" : "DENIED"} x${r.kind === "trusted" ? r.paid_count : r.denied_count} for CPT ${(r.cpt_set ?? []).join(",") || "?"} / ICD ${(r.icd_set ?? []).join(",") || "?"}${r.last_carc ? ` (reason: ${JSON.stringify(r.last_carc).slice(0, 80)})` : ""}`,
    );
  return `\n\nLEARNED PAYER HISTORY FOR THIS ENCOUNTER PROFILE (same payer/plan/POS/age band/sex/diagnoses; hints only, never override documentation):\n${lines.join("\n")}`;
}

/** Writes one learning record through the SECURITY DEFINER RPC (atomic counters). */
export async function recordOutcome(
  supabase: SupabaseClient,
  args: { parts: MemoryKeyParts; kind: "trusted" | "negative"; icdSet: string[]; carc?: unknown },
): Promise<boolean> {
  try {
    const keys = await buildMemoryKeys(args.parts);
    const p = args.parts;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc("record_coding_outcome", {
      _key_hash: keys.keyHash,
      _context_hash: keys.contextHash,
      _kind: args.kind,
      _key_string: keys.keyString,
      _payer: p.payer,
      _plan_type: p.planType,
      _pos: p.pos,
      _age_band: p.ageBand,
      _gender: p.gender,
      _snomed: p.snomedSet,
      _cpt: p.cptSet ?? [],
      _icd: args.icdSet,
      _carc: args.carc ?? null,
      _cpt_year: p.cptYear,
      _icd_fy: p.icdFiscalYear,
      _valid_until: validUntilFor(p.cptYear, p.icdFiscalYear),
    });
    return !error;
  } catch {
    return false;
  }
}
