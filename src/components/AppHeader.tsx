import { Link, useNavigate } from "@tanstack/react-router";
import { Stethoscope, LogOut, ShieldCheck, Eye, EyeOff, Moon, Sun, Timer, Search, LayoutDashboard } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { lookupCode } from "@/lib/lookup.functions";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

const IDLE_LIMIT_MS = 30 * 60 * 1000; // session expires after 30 minutes of inactivity

function applyTheme(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
}

export function AppHeader() {
  const navigate = useNavigate();
  const lookupFn = useServerFn(lookupCode);
  const [isAdmin, setIsAdmin] = useState(false);
  const [showExtracted, setShowExtracted] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem("zc:theme") === "dark");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResult, setSearchResult] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    setShowExtracted(localStorage.getItem("zc:show-extracted") === "1");
    applyTheme(localStorage.getItem("zc:theme") === "dark");
  }, []);
  const toggleExtracted = () => {
    const next = !showExtracted;
    setShowExtracted(next);
    localStorage.setItem("zc:show-extracted", next ? "1" : "0");
    window.dispatchEvent(new Event("zc:toggle-extracted"));
  };
  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    localStorage.setItem("zc:theme", next ? "dark" : "light");
    applyTheme(next);
  };

  // Inactivity session timeout: sign the user out after 30 idle minutes.
  useEffect(() => {
    let last = Date.now();
    const bump = () => { last = Date.now(); };
    const events: (keyof WindowEventMap)[] = ["mousemove", "keydown", "click", "scroll", "touchstart"];
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const check = window.setInterval(async () => {
      if (Date.now() - last >= IDLE_LIMIT_MS) {
        window.clearInterval(check);
        await supabase.auth.signOut();
        toast.info("Signed out after 30 minutes of inactivity.");
        navigate({ to: "/auth", replace: true });
      }
    }, 60_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump));
      window.clearInterval(check);
    };
  }, [navigate]);

  useEffect(() => {
    (async () => {
      const { data: sess } = await supabase.auth.getSession();
      if (!sess.session) return;
      const { data } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", sess.session.user.id)
        .eq("role", "admin")
        .maybeSingle();
      setIsAdmin(!!data);
    })();
  }, []);
  const signOut = async () => {
    await supabase.auth.signOut();
    toast.success("Signed out");
    navigate({ to: "/" });
  };
  const runSearch = async () => {
    const q = searchQuery.trim();
    if (q.length < 2) return;
    setSearching(true);
    setSearchResult(null);
    try {
      const res = await lookupFn({ data: { query: q } });
      setSearchResult(res.answer);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Lookup failed");
    } finally {
      setSearching(false);
    }
  };
  return (
    <header className="border-b bg-card/70 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
        <Link to="/dashboard" className="flex items-center gap-2.5">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-primary to-primary/70 text-primary-foreground shadow-md shadow-primary/25">
            <Stethoscope className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <span className="block font-semibold tracking-tight">ZenPro Coding</span>
            <span className="block text-[9px] uppercase tracking-[0.2em] text-muted-foreground">AI Medical Coder</span>
          </div>
        </Link>
        <div className="flex items-center gap-1">
          <Link to="/dashboard">
            <Button variant="ghost" size="sm">
              <LayoutDashboard className="mr-2 h-4 w-4" />
              Dashboard
            </Button>
          </Link>
          <Button variant="ghost" size="sm" onClick={() => setSearchOpen(true)} title="Code search — CPT, ICD-10, HCPCS">
            <Search className="mr-1 h-4 w-4" />Code search
          </Button>
          <span className="mr-1 hidden items-center gap-1 text-[10px] text-muted-foreground sm:inline-flex" title="Auto sign-out after 30 minutes idle">
            <Timer className="h-3 w-3" />30 min
          </span>
          <Button variant="ghost" size="icon" onClick={toggleTheme} title={dark ? "Switch to light mode" : "Switch to dark mode"}>
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={toggleExtracted}
            title={showExtracted ? "Hide Extracted tab" : "Show Extracted tab"}
          >
            {showExtracted ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
          </Button>
          {isAdmin && (
            <Link to="/admin">
              <Button variant="ghost" size="sm">
                <ShieldCheck className="mr-2 h-4 w-4" />
                Admin
              </Button>
            </Link>
          )}
          <Button variant="ghost" size="sm" onClick={signOut}>
            <LogOut className="mr-2 h-4 w-4" />
            Sign out
          </Button>
        </div>
      </div>

      {/* Code search dialog */}
      <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Code search</DialogTitle>
            <DialogDescription>
              Look up a CPT, ICD-10 or HCPCS code — or describe a service in plain English.
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") runSearch(); }}
              placeholder="e.g. 99213, J1885, E11.9, or 'knee X-ray'"
            />
            <Button onClick={runSearch} disabled={searching || searchQuery.trim().length < 2}>
              {searching ? "Looking up…" : "Look up"}
            </Button>
          </div>
          {searchResult && (
            <div className="max-h-[50vh] overflow-y-auto rounded-md border bg-muted/30 p-3 text-sm leading-relaxed whitespace-pre-wrap">
              {searchResult}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </header>
  );
}
