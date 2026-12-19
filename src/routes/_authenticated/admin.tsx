import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AppHeader } from "@/components/AppHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Check, X, ShieldCheck, RotateCcw, Building2, Loader2 } from "lucide-react";
import { AdminIntegrations } from "@/components/admin/AdminIntegrations";

export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({
    meta: [
      { title: "Administration — ZenPro Coding" },
      {
        name: "description",
        content:
          "Manage user approvals, practice access, and provider integrations for ZenPro Coding.",
      },
      { property: "og:title", content: "Administration — ZenPro Coding" },
      {
        property: "og:description",
        content:
          "Manage user approvals, practice access, and provider integrations for ZenPro Coding.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  beforeLoad: async ({ context }) => {
    // context.isAuthenticated set by _authenticated parent
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const isAdmin = (context as any)?.isAdmin;
    if (!isAdmin) throw redirect({ to: "/dashboard" });
  },
  component: AdminPage,
});

interface ProfileRow {
  id: string;
  email: string | null;
  display_name: string | null;
  practice: string | null;
  approval_status: "pending" | "approved" | "rejected";
  created_at: string;
  approved_at: string | null;
}

interface PracticeRow {
  name: string;
  share_within_practice: boolean;
  members: number;
  cases: number;
}

function AdminPage() {
  const [rows, setRows] = useState<ProfileRow[]>([]);
  const [practices, setPractices] = useState<PracticeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [practiceDrafts, setPracticeDrafts] = useState<Record<string, string>>({});
  const [savingPractice, setSavingPractice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [profilesRes, practicesRes] = await Promise.all([
      supabase
        .from("profiles")
        .select("id, email, display_name, practice, approval_status, created_at, approved_at")
        .order("created_at", { ascending: false }),
      supabase.from("practices").select("name, share_within_practice").order("name"),
    ]);
    if (profilesRes.error) toast.error(profilesRes.error.message);
    if (practicesRes.error) toast.error(practicesRes.error.message);
    const profileRows = (profilesRes.data as ProfileRow[]) ?? [];
    setRows(profileRows);
    setPracticeDrafts(Object.fromEntries(profileRows.map((r) => [r.id, r.practice ?? ""])));
    // Case counts per practice come from the dashboard fn; here use member counts only.
    const memberCounts: Record<string, number> = {};
    for (const r of profileRows) {
      if (r.practice) memberCounts[r.practice] = (memberCounts[r.practice] ?? 0) + 1;
    }
    setPractices(
      ((practicesRes.data as { name: string; share_within_practice: boolean }[]) ?? []).map(
        (p) => ({
          ...p,
          members: memberCounts[p.name] ?? 0,
          cases: 0,
        }),
      ),
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const setStatus = async (id: string, status: "approved" | "rejected" | "pending") => {
    const { error } = await supabase
      .from("profiles")
      .update({ approval_status: status })
      .eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(`User ${status}`);
    load();
  };

  const setPractice = async (id: string) => {
    const value = (practiceDrafts[id] ?? "").trim();
    setSavingPractice(id);
    const { error } = await supabase
      .from("profiles")
      .update({ practice: value || null })
      .eq("id", id);
    setSavingPractice(null);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(value ? `Practice set: ${value}` : "Practice cleared");
    load();
  };

  const toggleSharing = async (name: string, next: boolean) => {
    const { error } = await supabase
      .from("practices")
      .update({ share_within_practice: next })
      .eq("name", name);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(
      next
        ? `${name}: members now see each other's cases`
        : `${name}: data is private per user again`,
    );
    load();
  };

  const pending = rows.filter((r) => r.approval_status === "pending");
  const others = rows.filter((r) => r.approval_status !== "pending");

  return (
    <div className="min-h-screen bg-background">
      <AppHeader />
      <div className="mx-auto max-w-5xl space-y-6 px-6 py-8">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-semibold">
              <ShieldCheck className="h-6 w-6 text-primary" /> Admin
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Approve signups, assign practices, and control practice data sharing.
            </p>
          </div>
          <Link to="/dashboard" className="text-sm text-muted-foreground hover:underline">
            Back to dashboard
          </Link>
        </div>

        <div className="pt-2">
          <h2 className="text-lg font-semibold">Integrations &amp; API keys</h2>
          <p className="text-sm text-muted-foreground">
            Manage free Gemini / Jina / UMLS / openFDA keys (auto-rotation on rate limits), upload
            upgrade packs (.zip), test the free CMS/NLM/FDA APIs and configure your Turso CMS
            database.
          </p>
        </div>
        <AdminIntegrations />

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-primary" /> Practices
            </CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : practices.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No practices yet — they appear when users sign up with a practice name or you assign
                one below.
              </p>
            ) : (
              <ul className="divide-y">
                {practices.map((p) => (
                  <li key={p.name} className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <div className="font-medium">{p.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {p.members} member{p.members === 1 ? "" : "s"}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-muted-foreground">
                        {p.share_within_practice
                          ? "Members see shared cases"
                          : "Data separate per user"}
                      </span>
                      <Switch
                        checked={p.share_within_practice}
                        onCheckedChange={(v) => toggleSharing(p.name, v)}
                        aria-label={`Toggle data sharing for ${p.name}`}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              Sharing is off by default: every user sees only their own cases. When enabled, members
              of the same practice can view (not edit) each other's cases, reports and documents.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              Pending <Badge variant="secondary">{pending.length}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : pending.length === 0 ? (
              <p className="text-sm text-muted-foreground">No pending requests.</p>
            ) : (
              <ul className="divide-y">
                {pending.map((r) => (
                  <li key={r.id} className="flex items-center justify-between py-3">
                    <div>
                      <div className="font-medium">{r.email}</div>
                      <div className="text-xs text-muted-foreground">
                        Requested {new Date(r.created_at).toLocaleString()}
                        {r.practice && ` · Practice: ${r.practice}`}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => setStatus(r.id, "approved")}>
                        <Check className="mr-1 h-4 w-4" /> Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setStatus(r.id, "rejected")}
                      >
                        <X className="mr-1 h-4 w-4" /> Reject
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>All users</CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : others.length === 0 ? (
              <p className="text-sm text-muted-foreground">No other users.</p>
            ) : (
              <ul className="divide-y">
                {others.map((r) => (
                  <li key={r.id} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-medium">{r.email}</div>
                        <div className="text-xs text-muted-foreground">
                          {r.approval_status === "approved" ? "Approved" : "Rejected"}
                          {r.approved_at && ` on ${new Date(r.approved_at).toLocaleDateString()}`}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={r.approval_status === "approved" ? "default" : "destructive"}
                        >
                          {r.approval_status}
                        </Badge>
                        {r.approval_status === "rejected" && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setStatus(r.id, "approved")}
                          >
                            <RotateCcw className="mr-1 h-4 w-4" /> Reinstate
                          </Button>
                        )}
                        {r.approval_status === "approved" && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setStatus(r.id, "rejected")}
                          >
                            Revoke
                          </Button>
                        )}
                      </div>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <Input
                        value={practiceDrafts[r.id] ?? ""}
                        onChange={(e) =>
                          setPracticeDrafts((d) => ({ ...d, [r.id]: e.target.value }))
                        }
                        placeholder="Practice / clinic name"
                        aria-label={`Practice for ${r.email}`}
                        className="h-8 max-w-xs text-sm"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8"
                        disabled={savingPractice === r.id}
                        onClick={() => setPractice(r.id)}
                      >
                        {savingPractice === r.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          "Set practice"
                        )}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
