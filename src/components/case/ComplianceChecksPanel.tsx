import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BadgeCheck, AlertTriangle, XCircle, Info, DatabaseZap } from "lucide-react";
import { getLatestCompliance } from "@/lib/reference.functions";

const ICON = {
  error: <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />,
  warning: <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />,
  info: <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />,
} as const;

// Zero-AI-cost verification results (CMS tables in Turso + free NLM lookups).
export function ComplianceChecksPanel({
  caseId,
  reportVersion,
  isAdmin,
}: {
  caseId: string;
  reportVersion: number;
  isAdmin?: boolean;
}) {
  const fn = useServerFn(getLatestCompliance);
  const { data } = useQuery({
    queryKey: ["compliance-checks", caseId, reportVersion],
    queryFn: () => fn({ data: { caseId } }),
  });
  if (!data) return null;
  const r = data.result;
  const shown = r.findings.filter((f) => f.severity !== "info" || r.findings.length <= 6);

  return (
    <Card className="no-print">
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <BadgeCheck className="h-4 w-4 text-primary" /> CMS &amp; NLM verification
          <span className="text-xs font-normal text-muted-foreground">· no AI credits</span>
          {r.summary.errors > 0 && (
            <Badge variant="destructive">
              {r.summary.errors} error{r.summary.errors === 1 ? "" : "s"}
            </Badge>
          )}
          {r.summary.warnings > 0 && (
            <Badge variant="outline">
              {r.summary.warnings} warning{r.summary.warnings === 1 ? "" : "s"}
            </Badge>
          )}
          {r.summary.errors === 0 && r.summary.warnings === 0 && (
            <Badge variant="secondary">All checks passed</Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!r.turso_available && (
          <div className="flex items-start gap-2 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
            <DatabaseZap className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              CMS tables (CPT status, NCCI bundling, MUE, HCPCS) were not checked — Turso isn&apos;t
              connected
              {r.turso_error && r.turso_error !== "Turso not configured"
                ? ` (${r.turso_error})`
                : ""}
              .
              {isAdmin && (
                <>
                  {" "}
                  Add credentials in{" "}
                  <Link to="/admin" className="text-primary hover:underline">
                    Admin → Integrations
                  </Link>
                  .
                </>
              )}
            </span>
          </div>
        )}
        {shown.length > 0 && (
          <ul className="space-y-2">
            {shown.map((f, i) => (
              <li key={i} className="flex gap-2">
                {ICON[f.severity]}
                <div>
                  <span className="mr-1.5 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] uppercase">
                    {f.area}
                  </span>
                  {f.message}
                  {f.suggestion && (
                    <div className="text-xs text-muted-foreground">→ {f.suggestion}</div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {r.icd10.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {r.icd10.map((d) => (
              <Badge
                key={d.code}
                variant={d.valid === false ? "destructive" : "secondary"}
                title={d.official_description ?? undefined}
                className="font-mono text-[11px]"
              >
                {d.code} {d.valid === true ? "✓" : d.valid === false ? "✗" : "?"}
              </Badge>
            ))}
          </div>
        )}
        <p className="text-[11px] text-muted-foreground">
          Checked {new Date(r.checked_at).toLocaleString()} · report v{data.report_version ?? "?"}
        </p>
      </CardContent>
    </Card>
  );
}
