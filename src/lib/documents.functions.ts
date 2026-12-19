import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { writeAudit } from "./audit.functions";

// Register an uploaded doc row after client uploads to storage.
export const registerDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        caseId: z.string().uuid(),
        filename: z.string().min(1).max(300),
        mime_type: z.string().min(1).max(200),
        storage_path: z.string().min(1),
        size_bytes: z.number().int().nonnegative().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("case_documents")
      .insert({
        case_id: data.caseId,
        user_id: context.userId,
        filename: data.filename,
        mime_type: data.mime_type,
        storage_path: data.storage_path,
        size_bytes: data.size_bytes ?? null,
        ocr_status: "pending",
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    await writeAudit(context.supabase, context.userId, "document.uploaded", "document", row.id, {
      caseId: data.caseId,
      filename: data.filename,
    });
    return { id: row.id };
  });

// Browser-side OCR (pdfjs-dist + tesseract.js) posts its result here.
// No AI credits are used for transcription any more.
export const saveClientOcr = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        documentId: z.string().uuid(),
        status: z.enum(["processing", "done", "error"]),
        text: z.string().max(2_000_000).optional(),
        filteredText: z.string().max(2_000_000).optional(),
        pageCount: z.number().int().nonnegative().optional(),
        ocrPages: z.number().int().nonnegative().optional(),
        error: z.string().max(1000).optional(),
        ocrReview: z
          .object({
            engine: z.string(),
            totalLines: z.number(),
            criticalFlags: z.number(),
            flagged: z.array(z.record(z.string(), z.unknown())).max(2000),
          })
          .passthrough()
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const patch: Record<string, unknown> = { ocr_status: data.status, ocr_source: "browser" };
    if (data.status === "done") {
      patch["ocr_text"] = data.text ?? "";
      patch["filtered_text"] = data.filteredText ?? null;
      patch["page_count"] = data.pageCount ?? null;
      patch["ocr_pages"] = data.ocrPages ?? null;
      patch["ocr_error"] = null;
    } else if (data.status === "error") {
      patch["ocr_error"] = data.error ?? "OCR failed";
    } else {
      patch["ocr_error"] = null;
    }
    if (data.status === "done") patch["ocr_review"] = data.ocrReview ?? null;
    let { error } = await context.supabase
      .from("case_documents")
      .update(patch as never)
      .eq("id", data.documentId);
    if (error && /ocr_review/.test(error.message)) {
      // the 0004 RCM upgrade migration is not applied yet: save OCR text anyway.
      delete patch["ocr_review"];
      ({ error } = await context.supabase
        .from("case_documents")
        .update(patch as never)
        .eq("id", data.documentId));
    }
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Coder reviews a low-confidence OCR line: the corrected text replaces the original line in the stored text. */
export const resolveOcrFlag = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        documentId: z.string().uuid(),
        flagIndex: z.number().int().min(0),
        correctedText: z.string().max(2000),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = context.supabase as any;
    const { data: doc, error } = await sb
      .from("case_documents")
      .select("ocr_text, filtered_text, ocr_review")
      .eq("id", data.documentId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const review = doc?.ocr_review as {
      flagged?: Array<{ text: string }>;
      resolved?: number[];
    } | null;
    const flag = review?.flagged?.[data.flagIndex];
    if (!doc || !review || !flag) throw new Error("OCR flag not found");
    const swap = (t: string | null) => (t ? t.replace(flag.text, data.correctedText) : t);
    const resolved = [...new Set([...(review.resolved ?? []), data.flagIndex])];
    const { error: upErr } = await sb
      .from("case_documents")
      .update({
        ocr_text: swap(doc.ocr_text),
        filtered_text: swap(doc.filtered_text),
        ocr_review: { ...review, resolved },
      })
      .eq("id", data.documentId);
    if (upErr) throw new Error(upErr.message);
    return { ok: true, remaining: (review.flagged?.length ?? 0) - resolved.length };
  });

export const getOcrReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ documentId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: doc } = await (context.supabase as any)
      .from("case_documents")
      .select("ocr_review")
      .eq("id", data.documentId)
      .maybeSingle();
    const r = (doc?.ocr_review ?? null) as {
      flagged?: Array<{
        text: string;
        page?: number;
        issues: Array<{ pass1: string; pass2?: string; critical: boolean; reason: string }>;
      }>;
      resolved?: number[];
      criticalFlags?: number;
    } | null;
    return {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      review: r as any,
    };
  });

// Short-lived signed URL so the browser can re-download a stored file for a retry.
export const getDocumentUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ documentId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: doc } = await context.supabase
      .from("case_documents")
      .select("storage_path, mime_type, filename")
      .eq("id", data.documentId)
      .maybeSingle();
    if (!doc) throw new Error("Document not found");
    const { data: signed, error } = await context.supabase.storage
      .from("case-documents")
      .createSignedUrl(doc.storage_path, 600);
    if (error || !signed) throw new Error(error?.message ?? "Failed to sign URL");
    return { url: signed.signedUrl, mime_type: doc.mime_type, filename: doc.filename };
  });

export const getDocumentDetail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ documentId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: doc, error } = await context.supabase
      .from("case_documents")
      .select(
        "id, filename, mime_type, size_bytes, doc_type, ocr_status, ocr_error, ocr_text, storage_path, created_at",
      )
      .eq("id", data.documentId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!doc) throw new Error("Document not found");
    let previewUrl: string | null = null;
    const { data: signed } = await context.supabase.storage
      .from("case-documents")
      .createSignedUrl(doc.storage_path, 60 * 10);
    previewUrl = signed?.signedUrl ?? null;
    return { ...doc, previewUrl };
  });

export const deleteDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ documentId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: doc } = await context.supabase
      .from("case_documents")
      .select("storage_path")
      .eq("id", data.documentId)
      .maybeSingle();
    if (doc?.storage_path) {
      await context.supabase.storage.from("case-documents").remove([doc.storage_path]);
    }
    const { error } = await context.supabase
      .from("case_documents")
      .delete()
      .eq("id", data.documentId);
    if (error) throw new Error(error.message);
    await writeAudit(
      context.supabase,
      context.userId,
      "document.deleted",
      "document",
      data.documentId,
      null,
    );
    return { ok: true };
  });
