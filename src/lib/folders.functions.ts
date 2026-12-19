import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

/**
 * Short-lived signed download links for every stored document of the given cases.
 * Used by "Download folder as ZIP" on the Patient folders page. Row-level security and storage
 * policies still decide what the signed-in user may read - nothing here widens access.
 */
export const getFolderFiles = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ caseIds: z.array(z.string().uuid()).min(1).max(100) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: docs, error } = await context.supabase
      .from("case_documents")
      .select("case_id, filename, storage_path")
      .in("case_id", data.caseIds)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    const rows = docs ?? [];
    if (rows.length === 0)
      return { files: [] as Array<{ caseId: string; filename: string; url: string }> };

    const { data: signed, error: signErr } = await context.supabase.storage
      .from("case-documents")
      .createSignedUrls(
        rows.map((r) => r.storage_path),
        60 * 10,
      );
    if (signErr) throw new Error(signErr.message);

    const urlByPath = new Map<string, string>();
    for (const s of signed ?? []) if (s.path && s.signedUrl) urlByPath.set(s.path, s.signedUrl);

    const files: Array<{ caseId: string; filename: string; url: string }> = [];
    for (const r of rows) {
      const url = urlByPath.get(r.storage_path);
      if (url) files.push({ caseId: r.case_id, filename: r.filename, url });
    }
    return { files };
  });
