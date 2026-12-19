import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { recordManualOutcome } from "@/lib/era.functions";
import { parseRcmSummary } from "@/lib/rcm-summary-parser";

const tone = (n: number) =>
  n >= 90 ? "text-green-600" : n >= 70 ? "text-amber-600" : "text-red-600";

export function RcmSummaryPanel({ report, caseId }: { report: unknown; caseId: string }) {
  const reportRecord =
    report !== null && typeof report === "object" && !Array.isArray(report)
      ? (report as Record<string, unknown>)
      : null;
  const s = parseRcmSummary(reportRecord?.["rcm_summary"]);
  const outcomeFn = useServerFn(recordManualOutcome);
  const outcome = useMutation({
    mutationFn: (o: "paid" | "denied_coding" | "denied_admin") =>
      outcomeFn({ data: { caseId, outcome: o } }),
    onSuccess: (r) =>
      toast.success(r.learned ? "Outcome learned" : `Outcome saved (not learned: ${r.reason})`),
    onError: (e: Error) => toast.error(e.message),
  });
  if (!s) return null;
  const { scores } = s;
  return (
    <div className="no-print space-y-3 rounded-xl border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold">Clean-claim score</span>
        <span className={`text-2xl font-bold ${tone(scores.overall)}`}>{scores.overall}</span>
        <Badge variant="outline">{scores.label}</Badge>
        {s.memory !== "unknown" && (
          <Badge variant={s.memory === "trusted" ? "default" : "destructive"}>
            Learned history: {s.memory}
          </Badge>
        )}
        {s.ocr_flags_open > 0 && (
          <Badge variant="destructive">{s.ocr_flags_open} OCR line(s) need review</Badge>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {(
          [
            ["Coding accuracy", scores.coding_accuracy],
            ["Medical necessity", scores.medical_necessity],
            ["Documentation", scores.documentation],
          ] as const
        ).map(([t, v]) => (
          <div key={t} className="rounded-md border p-2">
            <div className="text-xs text-muted-foreground">
              {t}
              {t === "Medical necessity" && !("verified" in v && v.verified)
                ? " (LCD not verified)"
                : ""}
            </div>
            <div className={`text-lg font-semibold ${tone(v.score)}`}>{v.score}</div>
            <div className="text-[11px] text-muted-foreground">{v.basis}</div>
          </div>
        ))}
      </div>
      {s.review && (
        <div
          className={`rounded-md border p-2 text-xs ${s.review.verdict === "READY_TO_BILL" ? "border-green-600/40" : "border-amber-600/60"}`}
        >
          <div className="flex items-center gap-2">
            <span className="font-semibold">Deterministic claim review</span>
            <Badge variant={s.review.verdict === "READY_TO_BILL" ? "default" : "destructive"}>
              {s.review.verdict === "READY_TO_BILL"
                ? "No blocking issues"
                : `Fix first (${s.review.reasons.length})`}
            </Badge>
          </div>
          {s.em_auto_corrected && (
            <p className="mt-1">
              E/M auto-corrected from <b>{s.em_auto_corrected.from}</b> to{" "}
              <b>{s.em_auto_corrected.to}</b>: {s.em_auto_corrected.reason}
            </p>
          )}
          {(s.corrections ?? []).map((c, i) => (
            <p key={i} className="mt-1">
              Auto-corrected ({c.kind.replace("_", " ")}): {c.message}{" "}
              <span className="text-muted-foreground">Verify against the chart.</span>
            </p>
          ))}
          {s.review.reasons.length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {s.review.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          {s.review.findings.filter((f) => f.severity === "info").length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
              {s.review.findings
                .filter((f) => f.severity === "info")
                .map((f, i) => (
                  <li key={i}>
                    {f.message}
                    {f.suggestion ? ` ${f.suggestion}` : ""}
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}
      {s.em && (
        <div className="rounded-md border p-2 text-xs">
          <div className="font-semibold">E/M level (deterministic AMA MDM / time)</div>
          <div>
            Recommended <b>{s.em.recommended?.code}</b> by {s.em.recommended?.basis}
            {s.em_audit ? ` · ${s.em_audit.message}` : ""}
          </div>
          <ul className="mt-1 list-disc pl-4 text-muted-foreground">
            {(s.em.rationale ?? []).map((x: string) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      {s.evidence.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer font-semibold">
            Evidence lines ({s.evidence.filter((e) => e.verified).length}/{s.evidence.length}{" "}
            verified in source)
          </summary>
          <ul className="mt-1 space-y-1">
            {s.evidence.map((e, i) => (
              <li key={i}>
                <b>{e.code}</b>{" "}
                {e.verified ? (
                  e.line ? (
                    `[Line ${e.line}]`
                  ) : (
                    "[verified]"
                  )
                ) : (
                  <span className="text-red-600">[NOT FOUND IN SOURCE]</span>
                )}{" "}
                “{e.quote}”
              </li>
            ))}
          </ul>
        </details>
      )}
      {s.rvu && s.rvu.items.some((i) => i.rvu != null) && (
        <div className="text-xs">
          <span className="font-semibold">Estimated Medicare allowed: </span>$
          {s.rvu.total.toFixed(2)}{" "}
          <span className="text-muted-foreground">
            (RVU × CF {s.rvu.conversionFactor}; estimate only, not a payer contract rate)
          </span>
        </div>
      )}
      {s.physician_queries.length > 0 && (
        <details className="text-xs" open>
          <summary className="cursor-pointer font-semibold">
            Physician queries ({s.physician_queries.length})
          </summary>
          <ul className="mt-1 space-y-2">
            {s.physician_queries.map((q) => (
              <li key={q.topic} className="rounded border p-2">
                <div className="font-medium">{q.topic}</div>
                <div>{q.question}</div>
                {q.options.length > 0 && (
                  <div className="text-muted-foreground">Options: {q.options.join(" · ")}</div>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {s.privacy && s.privacy.warnings.length > 0 && (
        <p className="text-[11px] text-amber-600">{s.privacy.warnings.join(" ")}</p>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t pt-2 text-xs">
        <span className="text-muted-foreground">Claim outcome (teaches the learning memory):</span>
        <Button
          size="sm"
          variant="outline"
          disabled={outcome.isPending}
          onClick={() => outcome.mutate("paid")}
        >
          Paid (admin/auditor)
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={outcome.isPending}
          onClick={() => outcome.mutate("denied_coding")}
        >
          Denied – coding/coverage
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={outcome.isPending}
          onClick={() => outcome.mutate("denied_admin")}
        >
          Denied – admin/docs
        </Button>
      </div>
    </div>
  );
}
