import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { format } from "date-fns";
import {
  Activity,
  Building2,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  FileText,
  FolderTree,
  Hourglass,
  Search,
  ShieldCheck,
  TrendingUp,
  Upload,
  UserRound,
  Users,
} from "lucide-react";
import { useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AppHeader } from "@/components/AppHeader";
import { StatusBadge } from "@/components/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { getDashboard } from "@/lib/dashboard.functions";
import { folderPath, type FolderCase } from "@/lib/patient-folders";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard — ZenPro Coding" },
      {
        name: "description",
        content: "Review coding activity, case volume, and team access in ZenPro Coding.",
      },
      { property: "og:title", content: "Dashboard — ZenPro Coding" },
      {
        property: "og:description",
        content: "Review coding activity, case volume, and team access in ZenPro Coding.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: DashboardPage,
});

const STATUS_COLORS: Record<string, string> = {
  draft: "var(--muted-foreground)",
  processing: "var(--warning)",
  coded: "var(--primary)",
  reviewed: "var(--success)",
  exported: "oklch(0.62 0.12 275)",
};

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function DashboardPage() {
  const navigate = useNavigate();
  const dashboardFn = useServerFn(getDashboard);
  const [patientQuery, setPatientQuery] = useState("");
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => dashboardFn(),
  });

  const shell = (children: React.ReactNode) => (
    <div className="zc-app-bg min-h-screen bg-background">
      <AppHeader />
      {children}
    </div>
  );

  if (isLoading) {
    return shell(
      <div className="mx-auto max-w-6xl space-y-4 px-4 py-8 sm:px-6">
        <Skeleton className="h-36 rounded-2xl" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-2xl" />
      </div>,
    );
  }

  if (isError || !data) {
    return shell(
      <div className="mx-auto max-w-6xl px-6 py-8">
        <Card className="border-destructive/40">
          <CardContent className="py-10 text-center text-sm text-destructive">
            {error instanceof Error ? error.message : "Could not load dashboard."}
          </CardContent>
        </Card>
      </div>,
    );
  }

  const {
    isAdmin,
    me,
    stats,
    payers,
    recentCases,
    userRows,
    practiceSummary,
    pendingApprovals,
    activity,
    statusCounts,
    patientCount,
  } = data;
  const maxPayer = payers[0]?.count ?? 1;
  const pieData = statusCounts.filter((s) => s.count > 0);
  const emailOf = (id: string) => userRows.find((u) => u.id === id)?.email ?? undefined;

  return shell(
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      {/* Hero */}
      <section className="animate-fade-in relative overflow-hidden rounded-3xl border bg-gradient-to-br from-primary to-primary/75 p-6 text-primary-foreground shadow-xl shadow-primary/20 sm:p-8">
        <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-white/10 blur-2xl" />
        <div className="pointer-events-none absolute -bottom-20 left-1/3 h-56 w-56 rounded-full bg-white/10 blur-3xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-xs font-medium">
                <ShieldCheck className="h-3.5 w-3.5" />
                {isAdmin ? "Administrator" : "Coder"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-xs font-medium">
                <Building2 className="h-3.5 w-3.5" />
                {me.practice ?? "No practice set"}
              </span>
            </div>
            <h1 className="truncate text-2xl font-semibold tracking-tight sm:text-3xl">
              {greeting()}
              {me.displayName ? `, ${me.displayName}` : ""}
            </h1>
            <p className="mt-1 text-sm text-primary-foreground/80">
              {stats.inProgress > 0
                ? `${stats.inProgress} record${stats.inProgress > 1 ? "s are" : " is"} being processed right now.`
                : "All caught up — upload a record to start coding."}
            </p>
          </div>
          <div className="flex w-full flex-col gap-3 sm:w-auto sm:min-w-80">
            <form
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                navigate({ to: "/patients", search: { q: patientQuery.trim() } });
              }}
              className="relative"
            >
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={patientQuery}
                onChange={(e) => setPatientQuery(e.target.value)}
                placeholder="Search patient name…"
                aria-label="Search patients"
                className="h-11 rounded-xl border-0 bg-white pl-9 text-foreground shadow-sm placeholder:text-muted-foreground"
              />
            </form>
            <div className="flex gap-2">
              <Button
                onClick={() => navigate({ to: "/cases" })}
                className="flex-1 bg-white text-primary hover:bg-white/90"
              >
                <Upload className="mr-2 h-4 w-4" />
                Upload records
              </Button>
              <Button
                variant="outline"
                onClick={() => navigate({ to: "/patients", search: {} })}
                className="flex-1 border-white/40 bg-white/10 text-primary-foreground hover:bg-white/20 hover:text-primary-foreground"
              >
                <FolderTree className="mr-2 h-4 w-4" />
                Folders
              </Button>
            </div>
          </div>
        </div>
      </section>

      {isAdmin && pendingApprovals > 0 && (
        <Link
          to="/admin"
          className="animate-fade-in flex items-center gap-2 rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm transition hover:bg-warning/15"
        >
          <ShieldCheck className="h-4 w-4 text-warning-foreground dark:text-warning" />
          <span className="font-medium">
            {pendingApprovals} user{pendingApprovals > 1 ? "s" : ""} awaiting approval
          </span>
          <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground" />
        </Link>
      )}

      {/* KPI cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          icon={<ClipboardList className="h-5 w-5" />}
          label="Total records"
          value={stats.total}
          hint={isAdmin ? "All practices" : "Your records"}
        />
        <Kpi
          icon={<CheckCircle2 className="h-5 w-5" />}
          label="Coded"
          value={stats.coded}
          hint="Ready or validated"
          tone="success"
        />
        <Kpi
          icon={<UserRound className="h-5 w-5" />}
          label="Patients"
          value={patientCount}
          hint="Unique patient folders"
        />
        <Kpi
          icon={<TrendingUp className="h-5 w-5" />}
          label="Last 7 days"
          value={stats.last7}
          hint="New uploads"
        />
      </div>

      {/* Charts */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="rounded-2xl lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Upload activity</CardTitle>
            <CardDescription>Records added per day, last 14 days.</CardDescription>
          </CardHeader>
          <CardContent>
            <div
              className="h-56 w-full"
              role="img"
              aria-label="Area chart of records uploaded per day over the last 14 days"
            >
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={activity} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                  <defs>
                    <linearGradient id="zcArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(d: string) => format(new Date(`${d}T00:00:00`), "d MMM")}
                    tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                    tickLine={false}
                    axisLine={false}
                    interval={1}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "var(--popover)",
                      border: "1px solid var(--border)",
                      borderRadius: 12,
                      fontSize: 12,
                      color: "var(--popover-foreground)",
                    }}
                    labelFormatter={(d: string) => format(new Date(`${d}T00:00:00`), "PPP")}
                    formatter={(v: number) => [v, "Records"]}
                  />
                  <Area
                    type="monotone"
                    dataKey="count"
                    stroke="var(--primary)"
                    strokeWidth={2.5}
                    fill="url(#zcArea)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Status</CardTitle>
            <CardDescription>Where your records are in the workflow.</CardDescription>
          </CardHeader>
          <CardContent>
            {pieData.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">No data yet.</p>
            ) : (
              <>
                <div
                  className="relative h-40"
                  role="img"
                  aria-label="Donut chart of records by status"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={pieData}
                        dataKey="count"
                        nameKey="status"
                        innerRadius={48}
                        outerRadius={70}
                        paddingAngle={3}
                        stroke="none"
                      >
                        {pieData.map((s) => (
                          <Cell key={s.status} fill={STATUS_COLORS[s.status] ?? "var(--muted)"} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
                    <div>
                      <p className="tabular text-2xl font-semibold leading-none">{stats.total}</p>
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        records
                      </p>
                    </div>
                  </div>
                </div>
                <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                  {statusCounts.map((s) => (
                    <li key={s.status} className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ background: STATUS_COLORS[s.status] }}
                      />
                      <span className="capitalize text-muted-foreground">{s.status}</span>
                      <span className="tabular ml-auto font-medium">{s.count}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Recent activity + payer mix */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="rounded-2xl lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="text-base">Recent activity</CardTitle>
              <CardDescription>
                {isAdmin ? "Latest records across all users." : "Your latest records."}
              </CardDescription>
            </div>
            <Link to="/patients" className="text-sm font-medium text-primary hover:underline">
              Open folders
            </Link>
          </CardHeader>
          <CardContent>
            {recentCases.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-10 text-center">
                <span className="grid h-14 w-14 place-items-center rounded-2xl bg-primary/10 text-primary">
                  <FileText className="h-7 w-7" />
                </span>
                <p className="text-sm text-muted-foreground">
                  No records yet — upload your first document to get started.
                </p>
                <Button size="sm" onClick={() => navigate({ to: "/cases" })}>
                  <Upload className="mr-2 h-4 w-4" /> Upload documents
                </Button>
              </div>
            ) : (
              <ul className="-mx-2 divide-y">
                {recentCases.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left transition hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => navigate({ to: "/cases/$caseId", params: { caseId: c.id } })}
                    >
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                        <UserRound className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate font-medium">{c.patient_ref || c.title}</span>
                          <StatusBadge status={c.status} />
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                          {[
                            isAdmin ? emailOf(c.user_id) : undefined,
                            c.payer,
                            c.date_of_service && `DOS ${format(new Date(c.date_of_service), "PP")}`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                        <span className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-muted-foreground/80">
                          <FolderTree className="h-3 w-3 shrink-0" />
                          {folderPath({ ...c, document_number: null } as FolderCase)}
                        </span>
                      </span>
                      <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">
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

        <Card className="rounded-2xl">
          <CardHeader>
            <CardTitle className="text-base">Payer mix</CardTitle>
            <CardDescription>Where your coded volume comes from.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {payers.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">No payers yet.</p>
            ) : (
              payers.map((p) => (
                <div key={p.name}>
                  <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                    <span className="truncate">{p.name}</span>
                    <span className="tabular text-muted-foreground">{p.count}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-primary to-primary/60"
                      style={{ width: `${Math.round((p.count / maxPayer) * 100)}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Admin */}
      {isAdmin && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi
              icon={<Users className="h-5 w-5" />}
              label="Users"
              value={userRows.length}
              hint="All accounts"
            />
            <Kpi
              icon={<Hourglass className="h-5 w-5" />}
              label="Pending approvals"
              value={pendingApprovals}
              hint="Awaiting review"
              tone={pendingApprovals > 0 ? "warning" : undefined}
            />
            <Kpi
              icon={<Building2 className="h-5 w-5" />}
              label="Practices"
              value={practiceSummary.length}
              hint="Registered"
            />
            <Kpi
              icon={<Activity className="h-5 w-5" />}
              label="Shared practices"
              value={practiceSummary.filter((p) => p.shareWithinPractice).length}
              hint="Data sharing enabled"
            />
          </div>

          {practiceSummary.length > 0 && (
            <DataTable
              title="Practice overview"
              description="Data is separate per practice. Sharing stays off until you enable it in the admin panel."
              head={["Practice", "Members", "Cases", "Sharing"]}
              rows={practiceSummary.map((p) => [
                <span key="n" className="font-medium">
                  {p.name}
                </span>,
                p.members,
                p.cases,
                p.shareWithinPractice ? (
                  <Badge key="s">Enabled</Badge>
                ) : (
                  <Badge key="s" variant="secondary">
                    Off — data separate
                  </Badge>
                ),
              ])}
            />
          )}
          {userRows.length > 0 && (
            <DataTable
              title="Team activity"
              description="Case volume and last activity per user."
              head={["User", "Practice", "Cases", "Last activity"]}
              rows={userRows.map((u) => [
                <span key="n" className="font-medium">
                  {u.email ?? u.id}
                </span>,
                u.practice ?? "—",
                u.caseCount,
                u.lastActivity ? format(new Date(u.lastActivity), "PP p") : "No cases yet",
              ])}
            />
          )}
        </>
      )}
    </main>,
  );
}

function Kpi({
  icon,
  label,
  value,
  hint,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  hint: string;
  tone?: "success" | "warning" | undefined;
}) {
  const toneCls =
    tone === "success"
      ? "bg-success/15 text-success"
      : tone === "warning"
        ? "bg-warning/20 text-warning-foreground dark:text-warning"
        : "bg-primary/10 text-primary";
  return (
    <Card className="animate-fade-in rounded-2xl transition hover:-translate-y-0.5 hover:shadow-md">
      <CardContent className="flex items-center gap-4 p-5">
        <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${toneCls}`}>
          {icon}
        </span>
        <div className="min-w-0">
          <p className="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {label}
          </p>
          <p className="tabular text-3xl font-semibold leading-tight tracking-tight">{value}</p>
          <p className="truncate text-xs text-muted-foreground">{hint}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function DataTable({
  title,
  description,
  head,
  rows,
}: {
  title: string;
  description: string;
  head: string[];
  rows: React.ReactNode[][];
}) {
  return (
    <Card className="rounded-2xl">
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                {head.map((h) => (
                  <th key={h} className="py-2 pr-4 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r, i) => (
                <tr key={i} className="hover:bg-muted/30">
                  {r.map((cell, j) => (
                    <td key={j} className="py-2.5 pr-4">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
