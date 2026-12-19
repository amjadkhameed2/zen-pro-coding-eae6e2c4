import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { zipSync } from "fflate";
import { useDeferredValue, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  CalendarDays,
  ChevronRight,
  Download,
  FileText,
  Folder,
  FolderOpen,
  FolderTree,
  Loader2,
  Search,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { listCases } from "@/lib/cases.functions";
import { getFolderFiles } from "@/lib/folders.functions";
import {
  buildFolderTree,
  countPatients,
  filterCases,
  folderPath,
  safeFolderName,
  uniqueName,
  type FolderCase,
} from "@/lib/patient-folders";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/patients")({
  // `q` is optional so plain <Link to="/patients"> works; the page treats a missing q as "".
  validateSearch: (search: Record<string, unknown>): { q?: string } =>
    typeof search["q"] === "string" && search["q"] ? { q: search["q"] } : {},
  head: () => ({
    meta: [
      { title: "Patient Folders — ZenPro Coding" },
      {
        name: "description",
        content:
          "Browse and search patient records organised by Year, Month, Date and Patient name.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PatientFoldersPage,
});

type Scope = { label: string; cases: FolderCase[] };

function PatientFoldersPage() {
  const q = Route.useSearch().q ?? "";
  const navigate = useNavigate({ from: "/patients" });
  const listFn = useServerFn(listCases);
  const filesFn = useServerFn(getFolderFiles);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const deferredQuery = useDeferredValue(q);

  const {
    data: cases = [],
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ["cases"],
    queryFn: () => listFn(),
  });

  const filtered = useMemo(
    () => filterCases(cases as FolderCase[], deferredQuery),
    [cases, deferredQuery],
  );
  const tree = useMemo(() => buildFolderTree(filtered), [filtered]);
  const searching = deferredQuery.trim().length > 0;

  // While searching, every folder that contains a match is shown expanded.
  const isOpen = (key: string) => searching || open.has(key);
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const allKeys = useMemo(() => {
    const keys: string[] = [];
    for (const y of tree) {
      keys.push(y.key);
      for (const m of y.months) {
        keys.push(m.key);
        for (const d of m.dates) {
          keys.push(d.key);
          for (const p of d.patients) keys.push(p.key);
        }
      }
    }
    return keys;
  }, [tree]);

  const setQuery = (value: string) => navigate({ search: { q: value }, replace: true });

  const downloadZip = async ({ label, cases: scope }: Scope) => {
    if (scope.length === 0) return;
    setBusy(label);
    const t = toast.loading(`Preparing ${label}…`);
    try {
      const byId = new Map(scope.map((c) => [c.id, c]));
      const links: Array<{ caseId: string; filename: string; url: string }> = [];
      const ids = scope.map((c) => c.id);
      for (let i = 0; i < ids.length; i += 100) {
        const res = await filesFn({ data: { caseIds: ids.slice(i, i + 100) } });
        links.push(...res.files);
      }
      if (links.length === 0) {
        toast.info("No stored files found in this folder.", { id: t });
        return;
      }

      const taken = new Map<string, Set<string>>();
      const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
      let done = 0;
      for (const f of links) {
        const c = byId.get(f.caseId);
        if (!c) continue;
        const dir = folderPath(c);
        const names = taken.get(dir) ?? new Set<string>();
        taken.set(dir, names);
        const res = await fetch(f.url);
        if (!res.ok) throw new Error(`Could not download ${f.filename} (HTTP ${res.status}).`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        entries[`${dir}/${uniqueName(safeFolderName(f.filename, "file"), names)}`] = [
          bytes,
          { level: 0 },
        ];
        done += 1;
        toast.loading(`Preparing ${label}… (${done}/${links.length})`, { id: t });
      }

      const blob = new Blob([zipSync(entries) as BlobPart], { type: "application/zip" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${safeFolderName(label, "patient-folders")}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      toast.success(
        `Downloaded ${done} file${done === 1 ? "" : "s"} in Year/Month/Date/Patient folders.`,
        { id: t },
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Download failed", { id: t });
    } finally {
      setBusy(null);
    }
  };

  const total = (cases as FolderCase[]).length;

  return (
    <div className="min-h-screen bg-background">
      <AppHeader />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary">
                <FolderTree className="h-5 w-5" />
              </span>
              Patient folders
            </h1>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Every record is filed automatically as{" "}
              <span className="font-medium text-foreground">
                Year / Month / Date / Patient name
              </span>
              . The date is the date of service (or the upload date when it is not documented).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setOpen(new Set(allKeys))}
              disabled={tree.length === 0}
            >
              Expand all
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setOpen(new Set())}
              disabled={tree.length === 0}
            >
              Collapse all
            </Button>
            <Button
              size="sm"
              onClick={() =>
                downloadZip({
                  label: searching ? `Search - ${q.trim()}` : "All patient folders",
                  cases: filtered,
                })
              }
              disabled={filtered.length === 0 || busy !== null}
            >
              {busy ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Download className="mr-2 h-4 w-4" />
              )}
              Download ZIP
            </Button>
          </div>
        </div>

        <div className="relative mt-6">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search patient name, document number, payer, date (e.g. 2026-12) …"
            aria-label="Search patients"
            className="h-12 rounded-xl bg-card pl-10 pr-10 text-base shadow-sm"
            autoFocus
          />
          {q && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" />
            {countPatients(filtered)} patient{countPatients(filtered) === 1 ? "" : "s"}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5" />
            {filtered.length}
            {searching ? ` of ${total}` : ""} record{filtered.length === 1 ? "" : "s"}
          </span>
        </div>

        <div className="mt-5 overflow-hidden rounded-2xl border bg-card shadow-sm">
          {isLoading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-10 rounded-lg" />
              ))}
            </div>
          ) : isError ? (
            <p className="p-10 text-center text-sm text-destructive">
              {error instanceof Error ? error.message : "Could not load patient folders."}
            </p>
          ) : tree.length === 0 ? (
            <EmptyState searching={searching} query={q} onClear={() => setQuery("")} />
          ) : (
            <ul role="tree" className="divide-y">
              {tree.map((year) => (
                <li key={year.key} role="treeitem" aria-expanded={isOpen(year.key)}>
                  <FolderRow
                    depth={0}
                    open={isOpen(year.key)}
                    onToggle={() => toggle(year.key)}
                    label={year.name}
                    count={year.caseCount}
                    busy={busy === `Year ${year.name}`}
                    onZip={() =>
                      downloadZip({
                        label: `Year ${year.name}`,
                        cases: year.months.flatMap((m) =>
                          m.dates.flatMap((d) => d.patients.flatMap((p) => p.cases)),
                        ),
                      })
                    }
                  />
                  {isOpen(year.key) && (
                    <ul role="group" className="border-t bg-muted/20">
                      {year.months.map((month) => (
                        <li key={month.key} role="treeitem" aria-expanded={isOpen(month.key)}>
                          <FolderRow
                            depth={1}
                            open={isOpen(month.key)}
                            onToggle={() => toggle(month.key)}
                            label={month.name}
                            count={month.caseCount}
                            busy={busy === `${year.name} ${month.name}`}
                            onZip={() =>
                              downloadZip({
                                label: `${year.name} ${month.name}`,
                                cases: month.dates.flatMap((d) =>
                                  d.patients.flatMap((p) => p.cases),
                                ),
                              })
                            }
                          />
                          {isOpen(month.key) && (
                            <ul role="group">
                              {month.dates.map((date) => (
                                <li key={date.key} role="treeitem" aria-expanded={isOpen(date.key)}>
                                  <FolderRow
                                    depth={2}
                                    open={isOpen(date.key)}
                                    onToggle={() => toggle(date.key)}
                                    label={date.name}
                                    icon={<CalendarDays className="h-4 w-4 text-primary/80" />}
                                    count={date.caseCount}
                                    busy={busy === date.name}
                                    onZip={() =>
                                      downloadZip({
                                        label: date.name,
                                        cases: date.patients.flatMap((p) => p.cases),
                                      })
                                    }
                                  />
                                  {isOpen(date.key) && (
                                    <ul role="group">
                                      {date.patients.map((patient) => (
                                        <li
                                          key={patient.key}
                                          role="treeitem"
                                          aria-expanded={isOpen(patient.key)}
                                        >
                                          <FolderRow
                                            depth={3}
                                            open={isOpen(patient.key)}
                                            onToggle={() => toggle(patient.key)}
                                            label={patient.name}
                                            icon={<UserRound className="h-4 w-4 text-primary" />}
                                            count={patient.cases.length}
                                            strong
                                            busy={busy === `${patient.name} ${date.name}`}
                                            onZip={() =>
                                              downloadZip({
                                                label: `${patient.name} ${date.name}`,
                                                cases: patient.cases,
                                              })
                                            }
                                          />
                                          {isOpen(patient.key) && (
                                            <ul role="group" className="pb-1">
                                              {patient.cases.map((c) => (
                                                <li key={c.id} role="treeitem">
                                                  <Link
                                                    to="/cases/$caseId"
                                                    params={{ caseId: c.id }}
                                                    className="group flex items-center gap-3 py-2 pr-4 text-sm transition hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
                                                    style={{ paddingLeft: "6.75rem" }}
                                                  >
                                                    <FileText className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary" />
                                                    <span className="min-w-0 flex-1 truncate">
                                                      <span className="font-medium">{c.title}</span>
                                                      <span className="ml-2 text-xs text-muted-foreground">
                                                        {[
                                                          c.document_number &&
                                                            `Doc #${c.document_number}`,
                                                          c.payer,
                                                        ]
                                                          .filter(Boolean)
                                                          .join(" · ")}
                                                      </span>
                                                    </span>
                                                    <StatusBadge status={c.status} />
                                                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground opacity-0 transition group-hover:opacity-100" />
                                                  </Link>
                                                </li>
                                              ))}
                                            </ul>
                                          )}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <p className="mt-4 text-xs text-muted-foreground">
          Folders are generated from each record&apos;s patient name and date, so they update
          automatically after extraction. &quot;Download ZIP&quot; saves the original files in the
          same Year/Month/Date/Patient structure.
        </p>
      </main>
    </div>
  );
}

function FolderRow({
  depth,
  open,
  onToggle,
  label,
  count,
  icon,
  strong,
  onZip,
  busy,
}: {
  depth: number;
  open: boolean;
  onToggle: () => void;
  label: string;
  count: number;
  icon?: React.ReactNode;
  strong?: boolean;
  onZip: () => void;
  busy?: boolean;
}) {
  return (
    <div
      className="group flex items-center gap-1 pr-3 transition hover:bg-accent/50"
      style={{ paddingLeft: `${depth * 1.25 + 0.5}rem` }}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-label={`${open ? "Collapse" : "Expand"} ${label}`}
        className="flex min-w-0 flex-1 items-center gap-2 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
          aria-hidden="true"
        />
        {icon ??
          (open ? (
            <FolderOpen className="h-4 w-4 shrink-0 text-primary" />
          ) : (
            <Folder className="h-4 w-4 shrink-0 text-primary/80" />
          ))}
        <span className={cn("truncate text-sm", strong ? "font-semibold" : "font-medium")}>
          {label}
        </span>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
          {count}
        </span>
      </button>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8 opacity-60 transition group-hover:opacity-100 focus-visible:opacity-100"
        onClick={onZip}
        disabled={busy}
        aria-label={`Download ${label} as ZIP`}
        title="Download this folder as ZIP"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
      </Button>
    </div>
  );
}

function EmptyState({
  searching,
  query,
  onClear,
}: {
  searching: boolean;
  query: string;
  onClear: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-primary/10 text-primary">
        <FolderTree className="h-7 w-7" />
      </span>
      {searching ? (
        <>
          <p className="font-medium">No patient matches “{query}”</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Try a different spelling, or search by document number, payer or a date like 2026-12.
          </p>
          <Button variant="outline" size="sm" onClick={onClear}>
            Clear search
          </Button>
        </>
      ) : (
        <>
          <p className="font-medium">No patient folders yet</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Upload a medical record. Once the patient name and date of service are extracted, the
            record appears here under Year / Month / Date / Patient.
          </p>
          <Link to="/cases">
            <Button size="sm">Upload documents</Button>
          </Link>
        </>
      )}
    </div>
  );
}
