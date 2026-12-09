import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

const q = z.object({ query: z.string().trim().min(1).max(200) });

export const searchIcd10Fn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => q.parse(d))
  .handler(async ({ data }) => {
    const { searchIcd10cm } = await import("./nlm.server");
    return { hits: await searchIcd10cm(data.query, 10) };
  });

export const searchHcpcsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => q.parse(d))
  .handler(async ({ data }) => {
    const { searchHcpcs } = await import("./nlm.server");
    return { hits: await searchHcpcs(data.query, 10) };
  });

export const lookupRxNormFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => q.parse(d))
  .handler(async ({ data }) => {
    const { lookupRxNorm } = await import("./nlm.server");
    return { hits: await lookupRxNorm(data.query) };
  });

// Jina live search: top 3 results, cached in Supabase, key rotation built in.
export const jinaSearchFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        query: z.string().trim().min(3).max(300),
        scope: z.enum(["coverage", "general"]).default("coverage"),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { jinaSearch } = await import("./jina.server");
    return jinaSearch(data.query, data.scope);
  });

/** Latest zero-AI compliance check stored for a case (Supabase). */
export const getLatestCompliance = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ caseId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: row, error } = await (context.supabase as any)
      .from("compliance_checks")
      .select("id, report_version, turso_available, result, created_at")
      .eq("case_id", data.caseId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return row as {
      id: string;
      report_version: number | null;
      turso_available: boolean;
      result: import("./compliance.server").ComplianceResult;
      created_at: string;
    } | null;
  });
