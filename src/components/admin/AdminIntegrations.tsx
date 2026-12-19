import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  KeyRound,
  Plus,
  Trash2,
  Pencil,
  Database,
  Loader2,
  CheckCircle2,
  XCircle,
  Zap,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  listApiKeys,
  saveApiKey,
  setApiKeyActive,
  deleteApiKey,
  getIntegrationConfig,
  saveIntegrationConfig,
  testTursoConnection,
  testAiConnections,
} from "@/lib/admin.functions";
import {
  applyUpgradePack,
  listUpgradePacks,
  rollbackUpgradePack,
  testFreeApis,
} from "@/lib/upgrade.functions";
import { supabase } from "@/integrations/supabase/client";
import { PackageOpen, Undo2, UploadCloud } from "lucide-react";

type Provider = "exaone" | "gemini" | "jina" | "umls" | "openfda" | "xai";
type KeyRow = Awaited<ReturnType<typeof listApiKeys>>[number];

const META: Record<
  Provider,
  { title: string; hint: string; icon: typeof Zap; placeholder: string; link: string }
> = {
  exaone: {
    title: "K-EXAONE API keys (1st Priority - Full Context)",
    hint: "Model k-exaone (1,048,576 token context window). Used as the primary AI engine with full clinical & RCM context before falling back to Gemini or Groq/xAI.",
    icon: Zap,
    placeholder: "exaone-…",
    link: "https://exaone.ai",
  },
  gemini: {
    title: "Google Gemini API keys (Fallback 1)",
    hint: "Model gemini-2.5-flash. Free keys from google.com — add several; when one hits a 429/quota error the next active key is used automatically.",
    icon: Zap,
    placeholder: "AIza…",
    link: "https://google.com",
  },
  jina: {
    title: "Jina AI search keys",
    hint: "Used for live LCD/NCD and payer-rule searches (s.jina.ai). Same auto-rotation on rate limits.",
    icon: Search,
    placeholder: "jina_…",
    link: "https://jina.ai",
  },
  xai: {
    title: "GroqCloud / xAI API keys (Fallback 2)",
    hint: "GroqCloud keys starting with gsk_ use Groq Llama models; xAI keys use Grok. This provider is the automatic fallback when K-EXAONE and Gemini fail.",
    icon: Zap,
    placeholder: "gsk_… or xai-…",
    link: "https://groq.com",
  },
  umls: {
    title: "UMLS / SNOMED CT API key (NLM, free)",
    hint: "Free key from your NLM UTS account. Enables SNOMED search and the SNOMED → ICD-10-CM crosswalk. Only terms are sent - never record text.",
    icon: Database,
    placeholder: "UTS API key",
    link: "https://nih.gov",
  },
  openfda: {
    title: "openFDA API key (optional, free)",
    hint: "NDC drug lookups work without a key at a low rate limit; a free key raises it.",
    icon: Search,
    placeholder: "openFDA key",
    link: "https://fda.gov",
  },
};

export function AdminIntegrations() {
  return (
    <div className="space-y-6">
      <KeyManager provider="exaone" />
      <KeyManager provider="gemini" />
      <KeyManager provider="xai" />
      <AiConnectionTester />
      <KeyManager provider="jina" />
      <KeyManager provider="umls" />
      <KeyManager provider="openfda" />
      <FreeApiTester />
      <UpgradePacks />
      <TursoSettings />
    </div>
  );
}

