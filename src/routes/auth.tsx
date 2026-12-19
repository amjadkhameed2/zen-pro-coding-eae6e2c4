import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { toast } from "sonner";
import {
  Stethoscope,
  Sparkles,
  ShieldCheck,
  Activity,
  Mail,
  FileSearch,
  Clock,
  Lock,
} from "lucide-react";
import { PlanSearch } from "@/components/PlanSearch";
import { buildBuyMailto } from "@/lib/plans";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign In — ZenPro Coding" },
      {
        name: "description",
        content:
          "Sign in or create a ZenPro Coding workspace to review medical records and coding reports.",
      },
      { property: "og:title", content: "Sign In — ZenPro Coding" },
      {
        property: "og:description",
        content:
          "Sign in or create a ZenPro Coding workspace to review medical records and coding reports.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [practice, setPractice] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      if (!data.session) return;
      const status = await getApprovalStatus(data.session.user.id);
      if (status === "approved") navigate({ to: "/dashboard" });
      else navigate({ to: "/pending" });
    });
  }, [navigate]);

  const getApprovalStatus = async (userId: string): Promise<string> => {
    const { data } = await supabase
      .from("profiles")
      .select("approval_status")
      .eq("id", userId)
      .maybeSingle();
    return data?.approval_status ?? "pending";
  };

  const sendReset = async () => {
    setLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setLoading(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Reset link sent. Check your email inbox.");
  };

  const signIn = async () => {
    setLoading(true);
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    if (!data.user) return;
    const status = await getApprovalStatus(data.user.id);
    if (status === "approved") {
      navigate({ to: "/dashboard" });
    } else if (status === "rejected") {
      await supabase.auth.signOut();
      toast.error("Your account has been rejected. Contact an administrator.");
    } else {
      navigate({ to: "/pending" });
    }
  };

  const signUp = async () => {
    setLoading(true);
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: window.location.origin,
        data: { practice: practice.trim() || undefined },
      },
    });
    setLoading(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    if (!data.user) return;
    if (!data.session) {
      toast.success("Account created. Check your email to confirm your address before signing in.");
      return;
    }
    const status = await getApprovalStatus(data.user.id);
    if (status === "approved") {
      toast.success("Account created. Welcome!");
      navigate({ to: "/dashboard" });
    } else {
      toast.success("Account created. Awaiting admin approval.");
      navigate({ to: "/pending" });
    }
  };

  const google = async () => {
    const result = await lovable.auth.signInWithOAuth("google", {
      redirect_uri: window.location.origin,
    });
    if (result.error) {
      toast.error(result.error.message);
      return;
    }
    if (result.redirected) return;
    const { data: sess } = await supabase.auth.getSession();
    if (!sess.session) return;
    const status = await getApprovalStatus(sess.session.user.id);
    if (status === "approved") navigate({ to: "/dashboard" });
    else navigate({ to: "/pending" });
  };

  return (
    <div className="relative min-h-screen overflow-hidden bg-gradient-to-br from-background via-accent/30 to-primary/10">
      {/* Animated background blobs */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-24 -left-24 h-96 w-96 rounded-full bg-primary/20 blur-3xl animate-pulse" />
        <div className="absolute top-1/3 -right-32 h-[28rem] w-[28rem] rounded-full bg-accent/40 blur-3xl animate-pulse [animation-delay:1s]" />
        <div className="absolute -bottom-32 left-1/4 h-96 w-96 rounded-full bg-primary/15 blur-3xl animate-pulse [animation-delay:2s]" />
      </div>

      {/* Watermark */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <Stethoscope className="h-[42rem] w-[42rem] text-primary/[0.04]" strokeWidth={0.7} />
      </div>

      <div className="relative z-10 flex min-h-screen flex-col">
        <header className="px-6 py-5">
          <div className="mx-auto flex max-w-6xl items-center justify-between">
            <div className="flex items-center gap-2.5 animate-fade-in">
              <div className="relative grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-primary to-primary/70 text-primary-foreground shadow-lg shadow-primary/30">
                <Stethoscope className="h-5 w-5" />
                <span className="absolute inset-0 rounded-xl ring-1 ring-inset ring-white/20" />
              </div>
              <div className="leading-tight">
                <span className="block text-lg font-semibold tracking-tight">ZenPro Coding</span>
                <span className="block text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                  AI Medical Coder
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <a
                href="#plans"
                className="hidden text-sm font-medium text-muted-foreground hover:text-foreground sm:inline"
              >
                Plans
              </a>
              <a href={buildBuyMailto(null)}>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-2 border-primary/30 bg-primary/5 hover:bg-primary/10"
                >
                  <Mail className="h-4 w-4" />
                  Email to buy
                </Button>
              </a>
            </div>
          </div>
        </header>

        <main className="flex flex-1 items-center justify-center px-6 pb-16">
          <div className="grid w-full max-w-5xl items-center gap-10 lg:grid-cols-2">
            {/* Left: brand pitch */}
            <div className="hidden animate-fade-in lg:block">
              <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-xs font-medium text-primary">
                <Sparkles className="h-3.5 w-3.5" />
                Evidence-backed coding
              </div>
              <h1 className="text-4xl font-semibold tracking-tight text-foreground">
                Code smarter with{" "}
                <span className="bg-gradient-to-r from-primary to-primary/60 bg-clip-text text-transparent">
                  ZenPro Coding
                </span>
              </h1>
              <p className="mt-3 max-w-md text-sm text-muted-foreground">
                Upload records and get ICD-10/11, CPT, HCPCS with modifiers, DX pointers, units, and
                validation — with full audit trail.
              </p>
              <ul className="mt-6 space-y-3 text-sm">
                <li className="flex items-center gap-3">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent text-primary">
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  HIPAA-aware workflow with role-based access
                </li>
                <li className="flex items-center gap-3">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent text-primary">
                    <Activity className="h-4 w-4" />
                  </span>
                  Autonomous agent — E/M, procedures, drugs, therapy
                </li>
                <li className="flex items-center gap-3">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent text-primary">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  Chat-driven recoding with instant tab sync
                </li>
              </ul>
            </div>

            {/* Right: auth card */}
            <Card className="w-full border-primary/10 bg-card/80 shadow-2xl shadow-primary/10 backdrop-blur-xl animate-scale-in">
              <CardHeader>
                <CardTitle className="text-2xl">Welcome back</CardTitle>
                <CardDescription>Sign in to your ZenPro Coding workspace.</CardDescription>
              </CardHeader>
              <CardContent>
                <Tabs defaultValue="signin">
                  <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="signin">Sign in</TabsTrigger>
                    <TabsTrigger value="signup">Create account</TabsTrigger>
                  </TabsList>
                  <TabsContent value="signin" className="pt-4">
                    <form
                      className="space-y-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void signIn();
                      }}
                    >
                      <div>
                        <Label htmlFor="si-email">Email</Label>
                        <Input
                          id="si-email"
                          type="email"
                          autoComplete="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="si-pass">Password</Label>
                        <Input
                          id="si-pass"
                          type="password"
                          autoComplete="current-password"
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                        />
                      </div>
                      <Button
                        type="submit"
                        className="w-full"
                        disabled={loading || !email.trim() || !password}
                      >
                        {loading ? "Signing in…" : "Sign in"}
                      </Button>
                      <button
                        type="button"
                        className="w-full text-center text-xs text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
                        disabled={loading || !email.trim()}
                        onClick={sendReset}
                      >
                        Forgot password? Send reset link
                      </button>
                    </form>
                  </TabsContent>
                  <TabsContent value="signup" className="pt-4">
                    <form
                      className="space-y-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (password.length < 8) {
                          toast.error("Password must be at least 8 characters.");
                          return;
                        }
                        void signUp();
                      }}
                    >
                      <div>
                        <Label htmlFor="su-email">Email</Label>
                        <Input
                          id="su-email"
                          type="email"
                          autoComplete="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="su-pass">Password</Label>
                        <Input
                          id="su-pass"
                          type="password"
                          autoComplete="new-password"
                          required
                          minLength={8}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="At least 8 characters"
                        />
                      </div>
                      <div>
                        <Label>Practice / clinic name</Label>
                        <Input
                          value={practice}
                          onChange={(e) => setPractice(e.target.value)}
                          placeholder="e.g. Riverside Family Clinic"
                        />
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          Your practice groups your workspace — an admin can change it later.
                        </p>
                      </div>
                      <Button type="submit" className="w-full" disabled={loading || !email.trim()}>
                        {loading ? "Creating…" : "Create account"}
                      </Button>
                    </form>
                  </TabsContent>
                </Tabs>
                <div className="my-4 flex items-center gap-2 text-xs text-muted-foreground">
                  <div className="h-px flex-1 bg-border" /> or{" "}
                  <div className="h-px flex-1 bg-border" />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="google-signin-button w-full"
                  onClick={google}
                >
                  <svg
                    aria-hidden="true"
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path
                      fill="#4285F4"
                      d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                    />
                  </svg>
                  <span>Continue with Google</span>
                </Button>
              </CardContent>
            </Card>
          </div>
        </main>
        <div className="px-6 pb-14">
          <div className="mx-auto max-w-5xl">
            <PlanSearch />
          </div>
        </div>
        <footer className="relative z-10 mt-4">
          <div className="mx-6 rounded-t-3xl bg-gradient-to-r from-primary/90 via-primary to-primary/80 px-6 py-6 text-primary-foreground shadow-2xl">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-around gap-4 text-sm">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 opacity-90" />
                <span className="opacity-95">
                  Built for accurate, auditable, compliance-minded medical coding.
                </span>
              </div>
              <FooterStat
                icon={<FileSearch className="h-4 w-4" />}
                value="Evidence"
                label="Quote on every code"
              />
              <FooterStat
                icon={<Clock className="h-4 w-4" />}
                value="30 min"
                label="Auto sign-out"
              />
              <FooterStat
                icon={<Lock className="h-4 w-4" />}
                value="Private"
                label="Per-user data access"
              />
            </div>
            <p className="mt-3 text-center text-[11px] opacity-80">
              © {new Date().getFullYear()} ZenPro Coding. All rights reserved.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}

function FooterStat({
  icon,
  value,
  label,
}: {
  icon: React.ReactNode;
  value: string;
  label: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="grid h-8 w-8 place-items-center rounded-full bg-white/15">{icon}</span>
      <div className="leading-tight">
        <p className="text-sm font-bold">{value}</p>
        <p className="text-[10px] uppercase tracking-wide opacity-80">{label}</p>
      </div>
    </div>
  );
}
