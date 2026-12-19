import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { callAI, type ChatMessage } from "./ai-gateway.server";
import { applyPrivacy } from "./rcm/pipeline.server";
import { CASE_CHAT_SYSTEM_PROMPT } from "./agents/prompts";

export const listChatMessages = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ caseId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("chat_messages")
      .select("id, role, content, created_at")
      .eq("case_id", data.caseId)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

export const sendChatMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        caseId: z.string().uuid(),
        message: z.string().trim().min(1).max(4000),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    // Persist user message immediately.
    const { error: uerr } = await context.supabase.from("chat_messages").insert({
      case_id: data.caseId,
      user_id: context.userId,
      role: "user",
      content: data.message,
    });
    if (uerr) throw new Error(uerr.message);

    // Assemble case context.
    const [caseRes, docs, ext, rep, history] = await Promise.all([
      context.supabase.from("cases").select("payer").eq("id", data.caseId).maybeSingle(),
      context.supabase
        .from("case_documents")
        .select("filename, ocr_text, filtered_text")
        .eq("case_id", data.caseId)
        .eq("ocr_status", "done"),
      context.supabase
        .from("extracted_data")
        .select("data")
        .eq("case_id", data.caseId)
        .order("version", { ascending: false })
        .limit(1),
      context.supabase
        .from("coding_reports")
        .select("report")
        .eq("case_id", data.caseId)
        .order("version", { ascending: false })
        .limit(1),
      context.supabase
        .from("chat_messages")
        .select("role, content")
        .eq("case_id", data.caseId)
        .order("created_at", { ascending: true }),
    ]);

    const recordText = (docs.data ?? [])
      .map((d) => `--- ${d.filename} ---\n${d.ocr_text || d.filtered_text}`)
      .join("\n\n")
      .slice(0, 700_000);
    const extracted = ext.data?.[0]?.data ?? null;
    const report = rep.data?.[0]?.report ?? null;
    const casePayer = (caseRes.data?.payer as string | null) ?? null;

    // De-identify everything that leaves for the AI provider; restore the reply locally.
    const privacy = await applyPrivacy(
      context.supabase,
      context.userId,
      data.caseId,
      recordText || "(no documents transcribed yet)",
    );
    const scrubbedExtracted = extracted
      ? privacy.scrub(JSON.stringify(extracted, null, 2).slice(0, 150_000))
      : "(not extracted yet)";
    const scrubbedReport = report
      ? privacy.scrub(JSON.stringify(report, null, 2).slice(0, 150_000))
      : "(not coded yet)";

    const systemContext = `${CASE_CHAT_SYSTEM_PROMPT}

CASE PAYER (apply this payer's billing instructions, SOPs, medical policy and LCD/NCD coverage as of today):
${casePayer ?? "not specified — infer the payer from the record's insurance data and state which ruleset you applied"}

TODAY'S DATE: ${new Date().toISOString().slice(0, 10)}

CASE RECORD TEXT (OCR):
${privacy.deidText}

EXTRACTED CLINICAL DATA:
${scrubbedExtracted}

CURRENT CODING REPORT:
${scrubbedReport}`;

    const messages: ChatMessage[] = [
      { role: "system", content: systemContext },
      ...(history.data ?? []).map((m) => ({
        role: m.role as "user" | "assistant",
        content: privacy.scrub(m.content),
      })),
    ];

    const reply = privacy.restore(await callAI({ messages, temperature: 0.2 }));
    await privacy.persist();

    await context.supabase.from("chat_messages").insert({
      case_id: data.caseId,
      user_id: context.userId,
      role: "assistant",
      content: reply,
    });

    return { reply };
  });
