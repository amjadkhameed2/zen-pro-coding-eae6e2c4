import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useServerFn } from "@tanstack/react-start";
import {
  Printer,
  Download,
  AlertTriangle,
  Sparkles,
  Table2,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Ban,
  ShieldAlert,
} from "lucide-react";
import { recordAuditEvent } from "@/lib/audit.functions";
import {
  validateReportFields,
  MISSING,
  type Demographics,
  type Insurance,
  type EncounterMeta,
  type Conflict,
  type FieldCheck,
} from "@/lib/reportValidation";
import { toast } from "sonner";
import { RcmSummaryPanel } from "./RcmSummaryPanel";
import { Cms1500ClaimPreview } from "../Cms1500ClaimPreview";
import type { BillableClaim, ValidationResult } from "@/lib/rcm/billable-claim";

type Diagnosis = {
  icd10_cm: string;
  icd10_description: string;
  icd11?: string | null;
  icd11_description?: string | null;
  status: string;
  evidence_quote: string;
  source_ref?: string | null;
  reasoning: string;
  confidence: string;
  supports_medical_necessity?: boolean;
  evidence_verified?: boolean;
};
type Procedure = {
  line_number: number;
  cpt?: string | null;
  hcpcs?: string | null;
  description: string;
  modifiers?: { code: string; rationale: string }[];
  units?: { value: number; rationale: string; source: string };
  dx_pointers: number[];
  place_of_service?: string | null;
  evidence_quote: string;
  source_ref?: string | null;
  reasoning: string;
  confidence: string;
  evidence_verified?: boolean;
};
type ScrubCheck = {
  check: string;
  category?: string;
  status: "PASS" | "WARNING" | "ERROR";
  detail: string;
  fix: string;
};
type RejectedCode = { code: string; description?: string; reason: string; rule_ref?: string };
type CodeReview = {
  code: string;
  code_type?: string;
  verdict?: string;
  active_for_dos?: boolean | null;
  guideline_refs?: string[];
  issue?: string | null;
  required_change?: string | null;
};
type GuidelineCheck = {
  area: string;
  status: "PASS" | "WARNING" | "FAIL" | "FIXED";
  detail: string;
  fix?: string;
};
type DenialRisk = { line?: number | null; risk: string; likelihood?: string; prevention?: string };
type ComplianceValidation = {
  overall?: "VALIDATED" | "FIX_REQUIRED" | "NOT_BILLABLE" | string;
  payer_ruleset?: string;
  code_reviews?: CodeReview[];
  guideline_checks?: GuidelineCheck[];
  denial_risks?: DenialRisk[];
  required_changes?: string[];
};
type Report = {
  billable_claim?: BillableClaim;
  validation_result?: ValidationResult;
  diagnoses?: Diagnosis[];
  primary_diagnosis_index?: number;
  procedures?: Procedure[];
  sequencing_rationale?: string;
  final_recommendation?: {
    verdict: "READY_TO_BILL" | "FIX_FIRST" | "FIX_REQUIRED" | "CANNOT_CODE_SAFELY";
    statement: string;
    missing_items?: string[];
  };
  scrubbing?: { checks?: ScrubCheck[] };
  rejected_codes?: RejectedCode[];
  documentation_gaps?: {
    area: string;
    description: string;
    impact_on_coding: string;
    severity: string;
  }[];
  confidence_score?: {
    value: number;
    label: string;
    uncertainties?: string[];
    how_to_resolve?: string;
  };
  denial_risk?: { level: "Low" | "Medium" | "Moderate" | "High"; top_reasons?: string[] };
  overall_confidence?: string;
  coder_summary?: string;
  compliance_validation?: ComplianceValidation;
};

const confColor: Record<string, string> = {
  "Very High": "bg-emerald-50 text-emerald-800 border-emerald-200",
  High: "bg-emerald-50 text-emerald-800 border-emerald-200",
  Moderate: "bg-amber-50 text-amber-800 border-amber-200",
  Low: "bg-orange-50 text-orange-800 border-orange-200",
  "Unable to Determine": "bg-red-50 text-red-800 border-red-200",
};

