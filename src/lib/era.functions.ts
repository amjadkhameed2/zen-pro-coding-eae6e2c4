import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { callAI, callAIJson } from "./ai-gateway.server";
import { parseEra, summarizeOutcome } from "./rcm/carc-rarc";
import { partsFromCase, recordOutcome } from "./rcm/memory.server";
import { applyPrivacy } from "./rcm/pipeline.server";

const MODEL = "gemini-2.5-flash";

const ERA_REVIEW_PROMPT = `You are an expert medical billing denial-review assistant.
You will be given:
1. The CURRENT CODING REPORT (JSON with diagnoses, procedures, modifiers, DX pointers, units).
2. The ERA / EOB / denial letter text from the payer.

Your job: identify why the claim was denied/adjusted, and propose EXACT corrections the biller should submit on a corrected claim. Output ONLY this JSON:
{
  "denial_reason_summary": string,
  "carc_rarc_codes": [ { "code": string, "description": string } ],
  "root_cause": string,
  "corrections": [
    {
      "line_number": number | null,
      "field": "diagnosis" | "cpt" | "modifier" | "units" | "dx_pointer" | "documentation" | "other",
      "current_value": string,
      "suggested_value": string,
      "rationale": string,
      "confidence": "High" | "Medium" | "Low"
    }
  ],
  "additional_documentation_needed": string[],
  "appeal_letter_bullets": string[],
  "summary_for_coder": string
}
Rules:
- Be specific: name exact ICD-10/CPT/modifier codes, not "add a modifier".
- If the denial is unclear, say so in denial_reason_summary and list what info is missing.
- Never invent codes. If unsure, mark confidence Low.
- Return ONLY the JSON object, no prose.`;

export const reviewDenial = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        caseId: z.string().uuid(),
        eraText: z.string().min(10).max(50_000),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    // Load latest coding report for this case.
    const { data: reportRow, error: repErr } = await context.supabase
      .from("coding_reports")
      .select("report, version")
      .eq("case_id", data.caseId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (repErr) throw new Error(repErr.message);
    if (!reportRow) throw new Error("No coding report exists yet for this case. Run coding first.");

    // Deterministic CARC/RARC parse FIRST (835 X12 or loose text) - this, not the LLM, drives learning.
    const parsed = parseEra(data.eraText);
    const summary = summarizeOutcome(parsed);

    // De-identify the ERA text and the report before they go to the AI provider.
    const privacy = await applyPrivacy(
      context.supabase,
      context.userId,
      data.caseId,
      data.eraText.slice(0, 40_000),
    );
    const suggestionsRaw = await callAIJson<{
      denial_reason_summary?: string;
    }>({
      model: MODEL,
      temperature: 0.1,
      messages: [
        { role: "system", content: ERA_REVIEW_PROMPT },
        {
          role: "user",
          content: `PARSED REMITTANCE SIGNALS (deterministic, authoritative): ${JSON.stringify(summary).slice(0, 6000)}\n\nCURRENT CODING REPORT (JSON):\n${privacy.scrub(JSON.stringify(reportRow.report, null, 2).slice(0, 60_000))}\n\nERA / EOB / DENIAL TEXT:\n${privacy.deidText}`,
        },
      ],
    });
    const suggestions = privacy.restore(suggestionsRaw);
    await privacy.persist();

    const { data: inserted, error: insErr } = await context.supabase
      .from("era_reviews")
      .insert({
        case_id: data.caseId,
        user_id: context.userId,
        era_text: data.eraText,
        denial_reason: suggestions.denial_reason_summary ?? null,
        suggestions: suggestions as never,
        model: MODEL,
      })
      .select("id")
      .single();
    if (insErr) throw new Error(insErr.message);

    await learnFromOutcome(
      context.supabase,
      context.userId,
      data.caseId,
      reportRow.report as Record<string, unknown>,
      summary,
      "era",
      parsed,
    );

    return { id: inserted.id, suggestions };
  });