function AiConnectionTester() {
  const testFn = useServerFn(testAiConnections);
  const test = useMutation({
    mutationFn: () => testFn(),
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Zap className="h-5 w-5 text-primary" /> AI provider diagnostics
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Sends a small JSON test request to K-EXAONE (1st priority), Gemini, and GroqCloud/xAI
          providers. API keys are never displayed.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button size="sm" variant="outline" onClick={() => test.mutate()} disabled={test.isPending}>
          {test.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Zap className="mr-2 h-4 w-4" />
          )}
          Test connection
        </Button>
        {test.data && (
          <ul className="space-y-2">
            {test.data.map((result) => (
              <li
                key={result.provider}
                className={`rounded-md border p-3 text-sm ${result.ok ? "border-primary/30 bg-primary/5" : "border-destructive/30 bg-destructive/5"}`}
              >
                <div className="flex items-start gap-2">
                  {result.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                  )}
                  <div>
                    <span className="font-medium">{result.provider}: </span>
                    <span>{result.message}</span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function statusOf(k: KeyRow): {
  label: string;
  variant: "default" | "secondary" | "destructive" | "outline";
} {
  if (!k.is_active) return { label: "Disabled", variant: "outline" };
  if (k.cooldown_until && new Date(k.cooldown_until).getTime() > Date.now()) {
    return {
      label: `Cooling down until ${new Date(k.cooldown_until).toLocaleTimeString()}`,
      variant: "destructive",
    };
  }
  return { label: "Active", variant: "default" };
}

function KeyManager({ provider }: { provider: Provider }) {
  const meta = META[provider];
  const qc = useQueryClient();
  const listFn = useServerFn(listApiKeys);
  const saveFn = useServerFn(saveApiKey);
  const toggleFn = useServerFn(setApiKeyActive);
  const deleteFn = useServerFn(deleteApiKey);

  const {
    data = [],
    isLoading,
    error,
  } = useQuery({ queryKey: ["api-keys"], queryFn: () => listFn() });
  const keys = data.filter((k) => k.provider === provider);
  const refresh = () => qc.invalidateQueries({ queryKey: ["api-keys"] });

  const [editing, setEditing] = useState<KeyRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [toDelete, setToDelete] = useState<KeyRow | null>(null);

  const toggle = useMutation({
    mutationFn: (v: { id: string; is_active: boolean }) => toggleFn({ data: v }),
    onSuccess: refresh,
    onError: (e: Error) => toast.error(e.message),
  });
  const del = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => {
      toast.success("Key deleted");
      setToDelete(null);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const Icon = meta.icon;
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2">
            <Icon className="h-5 w-5 text-primary" /> {meta.title}
            <Badge variant="secondary">{keys.filter((k) => k.is_active).length} active</Badge>
          </CardTitle>
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus className="mr-1 h-4 w-4" /> Add key
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {meta.hint}{" "}
          <a
            href={meta.link}
            target="_blank"
            rel="noreferrer"
            className="text-primary hover:underline"
          >
            Get API key
          </a>
        </p>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : error ? (
          <p className="text-sm text-destructive">
            {(error as Error).message} — API key storage is not available yet.
          </p>
        ) : keys.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No keys yet.{" "}
            {provider === "exaone"
              ? "Add your K-EXAONE API key here to run it as the 1st priority AI engine with full context."
              : provider === "gemini"
                ? "Used as fallback if K-EXAONE is unavailable."
                : provider === "xai"
                  ? "AI fallback will not be available until you add a GroqCloud or xAI key."
                  : provider === "jina"
                    ? "Live guideline search is skipped until you add a Jina key."
                    : "This integration is unavailable until you add a key."}
          </p>
        ) : (
          <ul className="divide-y">
            {keys.map((k) => {
              const st = statusOf(k);
              return (
                <li key={k.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{k.label}</span>
                      <Badge variant={st.variant}>{st.label}</Badge>
                      <span className="text-xs text-muted-foreground">priority {k.priority}</span>
                    </div>
                    <div className="font-mono text-xs text-muted-foreground">{k.masked_key}</div>
                    <div className="text-xs text-muted-foreground">
                      {k.usage_count} call{k.usage_count === 1 ? "" : "s"}
                      {k.last_used_at &&
                        ` · last used ${new Date(k.last_used_at).toLocaleString()}`}
                    </div>
                    {k.last_error && (
                      <div className="mt-0.5 line-clamp-2 text-xs text-destructive">
                        {k.last_error}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={k.is_active}
                      onCheckedChange={(v) => toggle.mutate({ id: k.id, is_active: v })}
                      aria-label={`Toggle ${k.label}`}
                    />
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => setEditing(k)}
                      aria-label="Edit key"
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => setToDelete(k)}
                      aria-label="Delete key"
                    >
                      <Trash2 className="h-4 w-4 text-muted-foreground" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>

      <KeyDialog
        open={adding || !!editing}
        provider={provider}
        existing={editing}
        placeholder={meta.placeholder}
        nextPriority={keys.length}
        saveFn={saveFn}
        onClose={() => {
          setAdding(false);
          setEditing(null);
        }}
        onSaved={refresh}
      />

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{toDelete?.label}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the key. Requests will rotate to your other active keys.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => toDelete && del.mutate(toDelete.id)}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function KeyDialog({
  open,
  provider,
  existing,
  placeholder,
  nextPriority,
  saveFn,
  onClose,
  onSaved,
}: {
  open: boolean;
  provider: Provider;
  existing: KeyRow | null;
  placeholder: string;
  nextPriority: number;
  saveFn: (a: {
    data: { id?: string; provider: Provider; label: string; api_key?: string; priority: number };
  }) => Promise<unknown>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [label, setLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [priority, setPriority] = useState("0");
  const [syncedFor, setSyncedFor] = useState<string | null>(null);

  // Re-seed the form whenever the dialog opens for a different row.
  const marker = open ? (existing?.id ?? "new") : null;
  if (marker !== syncedFor) {
    setSyncedFor(marker);
    if (open) {
      setLabel(
        existing?.label ??
          `${{ exaone: "K-EXAONE", gemini: "Gemini", jina: "Jina", umls: "UMLS", openfda: "openFDA", xai: "Grok" }[provider]} key ${nextPriority + 1}`,
      );
      setApiKey("");
      setPriority(String(existing?.priority ?? nextPriority));
    }
  }

  const save = useMutation({
    mutationFn: () =>
      saveFn({
        data: {
          ...(existing ? { id: existing.id } : {}),
          provider,
          label,
          ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
          priority: Number.parseInt(priority, 10) || 0,
        },
      }),
    onSuccess: () => {
      toast.success(existing ? "Key updated" : "Key added");
      onSaved();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{existing ? "Edit key" : "Add key"}</DialogTitle>
          <DialogDescription>
            {existing
              ? "Leave the key field empty to keep the current key."
              : "Keys are stored in Lovable Cloud and only readable by admins and server functions."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="k-label">Label</Label>
            <Input id="k-label" value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="k-key">API key</Label>
            <Input
              id="k-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={existing ? existing.masked_key : placeholder}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="k-prio">Priority (lower = tried first)</Label>
            <Input
              id="k-prio"
              type="number"
              min={0}
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className="w-28"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={save.isPending || !label.trim() || (!existing && !apiKey.trim())}
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TursoSettings() {
  const qc = useQueryClient();
  const getFn = useServerFn(getIntegrationConfig);
  const saveFn = useServerFn(saveIntegrationConfig);
  const testFn = useServerFn(testTursoConnection);

  const { data: cfg, error } = useQuery({
    queryKey: ["integration-config"],
    queryFn: () => getFn(),
  });
  const [url, setUrl] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [model, setModel] = useState<string | null>(null);
  const [covState, setCovState] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<Awaited<
    ReturnType<typeof testTursoConnection>
  > | null>(null);

  const urlValue = url ?? cfg?.turso_database_url ?? "";
  const modelValue = model ?? cfg?.gemini_model ?? "";
  const covStateValue = covState ?? cfg?.coverage_default_state ?? "";

  const save = useMutation({
    mutationFn: (clearToken?: boolean) =>
      saveFn({
        data: {
          turso_database_url: urlValue,
          turso_auth_token: token || undefined,
          clear_turso_token: clearToken,
          gemini_model: modelValue,
          coverage_default_state: covStateValue,
        },
      }),
    onSuccess: () => {
      toast.success("Settings saved");
      setToken("");
      setTestResult(null);
      qc.invalidateQueries({ queryKey: ["integration-config"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const test = useMutation({
    mutationFn: () => testFn(),
    onSuccess: setTestResult,
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Database className="h-5 w-5 text-primary" /> CMS database (Turso) &amp; model
          {cfg && (
            <Badge variant={cfg.turso_database_url || cfg.env_turso_url ? "default" : "outline"}>
              {cfg.turso_database_url
                ? "Configured"
                : cfg.env_turso_url
                  ? "Using env vars"
                  : "Not configured"}
            </Badge>
          )}
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          CPT, NCCI bundling, MUE and HCPCS checks run against your Turso tables at zero AI cost.
          Until credentials are saved the app keeps working and simply skips those checks. Values
          saved here override the TURSO_DATABASE_URL / TURSO_AUTH_TOKEN environment variables.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <p className="text-sm text-destructive">
            {(error as Error).message} — the integration settings are not available yet.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="t-url">Turso Database URL</Label>
            <Input
              id="t-url"
              value={urlValue}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="libsql://your-db-your-org.turso.io"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="t-token">Turso Auth Token</Label>
            <Input
              id="t-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={cfg?.turso_token_set ? "•••••••• saved (type to replace)" : "eyJ…"}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="g-model">Gemini model override (optional)</Label>
            <Input
              id="g-model"
              value={modelValue}
              onChange={(e) => setModel(e.target.value)}
              placeholder="gemini-3.5-flash-lite, gemini-2.5-flash, gemini-2.0-flash"
            />
            <p className="text-xs text-muted-foreground">
              Optional fallback order; separate model names with commas.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="c-state">Default state for Medicare coverage check (2 letters)</Label>
            <Input
              id="c-state"
              value={covStateValue}
              maxLength={2}
              onChange={(e) => setCovState(e.target.value.toUpperCase())}
              placeholder="NJ"
            />
            <p className="text-xs text-muted-foreground">
              Used to pick the MAC when the record does not show the facility state.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={save.isPending} onClick={() => save.mutate(undefined)}>
            {save.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <KeyRound className="mr-1 h-4 w-4" /> Save
              </>
            )}
          </Button>
          <Button variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
            {test.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              "Test database connection"
            )}
          </Button>
          {cfg?.turso_token_set && (
            <Button variant="ghost" size="sm" onClick={() => save.mutate(true)}>
              Clear saved token
            </Button>
          )}
        </div>
        {testResult && (
          <div
            className={`rounded-md border p-3 text-sm ${testResult.ok ? "border-primary/30 bg-primary/5" : "border-destructive/30 bg-destructive/5"}`}
          >
            <div className="flex items-center gap-2 font-medium">
              {testResult.ok ? (
                <CheckCircle2 className="h-4 w-4 text-primary" />
              ) : (
                <XCircle className="h-4 w-4 text-destructive" />
              )}
              {testResult.message}
            </div>
            {testResult.tables && (
              <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
                {Object.entries(testResult.tables).map(([t, n]) => (
                  <li key={t} className="font-mono">
                    {t}:{" "}
                    {n === null ? (
                      <span className="text-destructive">missing — run turso/schema.sql</span>
                    ) : (
                      `${n.toLocaleString()} rows`
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function FreeApiTester() {
  const fn = useServerFn(testFreeApis);
  const m = useMutation({ mutationFn: () => fn(), onError: (e: Error) => toast.error(e.message) });
  const label: Record<string, string> = {
    nppes: "NPPES NPI Registry (no key)",
    cms_mcd: "CMS Medicare Coverage Database (LCD/NCD, no key)",
    openfda: "openFDA NDC",
    umls: "UMLS / SNOMED (needs key)",
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Zap className="h-5 w-5 text-primary" /> Free public APIs
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          NPPES, CMS Coverage and openFDA need no key; UMLS needs the free NLM key above. Test
          connectivity from the server:
        </p>
        <Button size="sm" variant="outline" onClick={() => m.mutate()} disabled={m.isPending}>
          {m.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Zap className="mr-2 h-4 w-4" />
          )}{" "}
          Test all
        </Button>
        {m.data && (
          <ul className="space-y-1 text-sm">
            {Object.entries(m.data).map(([k, v]) => (
              <li key={k} className="flex items-center gap-2">
                {v.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-green-600" />
                ) : (
                  <XCircle className="h-4 w-4 text-destructive" />
                )}
                <span className="font-medium">{label[k] ?? k}</span>
                <span className="text-muted-foreground">{v.detail}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function UpgradePacks() {
  const qc = useQueryClient();
  const listFn = useServerFn(listUpgradePacks);
  const applyFn = useServerFn(applyUpgradePack);
  const rollbackFn = useServerFn(rollbackUpgradePack);
  const [busy, setBusy] = useState(false);
  const { data } = useQuery({ queryKey: ["upgrade-packs"], queryFn: () => listFn() });
  const refresh = () => qc.invalidateQueries({ queryKey: ["upgrade-packs"] });

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) return void toast.error("Please choose a .zip file");
    setBusy(true);
    const t = toast.loading(`Uploading ${file.name}…`);
    try {
      const safe = file.name.replace(/[^A-Za-z0-9._-]/g, "_");
      const path = `packs/${Date.now()}-${safe}`;
      const up = await supabase.storage
        .from("upgrade-packs")
        .upload(path, file, { contentType: "application/zip", upsert: false });
      if (up.error) throw new Error(up.error.message);
      toast.loading("Validating and applying…", { id: t });
      const r = await applyFn({ data: { storagePath: path, filename: file.name } });
      if (r.status === "applied")
        toast.success(`${r.name} ${r.version} applied (${r.summary.applied.length} item(s))`, {
          id: t,
        });
      else if (r.status === "archived")
        toast.message("Full-project zip archived - redeploy it to activate the code changes.", {
          id: t,
        });
      else
        toast.error(
          `Not applied: ${r.summary.warnings[0] ?? r.summary.skipped[0]?.reason ?? "see history"}`,
          { id: t },
        );
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed", { id: t });
    } finally {
      setBusy(false);
    }
  };

  const rb = useMutation({
    mutationFn: (id: string) => rollbackFn({ data: { id } }),
    onSuccess: () => {
      toast.success("Rolled back");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <PackageOpen className="h-5 w-5 text-primary" /> Upgrade packs (upload .zip)
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Upload an upgrade <code>.zip</code> directly. A pack with a <code>manifest.json</code> is
          applied live: ICD-10-CM Excludes1 (CMS tabular XML), add-on code tables, NCCI MUE/PTP CSVs
          (into Turso), CARC/RARC tables and prompt overrides. A full-project zip is archived for
          redeploy (server code cannot be swapped at runtime). Pack contents are data only - nothing
          inside is executed.
        </p>
        <div>
          <Label htmlFor="pack" className="sr-only">
            Upgrade zip
          </Label>
          <Input
            id="pack"
            type="file"
            accept=".zip,application/zip"
            disabled={busy}
            onChange={(e) => {
              void onFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          {busy && (
            <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" /> Working…
            </p>
          )}
        </div>
        {data && (
          <div className="rounded-md border p-3 text-xs text-muted-foreground">
            Active rules: version <b>{data.active.rules_version}</b> · {data.active.excludes1}{" "}
            Excludes1 rules · {data.active.addons} add-on overrides · prompt overrides:{" "}
            {data.active.prompt_overrides.join(", ") || "none"}
          </div>
        )}
        <div className="space-y-2">
          {(data?.packs ?? []).map((p) => (
            <div
              key={p.id}
              className="flex items-start justify-between gap-3 rounded-md border p-3 text-sm"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <UploadCloud className="h-4 w-4 text-muted-foreground" />
                  <span className="font-medium">{p.name}</span>
                  <Badge variant="outline">{p.version}</Badge>
                  <Badge
                    variant={
                      p.status === "applied"
                        ? "default"
                        : p.status === "failed"
                          ? "destructive"
                          : "secondary"
                    }
                  >
                    {p.status}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {new Date(p.created_at).toLocaleString()}
                  </span>
                </div>
                {p.error && <p className="mt-1 text-xs text-destructive">{p.error}</p>}
                {Array.isArray(p.summary?.applied) && p.summary.applied.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
                    {p.summary.applied.map((a: { entry: string; detail: string }) => (
                      <li key={a.entry}>{a.detail}</li>
                    ))}
                  </ul>
                )}
                {Array.isArray(p.summary?.skipped) && p.summary.skipped.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-xs text-amber-600">
                    {p.summary.skipped.map((a: { entry: string; reason: string }) => (
                      <li key={a.entry}>
                        {a.entry}: {a.reason}
                      </li>
                    ))}
                  </ul>
                )}
                {Array.isArray(p.summary?.warnings) &&
                  p.summary.warnings.map((w: string) => (
                    <p key={w} className="mt-1 text-xs text-amber-600">
                      {w}
                    </p>
                  ))}
              </div>
              {p.status === "applied" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={rb.isPending}
                  onClick={() => rb.mutate(p.id)}
                >
                  <Undo2 className="mr-1 h-4 w-4" /> Rollback
                </Button>
              )}
            </div>
          ))}
          {data && data.packs.length === 0 && (
            <p className="text-sm text-muted-foreground">No packs uploaded yet.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