function verdictStyles(verdict: string) {
  switch (verdict) {
    case "READY_TO_BILL":
      return "border-emerald-300 bg-emerald-50 text-emerald-900";
    case "CANNOT_CODE_SAFELY":
      return "border-red-300 bg-red-50 text-red-900";
    default:
      return "border-amber-300 bg-amber-50 text-amber-900";
  }
}
function verdictLabel(verdict: string) {
  switch (verdict) {
    case "READY_TO_BILL":
      return "Ready to bill";
    case "CANNOT_CODE_SAFELY":
      return "Cannot code safely — documentation missing";
    default:
      return "Fix these items first";
  }
}
function scrubBadge(status: ScrubCheck["status"]) {
  if (status === "PASS")
    return (
      <Badge className="gap-1 border-emerald-200 bg-emerald-50 text-emerald-800">
        <CheckCircle2 className="h-3 w-3" />
        Pass
      </Badge>
    );
  if (status === "WARNING")
    return (
      <Badge className="gap-1 border-amber-200 bg-amber-50 text-amber-800">
        <AlertCircle className="h-3 w-3" />
        Warning
      </Badge>
    );
  return (
    <Badge className="gap-1 border-red-200 bg-red-50 text-red-800">
      <XCircle className="h-3 w-3" />
      Error
    </Badge>
  );
}
function fieldBadge(status: FieldCheck["status"]) {
  if (status === "ok")
    return <Badge className="border-emerald-200 bg-emerald-50 text-emerald-800">Verified</Badge>;
  if (status === "missing")
    return <Badge className="border-slate-200 bg-slate-50 text-slate-600">Not found</Badge>;
  if (status === "conflict")
    return <Badge className="border-orange-200 bg-orange-50 text-orange-800">Conflict</Badge>;
  return <Badge className="border-red-200 bg-red-50 text-red-800">Invalid</Badge>;
}

