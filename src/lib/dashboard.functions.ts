import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface DashboardCase {
  id: string;
  title: string;
  user_id: string;
  patient_ref: string | null;
  date_of_service: string | null;
  payer: string | null;
  practice: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

interface ProfileRow {
  id: string;
  email: string | null;
  display_name: string | null;
  practice: string | null;
  approval_status: string;
  created_at: string;
}

export const getDashboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;

    const [profileRes, rolesRes] = await Promise.all([
      supabase
        .from("profiles")
        .select("email, display_name, practice")
        .eq("id", userId)
        .maybeSingle(),
      supabase.from("user_roles").select("role").eq("user_id", userId),
    ]);
    const isAdmin = (rolesRes.data ?? []).some((r) => r.role === "admin");

    // RLS scopes this list: own cases for users, all cases for admins.
    const { data: casesData, error } = await supabase
      .from("cases")
      .select(
        "id, title, user_id, patient_ref, date_of_service, payer, practice, status, created_at, updated_at",
      )
      .order("updated_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    const cases = (casesData ?? []) as DashboardCase[];

    let profiles: ProfileRow[] = [];
    let practiceRows: { name: string; share_within_practice: boolean; created_at: string }[] = [];
    if (isAdmin) {
      const [pRes, prRes] = await Promise.all([
        supabase
          .from("profiles")
          .select("id, email, display_name, practice, approval_status, created_at")
          .order("created_at", { ascending: false }),
        supabase.from("practices").select("name, share_within_practice, created_at").order("name"),
      ]);
      if (pRes.error) throw new Error(pRes.error.message);
      if (prRes.error) throw new Error(prRes.error.message);
      profiles = (pRes.data ?? []) as ProfileRow[];
      practiceRows = prRes.data ?? [];
    }

    const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
    const stats = {
      total: cases.length,
      coded: cases.filter(
        (c) => c.status === "coded" || c.status === "reviewed" || c.status === "exported",
      ).length,
      inProgress: cases.filter((c) => c.status === "processing" || c.status === "draft").length,
      reviewed: cases.filter((c) => c.status === "reviewed" || c.status === "exported").length,
      last7: cases.filter((c) => new Date(c.created_at).getTime() >= weekAgo).length,
    };

    // Payer mix (top 5)
    const payerCounts: Record<string, number> = {};
    for (const c of cases) {
      if (c.payer) payerCounts[c.payer] = (payerCounts[c.payer] ?? 0) + 1;
    }
    const payers = Object.entries(payerCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({ name, count }));

    // Admin aggregates: per-user activity and per-practice rollups
    const byUser = new Map<string, { count: number; last: string }>();
    const byPractice = new Map<string, number>();
    for (const c of cases) {
      const u = byUser.get(c.user_id);
      if (!u) byUser.set(c.user_id, { count: 1, last: c.updated_at });
      else {
        u.count += 1;
        if (c.updated_at > u.last) u.last = c.updated_at;
      }
      if (c.practice) byPractice.set(c.practice, (byPractice.get(c.practice) ?? 0) + 1);
    }

    const userRows = profiles.map((p) => ({
      id: p.id,
      email: p.email,
      display_name: p.display_name,
      practice: p.practice,
      approval_status: p.approval_status,
      caseCount: byUser.get(p.id)?.count ?? 0,
      lastActivity: byUser.get(p.id)?.last ?? null,
    }));

    const practiceSummary = practiceRows.map((pr) => ({
      name: pr.name,
      shareWithinPractice: pr.share_within_practice,
      members: profiles.filter((p) => p.practice === pr.name).length,
      cases: byPractice.get(pr.name) ?? 0,
    }));

    // Cases created per day for the last 14 days (local server date, oldest first)
    const activity = Array.from({ length: 14 }, (_, i) => {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - (13 - i));
      return { date: d.toISOString().slice(0, 10), count: 0 };
    });
    const dayIndex = new Map(activity.map((a, i) => [a.date, i]));
    for (const c of cases) {
      const idx = dayIndex.get(new Date(c.created_at).toISOString().slice(0, 10));
      if (idx !== undefined) activity[idx]!.count += 1;
    }

    const statusCounts = ["draft", "processing", "coded", "reviewed", "exported"].map((status) => ({
      status,
      count: cases.filter((c) => c.status === status).length,
    }));
    const patientCount = new Set(
      cases.map((c) => (c.patient_ref ?? "").trim().toLowerCase()).filter(Boolean),
    ).size;

    return {
      isAdmin,
      activity,
      statusCounts,
      patientCount,
      me: {
        email: profileRes.data?.email ?? null,
        displayName: profileRes.data?.display_name ?? null,
        practice: profileRes.data?.practice ?? null,
      },
      stats,
      payers,
      recentCases: cases.slice(0, 8),
      userRows: isAdmin ? userRows : [],
      practiceSummary: isAdmin ? practiceSummary : [],
      pendingApprovals: isAdmin
        ? profiles.filter((p) => p.approval_status === "pending").length
        : 0,
    };
  });

export type DashboardData = Awaited<ReturnType<typeof getDashboard>>;
