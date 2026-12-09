import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getDashboard } from "@/lib/dashboard.functions";
import { AppHeader } from "@/components/AppHeader";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  LayoutDashboard,
  Upload,
  FileText,
  Users,
  Building2,
  ShieldCheck,
  Activity,
  ChevronRight,
  Sparkles,
  Loader2,
  ClipboardList,
  TrendingUp,
} from "lucide-react";
import { format } from "date-fns";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard — ZenPro Coding" },
      { name: "description", content: "Review coding activity, case volume, and team access in ZenPro Coding." },
      { property: "og:title", content: "Dashboard — ZenPro Coding" },
      { property: "og:description", content: "Review coding activity, case volume, and team access in ZenPro Coding." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: DashboardPage,
});

function DashboardPage() {
  const navigate = useNavigate();
  const dashboardFn = useServerFn(getDashboard);
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => dashboardFn(),
  });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background">
        <AppHeader />
        <div className="mx-auto grid max-w-6xl gap-4 px-6 py-8 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="min-h-screen bg-background">
        <AppHeader />
        <div className="mx-auto max-w-6xl px-6 py-8">
          <Card className="border-destructive/40">
            <CardContent className="py-10 text-center text-sm text-destructive">
              {error instanceof Error ? error.message : "Could not load dashboard."}
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const { isAdmin, me, stats, payers, recentCases, userRows, practiceSummary, pendingApprovals } = data;
  const maxPayer = payers[0]?.count ?? 1;

  return (
    <div className="min-h-screen bg-background">
      <AppHeader />
      <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        {/* Greeting */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
              <LayoutDashboard className="h-6 w-6 text-primary" />
              Dashboard
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Welcome back{me.displayName ? `, ${me.displayName}` : ""} — here is your coding overview.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="gap-1">
              <ShieldCheck className="h-3 w-3 text-primary" />
              {isAdmin ? "Admin" : "Coder"}
            </Badge>
            <Badge variant="outline" className="gap-1">
              <Building2 className="h-3 w-3 text-primary" />
              {me.practice ? me.practice : "No practice set"}
            </Badge>
          </div>
        </div>

        {isAdmin && pendingApprovals > 0 && (
          <Link to="/admin" className="block rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 transition hover:bg-primary/10">
            <div className="flex items-center gap-2 text-sm">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <span className="font-medium">
                {pendingApprovals} user{pendingApprovals > 1 ? "s" : ""} awaiting approval
              </span>
              <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground" />
            </div>
          </Link>
        )}

        {/* Stats */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard icon={<ClipboardList className="h-4 w-4" />} label="Total cases" value={stats.total} hint={isAdmin ? "All practices" : "Your cases"} />
          <StatCard icon={<Sparkles className="h-4 w-4" />} label="Coded" value={stats.coded} hint="Ready or validated" />
          <StatCard icon={<Loader2 className="h-4 w-4" />} label="In progress" value={stats.inProgress} hint="Draft or processing" />
          <StatCard icon={<TrendingUp className="h-4 w-4" />} label="Last 7 days" value={stats.last7} hint="New uploads" />
        </div>

        {isAdmin && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard icon={<Users className="h-4 w-4" />} label="Users" value={userRows.length} hint="All accounts" />
            <StatCard icon={<ShieldCheck className="h-4 w-4" />} label="Pending approvals" value={pendingApprovals} hint="Awaiting review" />
            <StatCard icon={<Building2 className="h-4 w-4" />} label="Practices" value={practiceSummary.length} hint="Registered" />
            <StatCard
              icon={<Activity className="h-4 w-4" />}
              label="Shared practices"
              value={practiceSummary.filter((p) => p.shareWithinPractice).length}
              hint="Data sharing enabled"
            />
          </div>
        )}

        {/* Quick actions */}
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="border-primary/20 bg-gradient-to-br from-primary/5 to-transparent">
            <CardContent className="flex items-center justify-between gap-4 py-5">
              <div>
                <p className="font-medium">Code a new document</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Upload records — the AI coder applies the selected payer's SOPs, LCD/NCD and NCCI edits as of today.
                </p>
              </div>
              <Button onClick={() => navigate({ to: "/cases" })}>
                <Upload className="mr-2 h-4 w-4" />
                Upload
              </Button>
            </CardContent>
          </Card>
          {isAdmin ? (
            <Card>
              <CardContent className="flex items-center justify-between gap-4 py-5">
                <div>
                  <p className="font-medium">Admin panel</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Approve users, assign practices, and control practice data sharing.
                  </p>
                </div>
                <Button variant="outline" onClick={() => navigate({ to: "/admin" })}>
                  <Users className="mr-2 h-4 w-4" />
                  Open
                </Button>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="flex items-center justify-between gap-4 py-5">
                <div>
                  <p className="font-medium">Coding history</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Open the upload screen and review every document you have processed.
                  </p>
                </div>
                <Button variant="outline" onClick={() => navigate({ to: "/cases" })}>
                  <FileText className="mr-2 h-4 w-4" />
                  View
                </Button>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Admin tables */}
        {isAdmin && practiceSummary.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Practice overview</CardTitle>
              <CardDescription>
                Data is separate per practice. Sharing stays off until you enable it in the admin panel.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="py-2 pr-4 font-medium">Practice</th>
                      <th className="py-2 pr-4 font-medium">Members</th>
                      <th className="py-2 pr-4 font-medium">Cases</th>
                      <th className="py-2 font-medium">Sharing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {practiceSummary.map((p) => (
                      <tr key={p.name}>
                        <td className="py-2.5 pr-4 font-medium">{p.name}</td>
                        <td className="py-2.5 pr-4">{p.members}</td>
                        <td className="py-2.5 pr-4">{p.cases}</td>
                        <td className="py-2.5">
                          {p.shareWithinPractice ? (
                            <Badge>Enabled</Badge>
                          ) : (
                            <Badge variant="secondary">Off — data separate</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {isAdmin && userRows.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Team activity</CardTitle>
              <CardDescription>Case volume and last activity per user.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="py-2 pr-4 font-medium">User</th>
                      <th className="py-2 pr-4 font-medium">Practice</th>
                      <th className="py-2 pr-4 font-medium">Cases</th>
                      <th className="py-2 font-medium">Last activity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {userRows.map((u) => (
                      <tr key={u.id}>
                        <td className="py-2.5 pr-4 font-medium">{u.email ?? u.id}</td>
                        <td className="py-2.5 pr-4">{u.practice ?? "—"}</td>
                        <td className="py-2.5 pr-4">{u.caseCount}</td>
                        <td className="py-2.5">
                          {u.lastActivity ? format(new Date(u.lastActivity), "PP p") : "No cases yet"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Recent cases */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="text-base">Recent activity</CardTitle>
              <CardDescription>{isAdmin ? "Latest cases across all users." : "Your latest cases."}</CardDescription>
            </div>
            <Link to="/cases" className="text-sm text-muted-foreground hover:text-foreground hover:underline">
              View all
            </Link>
          </CardHeader>
          <CardContent>
            {recentCases.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center">
                <FileText className="h-8 w-8 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">
                  No cases yet — upload your first document to get started.
                </p>
                <Button size="sm" onClick={() => navigate({ to: "/cases" })}>
                  <Upload className="mr-2 h-4 w-4" /> Upload documents
                </Button>
              </div>
            ) : (
              <ul className="divide-y">
                {recentCases.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-4 py-3 text-left transition hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => navigate({ to: "/cases/$caseId", params: { caseId: c.id } })}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate font-medium">{c.title}</p>
                          <StatusBadge status={c.status} />
                        </div>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {[
                            isAdmin ? userRows.find((u) => u.id === c.user_id)?.email ?? undefined : undefined,
                            c.practice,
                            c.patient_ref && `Patient: ${c.patient_ref}`,
                            c.date_of_service && `DOS: ${format(new Date(c.date_of_service), "PP")}`,
                            c.payer,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {format(new Date(c.updated_at), "PP")}
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Payer mix */}
        {payers.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Payer mix</CardTitle>
              <CardDescription>Where your coded volume is coming from.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {payers.map((p) => (
                <div key={p.name} className="flex items-center gap-3">
                  <span className="w-44 shrink-0 truncate text-sm">{p.name}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${Math.round((p.count / maxPayer) * 100)}%` }}
                    />
                  </div>
                  <span className="w-8 text-right text-sm text-muted-foreground">{p.count}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

function StatCard({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: number; hint: string }) {
  return (
    <Card>
      <CardContent className="py-5">
        <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-primary/10 text-primary">{icon}</span>
          {label}
        </div>
        <p className="mt-3 text-3xl font-semibold tracking-tight">{value}</p>
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
    draft: "outline",
    processing: "secondary",
    coded: "default",
    reviewed: "default",
    exported: "secondary",
  };
  return <Badge variant={map[status] ?? "outline"}>{status}</Badge>;
}