export function CodingReportPanel({
  report,
  caseTitle,
  caseId,
  caseMeta,
}: {
  report: { report: unknown; version: number; created_at: string; model: string | null } | null;
  caseTitle: string;
  caseId?: string;
  caseMeta?: {
    patient_ref?: string | null;
    date_of_service?: string | null;
    specialty?: string | null;
    document_number?: string | null;
    coded_at?: string | null;
    demographics?: Demographics | null;
    insurance?: Insurance | null;
    encounter?: EncounterMeta | null;
    conflicts?: Conflict[] | null;
  };
}) {
  const auditFn = useServerFn(recordAuditEvent);
  if (!report) {
    return (
      <Card>
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          No coding report yet. Upload records, wait for OCR, then run coding from the Documents
          tab.
        </CardContent>
      </Card>
    );
  }
  const r = report.report as Report;
  const canonical = r.billable_claim;
  const vr = r.validation_result ?? canonical?.validation_result;

  // Law 1: Render from canonical BillableClaim when present so UI/JSON/Excel/PDF always agree
  const procedures: Procedure[] = canonical
    ? canonical.procedures.map((line) => {
        const rawMatch = (r.procedures ?? []).find((p) => p.line_number === line.line_number);
        return {
          line_number: line.line_number,
          cpt: line.code_type === "CPT" ? line.code : null,
          hcpcs: line.code_type === "HCPCS" ? line.code : null,
          description: line.description || rawMatch?.description || "",
          modifiers: line.modifiers.map((m) => ({
            code: m,
            rationale:
              rawMatch?.modifiers?.find((rm) => rm.code === m)?.rationale ??
              "Rule-verified modifier",
          })),
          units: {
            value: line.units,
            rationale: rawMatch?.units?.rationale ?? "Verified units",
            source: rawMatch?.units?.source ?? "Claim line",
          },
          dx_pointers: line.dx_pointers_one_based,
          place_of_service: line.place_of_service,
          evidence_quote: line.evidence_quote,
          source_ref: rawMatch?.source_ref ?? null,
          reasoning: rawMatch?.reasoning ?? "",
          confidence: rawMatch?.confidence ?? "High",
          evidence_verified: line.evidence_verified,
        };
      })
    : (r.procedures ?? []);

  const diagnoses: Diagnosis[] = canonical
    ? canonical.diagnoses.map((d) => {
        const rawMatch = (r.diagnoses ?? []).find((rd) => rd.icd10_cm === d.icd10_cm);
        return {
          icd10_cm: d.icd10_cm,
          icd10_description: d.icd10_description,
          status: rawMatch?.status ?? "confirmed",
          evidence_quote: d.evidence_quote,
          source_ref: rawMatch?.source_ref ?? null,
          reasoning: rawMatch?.reasoning ?? "",
          confidence: rawMatch?.confidence ?? "High",
          supports_medical_necessity: rawMatch?.supports_medical_necessity ?? true,
          evidence_verified: d.evidence_verified,
        };
      })
    : (r.diagnoses ?? []);

  const primaryDxIndex = canonical
    ? canonical.primary_diagnosis_index_zero_based
    : Math.min(
        Math.max(0, Number(r.primary_diagnosis_index ?? 0) || 0),
        Math.max(0, diagnoses.length - 1),
      );

  const rejectedCodes: RejectedCode[] = canonical
    ? canonical.rejected.map((rej) => ({
        code: rej.code,
        description: rej.code_type,
        reason: `${rej.reason} (${rej.rule_ref})`,
        rule_ref: rej.rule_ref,
      }))
    : (r.rejected_codes ?? []);

  const fields = validateReportFields(
    caseMeta?.demographics,
    caseMeta?.insurance,
    caseMeta?.encounter,
    caseMeta?.conflicts,
  );
  const documentationGaps = r.documentation_gaps ?? [];
  const conflictRows = fields.filter((f) => f.status === "conflict");
  const scrubChecks = r.scrubbing?.checks ?? [];
  const errorCount = scrubChecks.filter((c) => c.status === "ERROR").length;
  const cv = r.compliance_validation;
  const warnCount = scrubChecks.filter((c) => c.status === "WARNING").length;

  const auditExport = (kind: string) => {
    auditFn({
      data: { action: `report.export.${kind}`, entityType: "case", entityId: caseId },
    }).catch(() => {});
  };

  const baseName = caseTitle.replace(/[^a-z0-9]+/gi, "_");

  const exportJson = () => {
    auditExport("json");
    const payload = {
      case: caseTitle,
      generated_at: report.created_at,
      version: report.version,
      billable_claim: canonical ?? { diagnoses, procedures, rejected: rejectedCodes },
      validation_result: vr ?? null,
      report: r,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${baseName}_ZenPro_Coding_v${report.version}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportCsv = () => {
    auditExport("excel");
    const esc = (v: unknown) => {
      const s = v == null ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows: string[] = [];
    rows.push("SECTION,FIELD,VALUE");
    for (const f of fields)
      rows.push(
        ["Patient fields", f.label, f.status === "ok" ? (f.value ?? "") : MISSING]
          .map(esc)
          .join(","),
      );
    rows.push("");
    rows.push("DX#,ICD-10-CM,Description,Primary,Evidence Verified,Source,Confidence");
    diagnoses.forEach((d, i) => {
      rows.push(
        [
          i + 1,
          d.icd10_cm,
          d.icd10_description,
          i === primaryDxIndex ? "Primary" : "Secondary",
          d.evidence_verified === false ? "Unverified" : "Verified",
          d.source_ref ?? "",
          d.confidence,
        ]
          .map(esc)
          .join(","),
      );
    });
    rows.push("");
    rows.push("Line,CPT/HCPCS,Description,Modifiers,Units,DX pointers,POS,Source,Confidence");
    procedures.forEach((p) => {
      rows.push(
        [
          p.line_number,
          p.cpt ? `CPT ${p.cpt}` : p.hcpcs ? `HCPCS ${p.hcpcs}` : "",
          p.description,
          (p.modifiers ?? []).map((m) => m.code).join(" "),
          p.units?.value ?? 1,
          (p.dx_pointers ?? []).join(" "),
          p.place_of_service ?? "",
          p.source_ref ?? "",
          p.confidence,
        ]
          .map(esc)
          .join(","),
      );
    });
    rows.push("");
    rows.push("Scrubbing check,Category,Status,Detail,Fix");
    scrubChecks.forEach((c) =>
      rows.push([c.check, c.category ?? "", c.status, c.detail, c.fix].map(esc).join(",")),
    );
    rows.push("");
    rows.push("Documentation gap,Severity,Description,Impact");
    (r.documentation_gaps ?? []).forEach((g) =>
      rows.push([g.area, g.severity, g.description, g.impact_on_coding].map(esc).join(",")),
    );
    const blob = new Blob(["\uFEFF" + rows.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${baseName}_ZenPro_Coding_v${report.version}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Excel-compatible CSV downloaded.");
  };

  const doPrint = () => {
    const reportEl = document.getElementById("printable-report");
    if (!reportEl) {
      window.print();
      return;
    }

    document.getElementById("zc-print-clone-wrap")?.remove();

    const MM_TO_PX = 96 / 25.4;
    const PAGE_W_MM = 194;
    const PAGE_H_MM = 281;
    const pageWpx = PAGE_W_MM * MM_TO_PX;
    const pageHpx = PAGE_H_MM * MM_TO_PX;

    const wrap = document.createElement("div");
    wrap.id = "zc-print-clone-wrap";

    const clone = reportEl.cloneNode(true) as HTMLElement;
    clone.id = "zc-print-clone";
    clone.setAttribute("aria-hidden", "true");
    clone.style.width = `${pageWpx}px`;
    clone.style.maxWidth = `${pageWpx}px`;

    wrap.style.position = "fixed";
    wrap.style.left = "-10000px";
    wrap.style.top = "0";
    wrap.style.visibility = "hidden";
    wrap.appendChild(clone);
    document.body.appendChild(wrap);

    let contentH = clone.scrollHeight;
    let scale = 1;
    if (contentH > pageHpx) {
      clone.classList.add("zc-compact");
      contentH = clone.scrollHeight;
      const fit = pageHpx / contentH;
      scale = fit >= 0.8 ? fit : 1;
    }

    wrap.style.position = "";
    wrap.style.left = "";
    wrap.style.top = "";
    wrap.style.visibility = "";

    clone.style.setProperty("--zc-print-width", `${PAGE_W_MM}mm`);
    clone.style.setProperty("--zc-print-scale", String(scale));
    if (scale < 1) wrap.style.height = `${contentH * scale}px`;

    document.body.classList.add("zc-print-mode");

    const cleanup = () => {
      document.body.classList.remove("zc-print-mode");
      wrap.remove();
      window.removeEventListener("afterprint", cleanup);
    };

    window.addEventListener("afterprint", cleanup);
    window.requestAnimationFrame(() => window.print());
  };

  const ptrBase = procedures.some((p) => (p.dx_pointers ?? []).includes(0)) ? 0 : 1;
  const maxPtrs = Math.min(
    7,
    Math.max(1, ...procedures.map((p) => (p.dx_pointers ?? []).length || 1)),
  );
  const dxCols = Array.from({ length: maxPtrs }, (_, i) => i);

  const patientNameField = fields.find((f) => f.field === "patient_name");
  const dobField = fields.find((f) => f.field === "date_of_birth");
  const patientName =
    patientNameField?.status === "ok"
      ? (patientNameField.value ?? MISSING)
      : caseMeta?.patient_ref || caseTitle || MISSING;
  const dob = dobField?.status === "ok" ? (dobField.value ?? MISSING) : MISSING;
  const dos = caseMeta?.date_of_service || MISSING;
  const specialty = caseMeta?.specialty || "—";
  const docNumber = caseMeta?.document_number || MISSING;
  const codingDone = report.created_at ? new Date(report.created_at).toLocaleDateString() : "—";
  const revisionDone = report.version > 1 ? `v${report.version}` : "—";

  // Law 5: Single ValidationResult drives top banner, score, and denial risk
  const verdict = vr?.verdict ?? r.final_recommendation?.verdict;
  const bannerStatement = vr?.banner_text ?? r.final_recommendation?.statement;
  const bannerItems = vr ? vr.denial_risk.reasons : (r.final_recommendation?.missing_items ?? []);
  const displayScore = vr ? vr.scores.clean_claim : r.confidence_score?.value;
  const displayDenialLevel = vr ? vr.denial_risk.level : r.denial_risk?.level;
  const displayDenialReasons = vr ? vr.denial_risk.reasons : (r.denial_risk?.top_reasons ?? []);

  const groupedScrub: Record<string, ScrubCheck[]> = {};
  for (const c of scrubChecks) {
    const key = c.category ?? "Other";
    (groupedScrub[key] ??= []).push(c);
  }

  return (
    <div className="space-y-4">
      {/* Action bar (screen only) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 shadow-sm">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          <span className="text-sm font-medium">Final billable coding report</span>
          {r.overall_confidence && (
            <Badge variant="outline" className={confColor[r.overall_confidence] ?? ""}>
              {r.overall_confidence}
            </Badge>
          )}
          <span className="text-xs text-muted-foreground">v{report.version}</span>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={exportJson}>
            <Download className="mr-2 h-4 w-4" />
            Export JSON
          </Button>
          <Button variant="outline" size="sm" onClick={exportCsv}>
            <Table2 className="mr-2 h-4 w-4" />
            Export Excel
          </Button>
          <Button size="sm" onClick={doPrint}>
            <Printer className="mr-2 h-4 w-4" />
            Print PDF
          </Button>
        </div>
      </div>

      {caseId && <RcmSummaryPanel report={report.report} caseId={caseId} />}
      <div className="no-print">
        <Cms1500ClaimPreview
          report={report.report}
          dos={caseMeta?.date_of_service ?? null}
          payer={caseMeta?.insurance?.payer ?? null}
          onExportJson={exportJson}
          onExportExcel={exportCsv}
          onPrintPdf={doPrint}
        />
      </div>

      {/* Printable report */}
      <div
        id="printable-report"
        className="zc-report relative overflow-hidden rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-sm"
      >
        {/* Watermark */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden select-none"
        >
          <span className="rotate-[-24deg] text-[7.5rem] font-black tracking-tight text-slate-900/[0.035] whitespace-nowrap">
            ZenPro Coding
          </span>
        </div>

        <div className="relative">
          {/* Final recommendation banner */}
          {verdict && (
            <div
              className={`zc-avoid-break mb-3 rounded-lg border px-4 py-3 ${verdictStyles(verdict)}`}
            >
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em]">
                Final recommendation
              </p>
              <p className="text-base font-bold">{verdictLabel(verdict)}</p>
              {bannerStatement && <p className="mt-0.5 text-[12px]">{bannerStatement}</p>}
              {bannerItems.length > 0 && (
                <ul className="mt-1 list-disc pl-5 text-[11px]">
                  {bannerItems.map((m, i) => (
                    <li key={i}>{m}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Confidence + denial risk */}
          <div className="mb-3 grid gap-3 md:grid-cols-2">
            {(displayScore !== undefined || r.confidence_score) && (
              <div className="zc-avoid-break rounded-lg bg-white px-4 py-2.5 ring-1 ring-slate-200">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Clean Claim &amp; Confidence Score
                </p>
                <p className="text-lg font-bold text-slate-900">
                  {displayScore ?? r.confidence_score?.value}/100{" "}
                  <span className="text-xs font-medium text-slate-500">
                    (
                    {verdict === "READY_TO_BILL"
                      ? "Verified"
                      : (r.confidence_score?.label ?? "Review required")}
                    )
                  </span>
                </p>
                {vr && (
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Coding Accuracy: {vr.scores.coding_accuracy}% · Documentation:{" "}
                    {vr.scores.documentation}%
                  </p>
                )}
              </div>
            )}
            {(displayDenialLevel || r.denial_risk) && (
              <div className="zc-avoid-break rounded-lg bg-white px-4 py-2.5 ring-1 ring-slate-200">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Denial risk
                </p>
                <p
                  className={`text-lg font-bold ${displayDenialLevel === "High" ? "text-red-700" : displayDenialLevel === "Medium" || displayDenialLevel === "Moderate" ? "text-amber-700" : "text-emerald-700"}`}
                >
                  {displayDenialLevel}
                </p>
                {displayDenialReasons.length > 0 && (
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    {displayDenialReasons.join("; ")}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Clinic address banner */}
          <div className="zc-clinic mb-3 flex items-center justify-between gap-4 rounded-lg bg-white px-5 py-3 ring-1 ring-slate-200">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-cyan-600 to-slate-700 text-white shadow-sm">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <p className="text-base font-bold tracking-tight text-slate-900">ZenPro Coding</p>
                <p className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                  AI-Powered Medical Coding
                </p>
              </div>
            </div>
            <div className="text-right text-[11px] leading-snug text-slate-700">
              <p className="font-semibold">(609) 371-5953</p>
              <p>753 Twin Rivers Dr N</p>
              <p>Hightstown, New Jersey (NJ), 08520</p>
            </div>
          </div>

          {/* Header banner */}
          <div className="zc-header mb-5 rounded-lg bg-gradient-to-r from-cyan-50/70 via-white to-slate-50 px-5 py-4 ring-1 ring-slate-200">
            <div className="flex items-center justify-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-cyan-600 to-slate-700 text-white shadow-sm">
                <Sparkles className="h-4.5 w-4.5" />
              </div>
              <div className="text-center">
                <p className="text-[9px] font-semibold uppercase tracking-[0.3em] text-slate-500">
                  Agent
                </p>
                <p className="text-xl font-bold tracking-tight text-slate-900">ZenPro Coding</p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-x-8 gap-y-1.5 text-sm md:grid-cols-2">
              <InfoRow label="Patient name" value={patientName} />
              <InfoRow label="ZenPro Coding DC" value={docNumber} />
              <InfoRow label="Patient Date of Birth" value={dob} />
              <InfoRow label="Speciality" value={specialty} />
              <InfoRow label="Date of Service" value={dos} />
              <InfoRow label="Coding Done" value={codingDone} />
              <InfoRow label="Revision Done" value={revisionDone} />
            </div>
          </div>

          {/* Field validation */}
          <div className="no-print mb-5 rounded-lg bg-white p-3 ring-1 ring-slate-200">
            <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
              <ShieldAlert className="h-3.5 w-3.5 text-primary" />
              Field check ({fields.filter((f) => f.status === "ok").length}/
              {fields.filter((f) => f.field !== "conflict").length} verified)
            </h3>
            <div className="grid gap-x-6 gap-y-1 text-[12px] md:grid-cols-2">
              {fields
                .filter((f) => f.field !== "conflict")
                .map((f) => (
                  <div
                    key={f.field}
                    className="flex items-center justify-between gap-2 border-b border-slate-100 py-0.5"
                  >
                    <span className="font-medium text-slate-600">{f.label}</span>
                    <span className="flex items-center gap-2 text-right">
                      <span className={f.status === "ok" ? "text-slate-900" : "text-slate-400"}>
                        {f.status === "ok" ? f.value : MISSING}
                      </span>
                      {fieldBadge(f.status)}
                    </span>
                  </div>
                ))}
            </div>
            {conflictRows.length > 0 && (
              <div className="mt-2 rounded-md border border-orange-200 bg-orange-50 p-2 text-[11px] text-orange-900">
                {conflictRows.map((c, i) => (
                  <p key={i}>⚠ {c.message}</p>
                ))}
              </div>
            )}
          </div>

          {/* CPT × DX pointer table */}
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
            CPT × DX Pointers
          </h3>
          <div className="mb-5 overflow-hidden rounded-lg ring-1 ring-slate-200">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-slate-100 text-slate-800">
                  <th className="px-3 py-2 text-left font-semibold">CPT</th>
                  <th className="px-3 py-2 text-center font-semibold" colSpan={dxCols.length}>
                    DX pointers
                  </th>
                </tr>
                <tr className="bg-slate-50 text-slate-600">
                  <th className="px-3 py-1 text-left text-[11px] font-medium"></th>
                  {dxCols.map((i) => (
                    <th key={i} className="px-2 py-1 text-center text-[11px] font-medium">
                      p{i + 1}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {procedures.length === 0 && (
                  <tr>
                    <td
                      colSpan={dxCols.length + 1}
                      className="px-3 py-4 text-center text-slate-500"
                    >
                      No procedures coded.
                    </td>
                  </tr>
                )}
                {procedures.map((p) => {
                  const codeStr = p.cpt ? p.cpt : p.hcpcs ? p.hcpcs : `Line ${p.line_number}`;
                  const mods = (p.modifiers ?? []).map((m) => m.code).join(", ");
                  return (
                    <tr
                      key={p.line_number}
                      className="border-t border-slate-100 odd:bg-white even:bg-slate-50/50"
                    >
                      <td className="px-3 py-2 align-top">
                        <div className="font-mono text-[13px] font-bold text-slate-900">
                          CPT {codeStr}
                        </div>
                        {mods && (
                          <div className="text-[10px] text-slate-500">
                            Mods: <span className="font-mono">{mods}</span>
                          </div>
                        )}
                        <div className="text-[10px] text-slate-400">
                          Units: {p.units?.value ?? 1}
                        </div>
                      </td>
                      {dxCols.map((idx) => {
                        const dxIdx = (p.dx_pointers ?? [])[idx];
                        const dx = dxIdx != null ? diagnoses[dxIdx - ptrBase] : null;
                        return (
                          <td key={idx} className="px-2 py-2 text-center align-top">
                            {dx ? (
                              <span
                                className="inline-block rounded-md bg-cyan-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-cyan-900 ring-1 ring-cyan-200"
                                title={dx.icd10_description}
                              >
                                {dx.icd10_cm}
                              </span>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* DX details + CPT details side by side */}
          <div className="mb-5 grid gap-4 md:grid-cols-2">
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
                DX Details
              </h3>
              <div className="space-y-1.5 rounded-lg bg-white p-3 ring-1 ring-slate-200">
                {diagnoses.length === 0 && <p className="text-xs text-slate-500">No diagnoses.</p>}
                {diagnoses.map((d, i) => (
                  <div key={i} className="rounded-md bg-slate-50/70 p-2 ring-1 ring-slate-100">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                        DX{i + 1}
                      </span>
                      <span className="font-mono text-[13px] font-bold text-slate-900">
                        {d.icd10_cm}
                      </span>
                      {i === primaryDxIndex && (
                        <span className="rounded bg-cyan-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-cyan-800">
                          Primary
                        </span>
                      )}
                      {d.evidence_verified === false && (
                        <span className="rounded bg-red-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-red-800">
                          Unverified Quote
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[12px] text-slate-700">{d.icd10_description}</p>
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      Source: {d.source_ref || "—"} · Evidence: "{d.evidence_quote}"
                    </p>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
                CPT Details
              </h3>
              <div className="space-y-1.5 rounded-lg bg-white p-3 ring-1 ring-slate-200">
                {procedures.length === 0 && (
                  <p className="text-xs text-slate-500">No procedures.</p>
                )}
                {procedures.map((p) => {
                  const codeStr = p.cpt
                    ? `CPT ${p.cpt}`
                    : p.hcpcs
                      ? `HCPCS ${p.hcpcs}`
                      : `Line ${p.line_number}`;
                  return (
                    <div
                      key={p.line_number}
                      className="rounded-md bg-slate-50/70 p-2 ring-1 ring-slate-100"
                    >
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="font-mono text-[13px] font-bold text-slate-900">
                          {codeStr}
                        </span>
                        {p.modifiers && p.modifiers.length > 0 && (
                          <span className="font-mono text-[10px] text-slate-500">
                            {p.modifiers.map((m) => m.code).join(", ")}
                          </span>
                        )}
                        {p.evidence_verified === false && (
                          <span className="rounded bg-red-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-red-800">
                            Unverified Quote
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[12px] text-slate-700">{p.description}</p>
                      <p className="mt-0.5 text-[10px] text-slate-400">
                        Units: {p.units?.value ?? 1}
                        {p.units?.source ? ` · ${p.units.source}` : ""}
                        {p.place_of_service ? ` · POS ${p.place_of_service}` : ""}
                      </p>
                      <p className="mt-0.5 text-[10px] text-slate-400">
                        Source: {p.source_ref || "—"} · Evidence: "{p.evidence_quote}"
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Scrubbing results */}
          <div className="zc-avoid-break mb-5">
            <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              Scrubbing Results
              {verdict === "READY_TO_BILL" ? (
                <Badge className="border-emerald-200 bg-emerald-50 text-emerald-800">
                  All passed
                </Badge>
              ) : errorCount > 0 ? (
                <Badge variant="destructive">
                  {errorCount} error{errorCount > 1 ? "s" : ""}
                </Badge>
              ) : warnCount > 0 ? (
                <Badge className="border-amber-200 bg-amber-50 text-amber-800">
                  {warnCount} warning{warnCount > 1 ? "s" : ""}
                </Badge>
              ) : (
                <Badge className="border-emerald-200 bg-emerald-50 text-emerald-800">
                  All passed
                </Badge>
              )}
            </h3>
            <div className="rounded-lg bg-white p-3 ring-1 ring-slate-200">
              {scrubChecks.length === 0 && (
                <p className="text-xs text-slate-500">No scrubbing checks recorded.</p>
              )}
              {Object.entries(groupedScrub).map(([cat, checks]) => (
                <div key={cat} className="mb-2 last:mb-0">
                  <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {cat}
                  </p>
                  <ul className="space-y-1">
                    {checks.map((c, i) => (
                      <li key={i} className="flex items-start gap-2 text-[12px] leading-snug">
                        {scrubBadge(c.status)}
                        <span>
                          <span className="font-semibold text-slate-900">{c.check}:</span>{" "}
                          <span className="text-slate-700">{c.detail}</span>
                          {c.fix && <span className="text-slate-500"> — Fix: {c.fix}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>

          {/* Compliance validation */}
          {cv && (
            <div className="zc-avoid-break mb-5">
              <h3 className="mb-2 flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
                <ShieldAlert className="h-3.5 w-3.5 text-primary" />
                Compliance Validation
                {(cv.overall === "VALIDATED" || cv.overall === "READY_TO_BILL") && (
                  <Badge className="border-emerald-200 bg-emerald-50 text-emerald-800">
                    Validated
                  </Badge>
                )}
                {cv.overall === "FIX_REQUIRED" && (
                  <Badge className="border-amber-200 bg-amber-50 text-amber-800">
                    Review required
                  </Badge>
                )}
                {cv.overall === "NOT_BILLABLE" && <Badge variant="destructive">Not billable</Badge>}
                {cv.payer_ruleset && (
                  <span className="text-[10px] font-medium normal-case text-slate-400">
                    Ruleset: {cv.payer_ruleset}
                  </span>
                )}
              </h3>
              <div className="rounded-lg bg-white p-3 ring-1 ring-slate-200">
                <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Guideline checks
                </p>
                <ul className="space-y-1">
                  {(cv.guideline_checks ?? []).length === 0 && (
                    <li className="text-[12px] text-slate-500">No guideline checks recorded.</li>
                  )}
                  {(cv.guideline_checks ?? []).map((c, i) => (
                    <li key={i} className="flex items-start gap-2 text-[12px] leading-snug">
                      {c.status === "PASS" || c.status === "FIXED" ? (
                        <Badge className="gap-1 border-emerald-200 bg-emerald-50 text-emerald-800">
                          <CheckCircle2 className="h-3 w-3" />
                          {c.status === "FIXED" ? "Fixed" : "Pass"}
                        </Badge>
                      ) : c.status === "FAIL" ? (
                        <Badge className="gap-1 border-red-200 bg-red-50 text-red-800">
                          <XCircle className="h-3 w-3" />
                          Fail
                        </Badge>
                      ) : (
                        <Badge className="gap-1 border-amber-200 bg-amber-50 text-amber-800">
                          <AlertCircle className="h-3 w-3" />
                          Warning
                        </Badge>
                      )}
                      <span>
                        <span className="font-semibold text-slate-900">{c.area}:</span>{" "}
                        <span className="text-slate-700">{c.detail}</span>
                        {c.fix && <span className="text-slate-500"> — Fix: {c.fix}</span>}
                      </span>
                    </li>
                  ))}
                </ul>

                {(cv.code_reviews ?? []).length > 0 && (
                  <>
                    <p className="mb-1 mt-3 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Code-by-code verdicts
                    </p>
                    <div className="overflow-x-auto rounded-md ring-1 ring-slate-100">
                      <table className="w-full border-collapse text-[11px]">
                        <thead>
                          <tr className="bg-slate-50 text-slate-600">
                            <th className="px-2 py-1 text-left font-semibold">Code</th>
                            <th className="px-2 py-1 text-left font-semibold">Verdict</th>
                            <th className="px-2 py-1 text-left font-semibold">Rules checked</th>
                            <th className="px-2 py-1 text-left font-semibold">Issue / change</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(cv.code_reviews ?? []).map((c, i) => (
                            <tr key={i} className="border-t border-slate-100">
                              <td className="px-2 py-1 align-top font-mono font-bold text-slate-900">
                                {c.code}
                                {c.code_type && (
                                  <span className="ml-1 font-sans text-[9px] font-medium text-slate-400">
                                    {c.code_type}
                                  </span>
                                )}
                              </td>
                              <td className="px-2 py-1 align-top">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ring-1 ${c.verdict === "VALID" ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : c.verdict === "NOT_BILLABLE" ? "bg-red-50 text-red-800 ring-red-200" : "bg-amber-50 text-amber-800 ring-amber-200"}`}
                                >
                                  {c.verdict ?? "REVIEW"}
                                </span>
                              </td>
                              <td className="px-2 py-1 align-top text-slate-600">
                                {(c.guideline_refs ?? []).join("; ") || "—"}
                              </td>
                              <td className="px-2 py-1 align-top text-slate-600">
                                {c.issue || c.required_change || "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                {(cv.denial_risks ?? []).length > 0 && (
                  <>
                    <p className="mb-1 mt-3 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Denial risks checked
                    </p>
                    <ul className="space-y-1">
                      {(cv.denial_risks ?? []).map((d, i) => (
                        <li key={i} className="text-[12px] leading-snug">
                          <span
                            className={`mr-2 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ring-1 ${d.likelihood === "High" ? "bg-red-50 text-red-800 ring-red-200" : d.likelihood === "Medium" ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-emerald-50 text-emerald-800 ring-emerald-200"}`}
                          >
                            {d.likelihood ?? "Risk"}
                          </span>
                          <span className="font-semibold text-slate-900">{d.risk}:</span>{" "}
                          <span className="text-slate-700">{d.prevention}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Codes considered and rejected */}
          <div className="zc-avoid-break mb-5">
            <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
              <Ban className="h-3.5 w-3.5 text-slate-500" />
              Codes Considered &amp; Rejected
            </h3>
            <div className="rounded-lg bg-white p-3 ring-1 ring-slate-200">
              {rejectedCodes.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No plausible codes were rejected — every considered code is on the claim.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {rejectedCodes.map((c, i) => (
                    <li key={i} className="text-[12px] leading-snug">
                      <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                        {c.code}
                      </span>
                      {c.description && (
                        <span className="font-semibold text-slate-900">{c.description}: </span>
                      )}
                      <span className="text-slate-700">{c.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Documentation gaps */}
          <div className="zc-avoid-break mb-4">
            <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
              Documentation Gaps
            </h3>
            <div className="rounded-lg bg-white p-3 ring-1 ring-slate-200">
              {documentationGaps.length === 0 ? (
                <p className="text-xs text-slate-500">No documentation gaps identified.</p>
              ) : (
                <ul className="space-y-1.5">
                  {documentationGaps.map((g, i) => (
                    <li key={i} className="text-[12px] leading-snug">
                      <span className="mr-2 rounded bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-800 ring-1 ring-amber-200">
                        {g.severity}
                      </span>
                      <span className="font-semibold text-slate-900">{g.area}:</span>{" "}
                      <span className="text-slate-700">{g.description}</span>
                      {g.impact_on_coding && (
                        <span className="ml-1 text-slate-500">— {g.impact_on_coding}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Trademark footer */}
          <div className="mt-6 flex items-center justify-between border-t border-slate-200 pt-3">
            <div className="flex items-center gap-2">
              <div className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-cyan-600 to-slate-700 text-white">
                <Sparkles className="h-3 w-3" />
              </div>
              <div>
                <p className="text-[12px] font-bold tracking-tight text-slate-900">
                  ZenPro Coding™
                </p>
                <p className="text-[9px] text-slate-500">
                  AI-Powered Medical Coding · Confidential Final Billable Report
                </p>
              </div>
            </div>
            <div className="text-right text-[9px] text-slate-500">
              <p>
                Report v{report.version} · {new Date(report.created_at).toLocaleString()}
              </p>
              <p>© {new Date().getFullYear()} ZenPro Coding</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="min-w-[10rem] text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </span>
      <span className="text-[13px] font-medium text-slate-900">{value}</span>
    </div>
  );
}
