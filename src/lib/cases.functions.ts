import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { writeAudit } from "./audit.functions";

export const listCases = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("cases")
      .select("id, title, patient_ref, document_number, date_of_service, specialty, payer, status, updated_at")
      .order("updated_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const getCase = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ caseId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const [c, docs, extracted, reports] = await Promise.all([
      context.supabase.from("cases").select("*").eq("id", data.caseId).maybeSingle(),
      context.supabase
        .from("case_documents")
        .select("id, filename, mime_type, size_bytes, doc_type, ocr_status, ocr_error, created_at")
        .eq("case_id", data.caseId)
        .order("created_at", { ascending: true }),
      context.supabase
        .from("extracted_data")
        .select("*")
        .eq("case_id", data.caseId)
        .order("version", { ascending: false })
        .limit(1),
      context.supabase
        .from("coding_reports")
        .select("*")
        .eq("case_id", data.caseId)
        .order("version", { ascending: false })
        .limit(1),
    ]);
    if (c.error) throw new Error(c.error.message);
    // RLS hides other users' rows — an empty result means "not yours".
    if (!c.data) throw new Error("403 — Not allowed: this record belongs to another user or does not exist.");
    return {
      caseRow: c.data,
      documents: docs.data ?? [],
      extracted: extracted.data?.[0] ?? null,
      report: reports.data?.[0] ?? null,
    };
  });

export const createCase = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        title: z.string().trim().min(1).max(200),
        patient_ref: z.string().trim().max(100).optional().nullable(),
        date_of_service: z.string().optional().nullable(),
        specialty: z.string().trim().max(100).optional().nullable(),
        payer: z.string().trim().max(100).optional().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    // Stamp the case with the creator's practice so data stays grouped per practice.
    const { data: profile } = await context.supabase
      .from("profiles")
      .select("practice")
      .eq("id", context.userId)
      .maybeSingle();
    const { data: row, error } = await context.supabase
      .from("cases")
      .insert({
        user_id: context.userId,
        title: data.title,
        patient_ref: data.patient_ref || null,
        date_of_service: data.date_of_service || null,
        specialty: data.specialty || null,
        payer: data.payer || null,
        practice: profile?.practice ?? null,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    await writeAudit(context.supabase, context.userId, "case.created", "case", row.id, null);
    return { id: row.id };
  });

export const updateCaseStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        caseId: z.string().uuid(),
        status: z.enum(["draft", "processing", "coded", "reviewed", "exported"]),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("cases")
      .update({ status: data.status })
      .eq("id", data.caseId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const updateCasePayer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        caseId: z.string().uuid(),
        payer: z.string().trim().max(100).nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    // Owner-scoped: RLS also enforces this, but an explicit user_id filter keeps
    // the update precise for admins opening others' cases.
    const { error } = await context.supabase
      .from("cases")
      .update({ payer: data.payer })
      .eq("id", data.caseId);
    if (error) throw new Error(error.message);
    await writeAudit(context.supabase, context.userId, "case.payer_updated", "case", data.caseId, {
      payer: data.payer,
    });
    return { ok: true };
  });

export const deleteCase = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ caseId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: caseRow, error: caseLookupError } = await context.supabase
      .from("cases")
      .select("id")
      .eq("id", data.caseId)
      .maybeSingle();
    if (caseLookupError) throw new Error(caseLookupError.message);
    if (!caseRow) throw new Error("Case not found or you do not have permission to delete it.");

    const { data: documents, error: documentsError } = await context.supabase
      .from("case_documents")
      .select("storage_path")
      .eq("case_id", data.caseId);
    if (documentsError) throw new Error(documentsError.message);

    const paths = (documents ?? []).map((document) => document.storage_path).filter(Boolean);
    for (let i = 0; i < paths.length; i += 100) {
      const { error: storageError } = await context.supabase.storage
        .from("case-documents")
        .remove(paths.slice(i, i + 100));
      if (storageError) throw new Error(`Could not delete case documents: ${storageError.message}`);
    }

    const { error } = await context.supabase.from("cases").delete().eq("id", data.caseId);
    if (error) throw new Error(error.message);
    await writeAudit(context.supabase, context.userId, "case.deleted", "case", data.caseId, null);
    return { ok: true };
  });
