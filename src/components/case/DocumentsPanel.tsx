import { OcrReviewList } from "./OcrReviewList";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { supabase } from "@/integrations/supabase/client";
import { useServerFn } from "@tanstack/react-start";
import {
  registerDocument,
  saveClientOcr,
  getDocumentUrl,
  deleteDocument,
  getDocumentDetail,
} from "@/lib/documents.functions";
import { useOcrQueue, type QueueItem } from "@/lib/ocr/useOcrQueue";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { updateCasePayer } from "@/lib/cases.functions";
import { runCodingPipeline } from "@/lib/coding.functions";
import { PAYER_OPTIONS } from "@/lib/payerOptions";
import {
  PreUploadBillingModal,
  type BillingContextSelection,
} from "@/components/PreUploadBillingModal";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import {
  Upload,
  FileText,
  Trash2,
  PlayCircle,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Sparkles,
  ScanText,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

type Doc = {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number | null;
  ocr_status: string;
  ocr_error: string | null;
};

const ACCEPT = "application/pdf,image/*,text/plain";

export function DocumentsPanel({
  caseId,
  documents,
  onChanged,
  hasReport,
  payer: payerProp,
}: {
  caseId: string;
  documents: Doc[];
  onChanged: () => void;
  hasReport: boolean;
  payer: string | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const registerFn = useServerFn(registerDocument);
  const saveOcrFn = useServerFn(saveClientOcr);
  const urlFn = useServerFn(getDocumentUrl);
  const deleteFn = useServerFn(deleteDocument);
  const codeFn = useServerFn(runCodingPipeline);
  const detailFn = useServerFn(getDocumentDetail);
  const updatePayerFn = useServerFn(updateCasePayer);
  const [uploading, setUploading] = useState(false);
  const [sendFullText, setSendFullText] = useState(false);
  const [billingModalOpen, setBillingModalOpen] = useState(false);
  const ocrQueue = useOcrQueue(
    (args) => saveOcrFn({ data: args }),
    () => onChanged(),
  );
  const [openDocId, setOpenDocId] = useState<string | null>(null);
  const [payer, setPayer] = useState<string>(payerProp ?? "");
  useEffect(() => {
    setPayer(payerProp ?? "");
  }, [payerProp]);

  const setPayerMut = useMutation({
    mutationFn: (value: string) => updatePayerFn({ data: { caseId, payer: value || null } }),
    onSuccess: () => {
      toast.success("Payer updated — coding will use this payer's guidelines");
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const retryOcr = useMutation({
    mutationFn: async (doc: Doc) => {
      const { url, mime_type, filename } = await urlFn({ data: { documentId: doc.id } });
      const blob = await (await fetch(url)).blob();
      ocrQueue.enqueue([
        { documentId: doc.id, file: new File([blob], filename, { type: mime_type }) },
      ]);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const del = useMutation({
    mutationFn: (documentId: string) => deleteFn({ data: { documentId } }),
    onSuccess: () => {
      toast.success("Deleted");
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const code = useMutation({
    mutationFn: () => codeFn({ data: { caseId, sendFullText } }),
    onSuccess: () => {
      toast.success("Coding report generated");
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const onFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const { data: userData } = await supabase.auth.getUser();
      const userId = userData.user?.id;
      if (!userId) throw new Error("Not signed in");
      const jobs: { documentId: string; file: File }[] = [];
      for (const file of Array.from(files)) {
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
        jobs.push({ documentId: reg.id, file });
      }
      onChanged();
      ocrQueue.enqueue(jobs);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const readyForCoding = documents.some((d) => d.ocr_status === "done");
  const showOverlay = uploading || code.isPending;

  return (
    <div className="relative space-y-4">
      {showOverlay && <ProcessingOverlay stage={code.isPending ? "coding" : "uploading"} />}
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          onFiles(e.target.files);
          if (inputRef.current) inputRef.current.value = "";
        }}
      />
      <Card>
        <CardContent className="p-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="font-semibold">Upload medical records</h3>
              <p className="text-sm text-muted-foreground">
                PDF, images, or plain text. Text is extracted in your browser (free) — scanned pages
                are OCR'd automatically.
              </p>
            </div>
            <Button type="button" onClick={() => setBillingModalOpen(true)} disabled={uploading}>
              <Upload className="mr-2 h-4 w-4" />
              {uploading ? "Uploading…" : "Upload"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <PreUploadBillingModal
        open={billingModalOpen}
        onClose={() => setBillingModalOpen(false)}
        onConfirm={(selection: BillingContextSelection) => {
          setBillingModalOpen(false);
          setPayer(selection.payerName);
          setPayerMut.mutate(selection.payerName);
          setTimeout(() => inputRef.current?.click(), 50);
        }}
      />

      <OcrQueueCard items={ocrQueue.items} onClear={ocrQueue.clearFinished} />

      {documents.length > 0 && (
        <div className="grid gap-2">
          {documents.map((d) => (
            <Card key={d.id} className="transition-colors hover:bg-accent/40">
              <CardContent className="flex items-center gap-3 p-3">
                <button
                  type="button"
                  onClick={() => setOpenDocId(d.id)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{d.filename}</p>
                    <p className="text-xs text-muted-foreground">
                      {d.mime_type} · {d.size_bytes ? Math.round(d.size_bytes / 1024) + " KB" : ""}{" "}
                      · Click to view details
                    </p>
                    {d.ocr_error && <p className="mt-1 text-xs text-destructive">{d.ocr_error}</p>}
                  </div>
                </button>
                <OcrBadge status={d.ocr_status} />
                {d.ocr_status !== "done" &&
                  !ocrQueue.items.some(
                    (q) =>
                      q.id === d.id &&
                      (q.stage === "pending" || q.stage === "extracting" || q.stage === "ocr"),
                  ) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={retryOcr.isPending}
                      onClick={() => retryOcr.mutate(d)}
                    >
                      Retry OCR
                    </Button>
                  )}
                <Button variant="ghost" size="icon" onClick={() => del.mutate(d.id)}>
                  <Trash2 className="h-4 w-4 text-muted-foreground" />
                </Button>
              </CardContent>
              {d.ocr_status === "done" && (
                <div className="px-3 pb-3">
                  <OcrReviewList documentId={d.id} onChanged={() => onChanged()} />
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      <DocumentDetailDialog
        documentId={openDocId}
        onClose={() => setOpenDocId(null)}
        detailFn={detailFn}
      />

      <Card className={readyForCoding ? "border-primary/40 bg-primary/5" : ""}>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
          <div className="min-w-[240px] flex-1">
            <h3 className="font-semibold">
              {hasReport ? "Re-run coding" : "Generate coding report"}
            </h3>
            <p className="text-sm text-muted-foreground">
              Runs clinical extraction and the full coding pipeline (ICD-10, ICD-11, CPT, HCPCS,
              modifiers, units, DX pointers, validation).
            </p>
          </div>
          <div className="w-full sm:w-60">
            <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" /> Payer for coding
            </p>
            <Select
              value={payer}
              onValueChange={(v) => {
                setPayer(v);
                setPayerMut.mutate(v);
              }}
            >
              <SelectTrigger aria-label="Select payer for coding">
                <SelectValue placeholder="Select payer (optional)" />
              </SelectTrigger>
              <SelectContent>
                {PAYER_OPTIONS.map((p) => (
                  <SelectItem key={p} value={p}>
                    {p === "General" ? "General (All Commercial Payers)" : p}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Medicare plans check LCD/NCD articles; Commercial / General uses standard billing
              guidelines.
            </p>
          </div>
          <div className="flex w-full items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2 sm:w-60">
            <div className="min-w-0">
              <p className="text-xs font-semibold">Send full text to AI</p>
              <p className="text-[11px] text-muted-foreground">
                {sendFullText ? "Uses more tokens" : "Token saver: clinical sections only"}
              </p>
            </div>
            <Switch
              checked={sendFullText}
              onCheckedChange={setSendFullText}
              aria-label="Send full text to AI"
            />
          </div>
          <Button
            disabled={!readyForCoding || code.isPending || ocrQueue.busy}
            onClick={() => code.mutate()}
          >
            {code.isPending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Coding…
              </>
            ) : (
              <>
                <PlayCircle className="mr-2 h-4 w-4" />
                {hasReport ? "Re-code" : "Run coding"}
              </>
            )}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

function OcrBadge({ status }: { status: string }) {
  if (status === "done")
    return (
      <Badge variant="secondary" className="gap-1">
        <CheckCircle2 className="h-3 w-3" />
        OCR done
      </Badge>
    );
  if (status === "processing")
    return (
      <Badge variant="outline" className="gap-1">
        <Loader2 className="h-3 w-3 animate-spin" />
        OCR…
      </Badge>
    );
  if (status === "error")
    return (
      <Badge variant="destructive" className="gap-1">
        <AlertCircle className="h-3 w-3" />
        OCR error
      </Badge>
    );
  return <Badge variant="outline">Pending</Badge>;
}

function DocumentDetailDialog({
  documentId,
  onClose,
  detailFn,
}: {
  documentId: string | null;
  onClose: () => void;
  detailFn: (args: { data: { documentId: string } }) => Promise<{
    id: string;
    filename: string;
    mime_type: string;
    size_bytes: number | null;
    doc_type: string | null;
    ocr_status: string;
    ocr_error: string | null;
    ocr_text: string | null;
    created_at: string;
    previewUrl: string | null;
  }>;
}) {
  const open = !!documentId;
  const { data, isLoading, error } = useQuery({
    queryKey: ["document-detail", documentId],
    queryFn: () => {
      if (!documentId) throw new Error("Document id is required.");
      return detailFn({ data: { documentId } });
    },
    enabled: open,
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="truncate">{data?.filename ?? "Document details"}</DialogTitle>
          <DialogDescription>
            {data ? (
              <span>
                {data.mime_type} ·{" "}
                {data.size_bytes ? Math.round(data.size_bytes / 1024) + " KB" : "—"} · Uploaded{" "}
                {new Date(data.created_at).toLocaleString()}
                {data.doc_type ? ` · ${data.doc_type}` : ""}
              </span>
            ) : (
              <span>Loading…</span>
            )}
          </DialogDescription>
        </DialogHeader>

        {isLoading && <p className="text-sm text-muted-foreground">Loading document…</p>}
        {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}

        {data && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <OcrBadge status={data.ocr_status} />
              {data.previewUrl && (
                <a
                  href={data.previewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                >
                  <ExternalLink className="h-3 w-3" /> Open original
                </a>
              )}
            </div>

            {data.ocr_error && (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                {data.ocr_error}
              </div>
            )}

            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Extracted text
              </p>
              <ScrollArea className="h-[400px] rounded-md border bg-muted/30 p-3">
                <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed">
                  {data.ocr_text?.trim() || "No OCR text yet. Run or retry OCR to extract."}
                </pre>
              </ScrollArea>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ProcessingOverlay({ stage }: { stage: "uploading" | "coding" }) {
  const config = {
    uploading: {
      title: "Uploading documents",
      desc: "Sending files to secure storage…",
      icon: Upload,
    },
    ocr: {
      title: "Running OCR",
      desc: "Transcribing your medical records page by page…",
      icon: ScanText,
    },
    coding: {
      title: "Coding in progress",
      desc: "Clinical extraction and full coding pipeline are running. Twice-checking for missed E&M / office visit codes…",
      icon: Sparkles,
    },
  }[stage];
  const Icon = config.icon;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-6 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border bg-card p-8 text-center shadow-2xl">
        <div className="relative mx-auto mb-4 h-16 w-16">
          <div className="absolute inset-0 animate-ping rounded-full bg-primary/25" />
          <div className="relative flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Icon className="h-7 w-7" />
          </div>
        </div>
        <h3 className="text-lg font-semibold">{config.title}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{config.desc}</p>
        <div className="mt-5 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>Please keep this tab open…</span>
        </div>
        <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-primary/15">
          <div className="h-full w-1/2 animate-pulse bg-primary" />
        </div>
      </div>
    </div>
  );
}

const STAGE_LABEL: Record<QueueItem["stage"], string> = {
  pending: "Pending",
  extracting: "Extracting Text",
  ocr: "Running OCR",
  completed: "Completed",
  error: "Error",
};

function OcrQueueCard({ items, onClear }: { items: QueueItem[]; onClear: () => void }) {
  if (items.length === 0) return null;
  const hasDone = items.some((i) => i.stage === "completed");
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <ScanText className="h-4 w-4 text-primary" /> Browser OCR queue
            <span className="text-xs font-normal text-muted-foreground">
              · runs locally, zero AI credits
            </span>
          </h3>
          {hasDone && (
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={onClear}>
              Clear completed
            </Button>
          )}
        </div>
        {items.map((it) => (
          <div key={it.id} className="space-y-1">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate">{it.name}</span>
              <Badge
                variant={
                  it.stage === "error"
                    ? "destructive"
                    : it.stage === "completed"
                      ? "secondary"
                      : "outline"
                }
                className="shrink-0 gap-1"
              >
                {(it.stage === "extracting" || it.stage === "ocr") && (
                  <Loader2 className="h-3 w-3 animate-spin" />
                )}
                {it.stage === "completed" && <CheckCircle2 className="h-3 w-3" />}
                {it.stage === "error" && <AlertCircle className="h-3 w-3" />}
                {STAGE_LABEL[it.stage]}
              </Badge>
            </div>
            <Progress value={it.pct} className="h-1.5" />
            <p className="text-[11px] text-muted-foreground">
              {it.stage === "error" && <span className="text-destructive">{it.error}</span>}
              {(it.stage === "extracting" || it.stage === "ocr") &&
                it.totalPages > 0 &&
                `Page ${it.page} of ${it.totalPages}${it.message ? ` · ${it.message}` : ""}`}
              {it.stage === "completed" && it.stats && (
                <>
                  {it.stats.pageCount} page{it.stats.pageCount === 1 ? "" : "s"}
                  {it.stats.ocrPages > 0
                    ? ` · ${it.stats.ocrPages} scanned page${it.stats.ocrPages === 1 ? "" : "s"} OCR'd`
                    : " · native text only"}
                  {it.stats.originalChars > 0 &&
                    !it.stats.fellBack &&
                    ` · token saver trimmed ${Math.max(0, Math.round((1 - it.stats.filteredChars / it.stats.originalChars) * 100))}%`}
                  {it.stats.fellBack && " · no clinical sections detected, full text kept"}
                </>
              )}
            </p>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