export const listDenialReviews = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ caseId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("era_reviews")
      .select("id, denial_reason, suggestions, era_text, created_at, model")
      .eq("case_id", data.caseId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

const APPEAL_PROMPT = `You are a medical billing appeals specialist. Given a denial review (root cause, CARC/RARC codes, corrections) and the coding report it concerns, write a COMPLETE, ready-to-send appeal letter:
- Professional letter format: date placeholder, payer address placeholder, RE line (claim number placeholder, patient name placeholder, DOS placeholder).
- Body: state the denial reason and CARC/RARC codes, then rebut each point with the specific corrections/coding rationale and the documentation supporting it.
- Close with a clear request for reprocessing and a signature block placeholder.
- Be factual; use only the information provided. Where information is missing, insert a [BRACKETED PLACEHOLDER].
- Under 600 words. Output only the letter text.`;

export const draftAppealLetter = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ caseId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const [repRes, eraRes] = await Promise.all([
      context.supabase
        .from("coding_reports")
        .select("report")
        .eq("case_id", data.caseId)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle(),
      context.supabase
        .from("era_reviews")
        .select("suggestions, era_text, denial_reason")
        .eq("case_id", data.caseId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (!eraRes.data) throw new Error("No denial review found. Review a denial first.");
    const letter = await callAI({
      model: MODEL,
      temperature: 0.2,
      messages: [
        { role: "system", content: APPEAL_PROMPT },
        {
          role: "user",
          content: `DENIAL REVIEW (JSON):\n${JSON.stringify(eraRes.data.suggestions ?? {}, null, 2)}\n\nDENIAL TEXT:\n${String(eraRes.data.era_text ?? "").slice(0, 20_000)}\n\nCODING REPORT:\n${JSON.stringify(repRes.data?.report ?? {}, null, 2).slice(0, 40_000)}`,
        },
      ],
    });
    return { letter };
  });

// ---- Learning loop -------------------------------------------------------------------
// Only the OUTCOME classification decides what is learned:
//  paid                -> trusted record
//  denied_coding       -> negative example (CO-50/96/97/11/4/16(coding)/18 ...)
//  denied_admin        -> NOT learned as a coding error (missing docs, auth, timely filing, eligibility)
//  informational (CO-45 contractual, PR patient responsibility) -> never learned
async function learnFromOutcome(
  supabase: import("@supabase/supabase-js").SupabaseClient,
  userId: string,
  caseId: string,
  report: Record<string, unknown>,
  summary: ReturnType<typeof summarizeOutcome>,
  source: "era" | "manual",
  era?: unknown,
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  try {
    await sb.from("claim_outcomes").insert({
      case_id: caseId,
      user_id: userId,
      source,
      outcome: summary.outcome,
      signals: summary.signals,
      era: era ?? null,
    });
  } catch {
    /* history is best-effort */
  }
  if (summary.outcome !== "paid" && summary.outcome !== "denied_coding")
    return { learned: false as const, reason: summary.outcome };
  const [caseRes, extRes] = await Promise.all([
    supabase.from("cases").select("payer, date_of_service").eq("id", caseId).maybeSingle(),
    supabase
      .from("extracted_data")
      .select("data")
      .eq("case_id", caseId)
      .order("version", { ascending: false })
      .limit(1),
  ]);
  const rep = report as {
    procedures?: Array<{
      cpt?: string | null;
      hcpcs?: string | null;
      place_of_service?: string | null;
    }>;
    diagnoses?: Array<{ icd10_cm?: string | null }>;
  };
  const cptSet = (rep.procedures ?? [])
    .map((p) => (p.cpt || p.hcpcs || "").toUpperCase())
    .filter(Boolean);
  const icdSet = (rep.diagnoses ?? []).map((d) => (d.icd10_cm ?? "").toUpperCase()).filter(Boolean);
  const parts = partsFromCase({
    payer: (caseRes.data?.payer as string | null) ?? null,
    pos: rep.procedures?.[0]?.place_of_service ?? null,
    dos: (caseRes.data?.date_of_service as string | null) ?? null,
    extracted: extRes.data?.[0]?.data ?? null,
    cptSet,
  });
  const ok = await recordOutcome(supabase, {
    parts,
    kind: summary.outcome === "paid" ? "trusted" : "negative",
    icdSet,
    carc:
      summary.outcome === "denied_coding"
        ? summary.signals.filter((x) => x.signal === "negative_example").slice(0, 8)
        : null,
  });
  return { learned: ok, reason: summary.outcome };
}

/** Manual outcome entry. "paid" is restricted to admin/auditor so any user can't poison trusted memory. */
export const recordManualOutcome = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        caseId: z.string().uuid(),
        outcome: z.enum(["paid", "denied_coding", "denied_admin"]),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    if (data.outcome === "paid") {
      const { data: roles } = await context.supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", context.userId)
        .in("role", ["admin", "auditor"]);
      if (!roles || roles.length === 0)
        throw new Error(
          "Only an admin or auditor can mark a claim as paid (protects the learning memory).",
        );
    }
    const { data: rep } = await context.supabase
      .from("coding_reports")
      .select("report")
      .eq("case_id", data.caseId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!rep) throw new Error("No coding report for this case.");
    const summary = { outcome: data.outcome, signals: [], notes: ["manual entry"] } as ReturnType<
      typeof summarizeOutcome
    >;
    return learnFromOutcome(
      context.supabase,
      context.userId,
      data.caseId,
      rep.report as Record<string, unknown>,
      summary,
      "manual",
    );
  });
