import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Stethoscope, Clock, RefreshCw, LogOut } from "lucide-react";
import { toast } from "sonner";
import { isFirstAdminBootstrapUser } from "@/lib/firstAdminBootstrap";

export const Route = createFileRoute("/pending")({
  component: PendingPage,
  head: () => ({
    meta: [
      { title: "Awaiting Approval — ZenPro Coding" },
      {
        name: "description",
        content: "Your ZenPro Coding account is pending administrator approval.",
      },
      { property: "og:title", content: "Awaiting Approval — ZenPro Coding" },
      {
        property: "og:description",
        content: "Your ZenPro Coding account is pending administrator approval.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
});

function PendingPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState<string>("");
  const [status, setStatus] = useState<string>("pending");
  const [checking, setChecking] = useState(false);

  const check = async () => {
    setChecking(true);
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) {
      setChecking(false);
      navigate({ to: "/auth" });
      return;
    }
    const user = session.session.user;
    setEmail(user.email ?? "");
    const { data } = await supabase
      .from("profiles")
      .select("approval_status")
      .eq("id", user.id)
      .maybeSingle();
    const s = data?.approval_status ?? "pending";
    setStatus(s);

    if (s === "pending" && isFirstAdminBootstrapUser(user.id)) {
      const bootstrapFirstAdminRpc = supabase.rpc as unknown as (
        functionName: "bootstrap_first_admin",
      ) => Promise<{ data: boolean | null; error: { message: string } | null }>;
      const { data: setupComplete, error } = await bootstrapFirstAdminRpc("bootstrap_first_admin");
      if (error) {
        toast.error(error.message);
      } else if (setupComplete === true) {
        setStatus("approved");
        setChecking(false);
        toast.success("Administrator access is active.");
        navigate({ to: "/admin" });
        return;
      } else {
        toast.error("Administrator setup could not be completed.");
      }
    }

    setChecking(false);
    if (s === "approved") {
      toast.success("You've been approved!");
      navigate({ to: "/cases" });
    }
  };

  useEffect(() => {
    check();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  const signOut = async () => {
    await supabase.auth.signOut();
    navigate({ to: "/auth" });
  };

  return (
    <main className="min-h-screen bg-background flex flex-col items-center justify-center p-6">
      <h1 className="sr-only">
        {status === "rejected" ? "Account rejected" : "Awaiting admin approval"}
      </h1>
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary">
            {status === "rejected" ? (
              <Stethoscope className="h-6 w-6" />
            ) : (
              <Clock className="h-6 w-6" />
            )}
          </div>
          <CardTitle>
            {status === "rejected" ? "Account rejected" : "Awaiting admin approval"}
          </CardTitle>
          <CardDescription>
            {status === "rejected"
              ? "Your account was not approved. Please contact an administrator."
              : `Signed in as ${email}. An administrator must approve your account before you can access ZenPro Coding.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {status !== "rejected" && (
            <Button onClick={check} disabled={checking} variant="default">
              <RefreshCw className={`mr-2 h-4 w-4 ${checking ? "animate-spin" : ""}`} />
              Check status
            </Button>
          )}
          <Button onClick={signOut} variant="outline">
            <LogOut className="mr-2 h-4 w-4" />
            Sign out
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
