import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";

// Plain helper used inside other server-fn handlers (they already verified auth).
export async function writeAudit(
  supabase: SupabaseClient,
  userId: string,
  action: string,
  entityType?: string | null,
  entityId?: string | null,
  metadata?: Record<string, unknown> | null,
) {
  try {
    await supabase.from("audit_logs").insert({
      user_id: userId,
      action,
      entity_type: entityType ?? null,
      entity_id: entityId ?? null,
      metadata: (metadata ?? null) as never,
    });
  } catch {
    // Audit logging is best-effort; never block the main operation.
  }
}

// Client-callable event (e.g. export actions that happen in the browser).
export const recordAuditEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        action: z.string().trim().min(1).max(80),
        entityType: z.string().trim().max(60).optional(),
        entityId: z.string().uuid().optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await writeAudit(
      context.supabase,
      context.userId,
      data.action,
      data.entityType ?? null,
      data.entityId ?? null,
      data.metadata ?? null,
    );
    return { ok: true };
  });
