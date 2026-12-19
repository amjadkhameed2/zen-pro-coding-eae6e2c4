import {
  createFileRoute,
  Link,
  useNavigate,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { deleteCase, getCase, updateCasePayer } from "@/lib/cases.functions";
import { runCodingPipeline } from "@/lib/coding.functions";
import { COMMERCIAL_PAYER_OPTIONS, MEDICARE_PAYER_OPTIONS } from "@/lib/payerOptions";
import { AppHeader } from "@/components/AppHeader";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { DocumentsPanel } from "@/components/case/DocumentsPanel";
import { ExtractedPanel } from "@/components/case/ExtractedPanel";
import { CodingReportPanel } from "@/components/case/CodingReportPanel";
import { ComplianceChecksPanel } from "@/components/case/ComplianceChecksPanel";
import { ChatPanel } from "@/components/case/ChatPanel";
import { EraReviewPanel } from "@/components/case/EraReviewPanel";
import type { Demographics, Insurance, EncounterMeta, Conflict } from "@/lib/reportValidation";
import { Badge } from "@/components/ui/badge";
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
  ArrowLeft,
  FileText,
  FileCheck2,
  ShieldAlert,
  Sparkles,
  MessageSquare,
  Loader2,
  Trash2,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { reportLovableError } from "@/lib/lovable-error-reporting";

export const Route = createFileRoute("/_authenticated/cases/$caseId")({
  head: () => ({
    meta: [
      { title: "Case Workspace — ZenPro Coding" },
      {
        name: "description",
        content:
          "Review medical documents, extracted clinical data, coding reports, and denial guidance.",
      },
      { property: "og:title", content: "Case Workspace — ZenPro Coding" },
      {
        property: "og:description",
        content:
          "Review medical documents, extracted clinical data, coding reports, and denial guidance.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  errorComponent: CaseWorkspaceError,
  component: CaseWorkspace,
});

function CaseWorkspaceError({ error, reset }: ErrorComponentProps) {
  useEffect(() => {
    reportLovableError(error, { boundary: "case_workspace" });
  }, [error]);

  return (
    <div className="min-h-screen bg-background">
      <AppHeader />
      <div className="mx-auto max-w-md px-6 py-16 text-center">
        <h1 className="text-xl font-semibold">This case could not be displayed</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The case is still saved. Try loading it again, or return to your case list.
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <Button onClick={reset}>Try again</Button>
          <Link to="/cases">
            <Button variant="outline">Back to cases</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}

function CaseWorkspace() {
  const { caseId } = Route.useParams();
  const { isAdmin } = Route.useRouteContext();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const getFn = useServerFn(getCase);
  const deleteFn = useServerFn(deleteCase);
  const updatePayerFn = useServerFn(updateCasePayer);
  const recodeFn = useServerFn(runCodingPipeline);

  const [showExtracted, setShowExtracted] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  useEffect(() => {
    const read = () => setShowExtracted(localStorage.getItem("zc:show-extracted") === "1");
    read();
    const handler = () => read();
    window.addEventListener("zc:toggle-extracted", handler);
    window.addEventListener("storage", handler);
    return () => {
      window.removeEventListener("zc:toggle-extracted", handler);
      window.removeEventListener("storage", handler);
    };
  }, []);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["case", caseId],
    queryFn: () => getFn({ data: { caseId } }),
    refetchInterval: (q) => {
      const d = q.state.data as
        { caseRow?: { status?: string }; documents?: { ocr_status: string }[] } | undefined;
      const status = d?.caseRow?.status;
      const anyProcessing = d?.documents?.some((doc) => doc.ocr_status === "processing");
      return status === "processing" || anyProcessing ? 2500 : false;
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteFn({ data: { caseId } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["cases"] });
      toast.success("Case and all associated reports deleted");
      await navigate({ to: "/cases" });
    },
    onError: (deleteError: Error) => toast.error(deleteError.message),
  });

  // Part 6.3: Changing payer automatically re-runs the coding pipeline with the new ruleset
  const payerChangeMutation = useMutation({
    mutationFn: async (newPayer: string) => {
      await updatePayerFn({ data: { caseId, payer: newPayer } });
      const hasTranscribedDocs = (data?.documents ?? []).some((d) => d.ocr_status === "done");
      if (hasTranscribedDocs) {
        await recodeFn({ data: { caseId, sendFullText: true } });
      }
    },
    onSuccess: async () => {
      toast.success("Payer updated and coding report regenerated under the new ruleset.");
      await refetch();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const isProcessing =
    data?.caseRow.status === "processing" ||
    payerChangeMutation.isPending ||
    (data?.documents ?? []).some((d) => d.ocr_status === "processing");

  return (
    <div className="min-h-screen bg-background">
      <div className="no-print">
        <AppHeader />
      </div>
      <div className="mx-auto max-w-6xl px-6 py-6">
        <div className="no-print mb-4 flex items-center gap-3">
          <Link to="/cases">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="mr-1 h-4 w-4" />
              Back
            </Button>
          </Link>
          <Button
            variant="destructive"
            size="sm"
            className="ml-auto"
            disabled={deleteMutation.isPending}
            onClick={() => setConfirmDeleteOpen(true)}
          >
            {deleteMutation.isPending ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="mr-1 h-4 w-4" />
            )}
            Delete case
          </Button>
        </div>

        <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete “{data?.caseRow.title ?? "this case"}”?</AlertDialogTitle>
              <AlertDialogDescription>
                This permanently removes the case, uploaded documents, extracted clinical data,
                coding reports, and chat history. This action is logged and cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={() => deleteMutation.mutate()}
              >
                Delete permanently
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {isLoading || !data ? (
          error ? (
            <NotAllowed403 message={error instanceof Error ? error.message : "Access denied."} />
          ) : (
            <p className="text-sm text-muted-foreground">Loading case…</p>
          )
        ) : (
          <>
            <div className="no-print">
              <CaseHeader
                caseRow={data.caseRow}
                extracted={data.extracted}
                isRecoding={payerChangeMutation.isPending}
                onChangePayer={(newPayer) => payerChangeMutation.mutate(newPayer)}
              />
            </div>

            {isProcessing && <ProcessingBanner />}

            <Tabs defaultValue="report">
              <TabsList
                className={`no-print mb-2 grid h-auto w-full grid-cols-2 gap-1 rounded-xl bg-muted/60 p-1.5 ${showExtracted ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}
              >
                <TabTrigger
                  value="report"
                  icon={<Sparkles className="h-4 w-4" />}
                  label="ZenPro Coding"
                />
                <TabTrigger
                  value="denial"
                  icon={<ShieldAlert className="h-4 w-4" />}
                  label="ZenPro Denial Assist"
                />
                <TabTrigger
                  value="documents"
                  icon={<FileText className="h-4 w-4" />}
                  label={`Documents (${data.documents.length})`}
                />
                {showExtracted && (
                  <TabTrigger
                    value="extracted"
                    icon={<FileCheck2 className="h-4 w-4" />}
                    label="Extracted"
                  />
                )}
                <TabTrigger
                  value="chat"
                  icon={<MessageSquare className="h-4 w-4" />}
                  label="ZenPro AI"
                />
              </TabsList>
              <TabsContent value="report" className="pt-4">
                <CodingReportPanel
                  report={data.report}
                  caseId={caseId}
                  caseTitle={data.caseRow.title}
                  caseMeta={{
                    patient_ref:
                      (
                        data.extracted?.data as
                          { demographics?: { patient_ref?: string | null } } | undefined
                      )?.demographics?.patient_ref ?? data.caseRow.patient_ref,
                    date_of_service: data.caseRow.date_of_service,
                    specialty: data.caseRow.specialty,
                    document_number: data.caseRow.document_number,
                    demographics:
                      (data.extracted?.data as { demographics?: Demographics } | undefined)
                        ?.demographics ?? null,
                    insurance: {
                      ...((data.extracted?.data as { insurance?: Insurance } | undefined)
                        ?.insurance ?? {}),
                      payer:
                        data.caseRow.payer ??
                        (data.extracted?.data as { insurance?: Insurance } | undefined)?.insurance
                          ?.payer ??
                        null,
                    },
                    encounter:
                      (data.extracted?.data as { encounter?: EncounterMeta } | undefined)
                        ?.encounter ?? null,
                    conflicts:
                      (data.extracted?.data as { data_conflicts?: Conflict[] } | undefined)
                        ?.data_conflicts ?? null,
                  }}
                />
                {data.report && (
                  <div className="mt-4">
                    <ComplianceChecksPanel
                      caseId={caseId}
                      reportVersion={data.report.version}
                      isAdmin={isAdmin}
                    />
                  </div>
                )}
              </TabsContent>
              <TabsContent value="denial" className="pt-4">
                <EraReviewPanel caseId={caseId} />
              </TabsContent>
              <TabsContent value="documents" className="pt-4">
                <DocumentsPanel
                  caseId={caseId}
                  documents={data.documents}
                  onChanged={refetch}
                  hasReport={!!data.report}
                  payer={data.caseRow.payer}
                />
              </TabsContent>
              {showExtracted && (
                <TabsContent value="extracted" className="pt-4">
                  <ExtractedPanel extracted={data.extracted} />
                </TabsContent>
              )}
              <TabsContent value="chat" className="pt-4">
                <ChatPanel caseId={caseId} />
              </TabsContent>
            </Tabs>
          </>
        )}
      </div>
    </div>
  );
}

function NotAllowed403({ message }: { message: string }) {
  return (
    <div className="mx-auto max-w-md rounded-xl border border-destructive/30 bg-destructive/5 p-10 text-center">
      <ShieldAlert className="mx-auto mb-3 h-10 w-10 text-destructive" />
      <h1 className="text-2xl font-semibold">403 — Not allowed</h1>
      <p className="mt-2 text-sm text-muted-foreground">{message}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Records are private. You can only open cases you created.
      </p>
      <Link to="/cases" className="mt-6 inline-block">
        <Button variant="outline">Back to my cases</Button>
      </Link>
    </div>
  );
}

function TabTrigger({
  value,
  icon,
  label,
}: {
  value: string;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <TabsTrigger
      value={value}
      className="flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium text-muted-foreground transition-all data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm"
    >
      {icon}
      <span className="truncate">{label}</span>
    </TabsTrigger>
  );
}

function ProcessingBanner() {
  return (
    <div className="no-print mb-4 overflow-hidden rounded-xl border border-primary/30 bg-gradient-to-r from-primary/10 via-accent/40 to-primary/10 shadow-sm">
      <div className="flex items-center gap-4 p-5">
        <div className="relative">
          <div className="absolute inset-0 animate-ping rounded-full bg-primary/30" />
          <div className="relative flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        </div>
        <div className="flex-1">
          <p className="text-sm font-semibold">Processing your documents…</p>
          <p className="text-xs text-muted-foreground">
            Running OCR, clinical extraction and the coding pipeline. This usually takes 20–60
            seconds.
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-primary/15">
            <div className="h-full w-1/3 animate-pulse bg-primary/60" />
          </div>
        </div>
      </div>
    </div>
  );
}

function CaseHeader({
  caseRow,
  extracted,
  isRecoding,
  onChangePayer,
}: {
  caseRow: {
    title: string;
    patient_ref: string | null;
    document_number: string | null;
    date_of_service: string | null;
    specialty: string | null;
    payer: string | null;
    status: string;
  };
  extracted: { data: unknown } | null;
  isRecoding: boolean;
  onChangePayer: (newPayer: string) => void;
}) {
  const demo = (extracted?.data as { demographics?: Demographics } | undefined)?.demographics;
  const patientName =
    demo?.patient_name ||
    demo?.patient_ref ||
    caseRow.patient_ref ||
    caseRow.title ||
    "Unknown patient";
  const dob = demo?.date_of_birth || demo?.dob || null;
  const caseNumber = caseRow.document_number || "—";
  const allPayers = [...MEDICARE_PAYER_OPTIONS, ...COMMERCIAL_PAYER_OPTIONS];

  return (
    <div className="mb-6 rounded-xl border bg-card p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Patient
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">{patientName}</h1>
          <div className="mt-3 flex flex-wrap items-end gap-x-8 gap-y-2 text-sm">
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Date of Birth</p>
              <p className="font-medium">
                {dob || "—"}
                {demo?.age ? ` (${demo.age}${demo.sex ? " " + demo.sex : ""})` : ""}
              </p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Case Number</p>
              <p className="font-mono font-medium">{caseNumber}</p>
            </div>
            {caseRow.date_of_service && (
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">
                  Date of Service
                </p>
                <p className="font-medium">{caseRow.date_of_service}</p>
              </div>
            )}
            {caseRow.specialty && (
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Specialty</p>
                <p className="font-medium">{caseRow.specialty}</p>
              </div>
            )}
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground flex items-center gap-1">
                Payer Ruleset
                {isRecoding && <RefreshCw className="h-3 w-3 animate-spin text-primary" />}
              </p>
              <select
                aria-label="Payer Ruleset"
                disabled={isRecoding}
                value={caseRow.payer ?? ""}
                onChange={(e) => {
                  if (e.target.value && e.target.value !== caseRow.payer) {
                    onChangePayer(e.target.value);
                  }
                }}
                className="mt-0.5 rounded-md border border-input bg-background px-2.5 py-1 text-sm font-medium"
              >
                {!caseRow.payer && <option value="">Select payer…</option>}
                {caseRow.payer && !allPayers.includes(caseRow.payer as never) && (
                  <option value={caseRow.payer}>{caseRow.payer}</option>
                )}
                <optgroup label="Medicare (LCD / NCD Active)">
                  {MEDICARE_PAYER_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Commercial (Standard Guidelines)">
                  {COMMERCIAL_PAYER_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>
          </div>
        </div>
        <Badge variant="outline" className="uppercase">
          {caseRow.status}
        </Badge>
      </div>
    </div>
  );
}
