import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listCases, createCase, deleteCase } from "@/lib/cases.functions";
import { registerDocument, saveClientOcr } from "@/lib/documents.functions";
import { OcrEngine, extractFileText } from "@/lib/ocr/clientOcr";
import { runCodingPipeline } from "@/lib/coding.functions";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { StatusBadge } from "@/components/StatusBadge";
import { folderPath, type FolderCase } from "@/lib/patient-folders";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PAYER_OPTIONS } from "@/lib/payerOptions";
import {
  PreUploadBillingModal,
  type BillingContextSelection,
} from "@/components/PreUploadBillingModal";
import { AppHeader } from "@/components/AppHeader";
import {
  Upload,
  FileText,
  Trash2,
  Sparkles,
  Loader2,
  History,
  ChevronRight,
  ShieldCheck,
  FolderTree,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { format } from "date-fns";

export const Route = createFileRoute("/_authenticated/cases/")({
  head: () => ({
    meta: [
      { title: "Upload Medical Records — ZenPro Coding" },
      {
        name: "description",
        content:
          "Upload medical records for browser OCR, clinical extraction, and evidence-backed coding.",
      },
      { property: "og:title", content: "Upload Medical Records — ZenPro Coding" },
      {
        property: "og:description",
        content:
          "Upload medical records for browser OCR, clinical extraction, and evidence-backed coding.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: CasesList,
});

function CasesList() {
  const navigate = useNavigate();
  const listFn = useServerFn(listCases);
  const createFn = useServerFn(createCase);
  const deleteFn = useServerFn(deleteCase);
  const registerFn = useServerFn(registerDocument);
  const saveOcrFn = useServerFn(saveClientOcr);
  const codeFn = useServerFn(runCodingPipeline);
  const [processing, setProcessing] = useState<string[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [payer, setPayer] = useState<string>("");
  const [billingModalOpen, setBillingModalOpen] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[] | null>(null);

  const {
    data: cases = [],
    refetch,
    isLoading,
  } = useQuery({
    queryKey: ["cases"],
    queryFn: () => listFn(),
    refetchInterval: (q) => {
      const rows = q.state.data as Array<{ status: string }> | undefined;
      return rows?.some((c) => c.status === "processing" || c.status === "draft") ? 4000 : false;
    },
  });

  const processFiles = async (
    files: File[],
    selectedPayer?: string,
    billing?: { claimForm?: "CMS-1500" | "UB-04"; placeOfService?: string },
  ) => {
    if (files.length === 0) return;
    const effectivePayer = (selectedPayer ?? payer).trim();
    // createCase requires a payer; fail early with a clear message instead of a validation error per file.
    if (!effectivePayer) {
      toast.error("Choose a payer / insurance first.");
      setPendingFiles(files);
      setBillingModalOpen(true);
      return;
    }
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData.user?.id;
    if (!userId) {
      toast.error("Not signed in");
      return;
    }

    const engine = new OcrEngine();
    for (const file of files) {
      const label = file.name;
      const key = `${Date.now()}-${label}`;
      setProcessing((p) => [...p, key]);
      const t = toast.loading(`Uploading ${label}…`);
      try {
        const res = await createFn({
          data: {
            title: label,
            payer: effectivePayer,
            claim_form: billing?.claimForm ?? "CMS-1500",
            place_of_service: billing?.placeOfService ?? "11",
          },
        });
        const caseId = res.id;
        const path = `${userId}/${caseId}/${Date.now()}-${file.name}`;
        const { error: upErr } = await supabase.storage.from("case-documents").upload(path, file, {
          contentType: file.type || "application/octet-stream",
          upsert: false,
        });
        if (upErr) throw new Error(upErr.message);

        const reg = await registerFn({
          data: {
            caseId,
            filename: file.name,
            mime_type: file.type || "application/octet-stream",
            storage_path: path,
            size_bytes: file.size,
          },
        });

        toast.loading(`Reading ${label}…`, { id: t });
        try {
          await saveOcrFn({ data: { documentId: reg.id, status: "processing" } });
          const out = await extractFileText(file, engine, (p) =>
            toast.loading(
              p.stage === "ocr"
                ? `Running OCR on ${label} (page ${p.page}/${p.totalPages})…`
                : `Extracting text from ${label} (page ${p.page}/${p.totalPages})…`,
              { id: t },
            ),
          );
          await saveOcrFn({
            data: {
              documentId: reg.id,
              status: "done",
              text: out.text,
              filteredText: out.filter.text,
              pageCount: out.pageCount,
              ocrPages: out.ocrPages,
            },
          });
        } catch (ocrErr) {
          const msg = ocrErr instanceof Error ? ocrErr.message : "OCR failed";
          await saveOcrFn({ data: { documentId: reg.id, status: "error", error: msg } }).catch(
            () => undefined,
          );
          throw new Error(msg);
        }

        toast.loading(`Extracting patient / DOS and coding ${label}…`, { id: t });
        await codeFn({ data: { caseId } });

        toast.success(`${label} — coded`, { id: t });
        refetch();
      } catch (e) {
        toast.error(`${label}: ${e instanceof Error ? e.message : "failed"}`, { id: t });
      } finally {
        setProcessing((p) => p.filter((x) => x !== key));
      }
    }
    await engine.dispose();
    refetch();
  };

  const onFiles = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    processFiles(Array.from(list));
  };

  const deleteMut = useMutation({
    mutationFn: (caseId: string) => deleteFn({ data: { caseId } }),
    onSuccess: () => {
      toast.success("Deleted");
      refetch();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const isProcessing = processing.length > 0;

  return (
    <div className="min-h-screen bg-background">
      <AppHeader />
      <div className="mx-auto max-w-6xl px-6 py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight">Upload documents</h1>
          <p className="text-sm text-muted-foreground">
            Drop medical records — patient name, document number, and date of service are extracted
            automatically, then diagnoses (ICD-10) and procedures (CPT/HCPCS) are coded with DX
            pointers per line.
          </p>
        </div>

        <div className="mb-6 flex flex-wrap items-center gap-4 rounded-xl border bg-card p-5 shadow-sm">
          <div className="w-full sm:w-64">
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Payer / insurance
            </p>
            <Select value={payer} onValueChange={setPayer}>
              <SelectTrigger aria-label="Select payer">
                <SelectValue placeholder="Select payer for this upload" />
              </SelectTrigger>
              <SelectContent>
                {PAYER_OPTIONS.map((p) => (
                  <SelectItem key={p} value={p}>
                    {p === "General" ? "General (All Commercial Payers)" : p}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <p className="flex min-w-[220px] flex-1 items-center gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
            Medicare plans apply Medicare LCD, NCD & CMS coverage articles. Commercial / General
            payers use standard general billing guidelines.
          </p>
        </div>

        {/* Hidden file input kept OUTSIDE the dropzone div so programmatic click never re-triggers the modal */}
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="application/pdf,image/*,text/plain"
          className="hidden"
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => {
            onFiles(e.target.files);
            if (inputRef.current) inputRef.current.value = "";
          }}
        />

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const dropped = Array.from(e.dataTransfer.files || []);
            if (dropped.length > 0) {
              setPendingFiles(dropped);
              setBillingModalOpen(true);
            }
          }}
          onClick={() => {
            setPendingFiles(null);
            setBillingModalOpen(true);
          }}
          className={`mb-8 cursor-pointer rounded-xl border-2 border-dashed p-10 text-center transition ${
            dragOver
              ? "border-primary bg-primary/5"
              : "border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/30"
          }`}
        >
          <Upload className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
          <p className="text-base font-medium">Drop files here or click to browse</p>
          <p className="mt-1 text-xs text-muted-foreground">
            PDF, images, or plain text · multiple files supported · OCR + coding runs automatically
          </p>
        </div>

        {isProcessing && (
          <div className="mb-6 flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <span>
              Processing {processing.length} file{processing.length > 1 ? "s" : ""} — extraction and
              coding in progress. You can add more files while these run.
            </span>
          </div>
        )}

        <div className="mb-3 flex items-center gap-2">
          <History className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            History ({cases.length})
          </h2>
        </div>

        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : cases.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <FileText className="h-8 w-8 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">
                No documents yet. Drop files above — an entry will appear here for each processed
                record.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3">
            {cases.map((c) => (
              <Card
                key={c.id}
                role="link"
                tabIndex={0}
                aria-label={`View details for ${c.title}`}
                className="cursor-pointer transition hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => navigate({ to: "/cases/$caseId", params: { caseId: c.id } })}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    navigate({ to: "/cases/$caseId", params: { caseId: c.id } });
                  }
                }}
              >
                <CardContent className="flex items-center justify-between p-4">
                  <div className="flex min-w-0 flex-1 items-center gap-4">
                    <div className="grid h-10 w-10 place-items-center rounded-md bg-primary/10">
                      {c.status === "processing" ? (
                        <Loader2 className="h-4 w-4 animate-spin text-primary" />
                      ) : c.status === "coded" ? (
                        <Sparkles className="h-4 w-4 text-primary" />
                      ) : (
                        <FileText className="h-4 w-4 text-muted-foreground" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate font-medium">{c.title}</p>
                        <StatusBadge status={c.status} />
                      </div>
                      <p className="mt-1 truncate text-xs text-muted-foreground">
                        {[
                          c.patient_ref && `Patient: ${c.patient_ref}`,
                          c.document_number && `Doc #: ${c.document_number}`,
                          c.date_of_service && `DOS: ${format(new Date(c.date_of_service), "PP")}`,
                          c.specialty,
                          c.payer,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "Awaiting extraction…"}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-muted-foreground/80">
                        <FolderTree className="h-3 w-3 shrink-0" />
                        {folderPath(c as FolderCase)}
                      </p>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {format(new Date(c.updated_at), "PP")}
                    </span>
                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="ml-2"
                    aria-label={`Delete ${c.title}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (confirm("Delete this entry and all its documents?"))
                        deleteMut.mutate(c.id);
                    }}
                  >
                    <Trash2 className="h-4 w-4 text-muted-foreground" />
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      <PreUploadBillingModal
        open={billingModalOpen}
        onClose={() => {
          setBillingModalOpen(false);
          setPendingFiles(null);
        }}
        onConfirm={(selection: BillingContextSelection) => {
          setBillingModalOpen(false);
          setPayer(selection.payerName);
          if (pendingFiles && pendingFiles.length > 0) {
            const filesToRun = pendingFiles;
            setPendingFiles(null);
            processFiles(filesToRun, selection.payerName, {
              claimForm: selection.claimForm,
              placeOfService: selection.placeOfService,
            });
          } else {
            setTimeout(() => inputRef.current?.click(), 50);
          }
        }}
      />
    </div>
  );
}
