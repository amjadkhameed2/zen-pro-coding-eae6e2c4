import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { reviewDenial, listDenialReviews, draftAppealLetter } from "@/lib/era.functions";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { AlertCircle, Sparkles, History } from "lucide-react";
import { toast } from "sonner";
import { format } from "date-fns";

type Correction = {
  line_number: number | null;
  field: string;
  current_value: string;
  suggested_value: string;
  rationale: string;
  confidence: string;
};
type Suggestions = {
  denial_reason_summary?: string;
  carc_rarc_codes?: { code: string; description: string }[];
  root_cause?: string;
  corrections?: Correction[];
  additional_documentation_needed?: string[];
  appeal_letter_bullets?: string[];
  summary_for_coder?: string;
};

const confColor: Record<string, string> = {
  High: "bg-emerald-100 text-emerald-900 border-emerald-200",
  Medium: "bg-amber-50 text-amber-900 border-amber-200",
  Low: "bg-red-50 text-red-900 border-red-200",
};

export function EraReviewPanel({ caseId }: { caseId: string }) {
  const reviewFn = useServerFn(reviewDenial);
  const listFn = useServerFn(listDenialReviews);
  const [eraText, setEraText] = useState("");

  const { data: history = [], refetch } = useQuery({
    queryKey: ["era-reviews", caseId],
    queryFn: () => listFn({ data: { caseId } }),
  });

  const mut = useMutation({
    mutationFn: (text: string) => reviewFn({ data: { caseId, eraText: text } }),
    onSuccess: () => {
      toast.success("Denial reviewed — suggestions ready");
      setEraText("");
      refetch();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-6">
          <div className="mb-3 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-amber-600" />
            <h3 className="font-semibold">Review a denial (ERA / EOB)</h3>
          </div>
          <p className="mb-3 text-sm text-muted-foreground">
            Paste the payer's ERA / EOB / denial letter text below. The assistant will compare
            against the current coding and propose specific corrections — diagnosis changes,
            modifier fixes, DX pointer or unit adjustments — plus appeal bullets.
          </p>
          <Textarea
            value={eraText}
            onChange={(e) => setEraText(e.target.value)}
            placeholder="Paste ERA / EOB text, CARC/RARC codes, or the denial reason from the payer portal…"
            rows={8}
          />
          <div className="mt-3 flex justify-end">
            <Button
              disabled={mut.isPending || eraText.trim().length < 10}
              onClick={() => mut.mutate(eraText)}
            >
              <Sparkles className="mr-2 h-4 w-4" />
              {mut.isPending ? "Reviewing…" : "Review denial"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {history.length > 0 && (
        <Card>
          <CardContent className="p-6">
            <div className="mb-3 flex items-center gap-2">
              <History className="h-4 w-4" />
              <h3 className="font-semibold">Denial review history ({history.length})</h3>
            </div>
            <Accordion type="single" collapsible defaultValue="0">
              {history.map((r, idx) => {
                const s = r.suggestions as Suggestions;
                return (
                  <AccordionItem key={r.id} value={String(idx)}>
                    <AccordionTrigger>
                      <span className="flex flex-wrap items-center gap-2 text-left">
                        <span className="text-xs text-muted-foreground">
                          {format(new Date(r.created_at), "PPp")}
                        </span>
                        <span className="font-medium">{r.denial_reason ?? "Denial reviewed"}</span>
                      </span>
                    </AccordionTrigger>
                    <AccordionContent>
                      <ReviewDetails suggestions={s} caseId={caseId} />
                    </AccordionContent>
                  </AccordionItem>
                );
              })}
            </Accordion>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function ReviewDetails({ suggestions, caseId }: { suggestions: Suggestions; caseId: string }) {
  const appealFn = useServerFn(draftAppealLetter);
  const appealLetter = useMutation({
    mutationFn: () => appealFn({ data: { caseId } }),
    onError: (e: Error) => toast.error(e.message),
  });
  const copyLetter = async () => {
    if (!appealLetter.data?.letter) return;
    await navigator.clipboard.writeText(appealLetter.data.letter);
    toast.success("Appeal letter copied to clipboard.");
  };
  return (
    <div className="space-y-4 pt-2">
      <div>
        <Button
          size="sm"
          variant="outline"
          disabled={appealLetter.isPending}
          onClick={() => appealLetter.mutate()}
        >
          {appealLetter.isPending ? "Drafting…" : "Draft full appeal letter"}
        </Button>
        {appealLetter.data?.letter && (
          <div className="mt-3 rounded-md border bg-muted/30 p-3">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Appeal letter
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={copyLetter}>
                  Copy
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const letter = appealLetter.data?.letter;
                    if (!letter) return;
                    const blob = new Blob([letter], { type: "text/plain" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = "appeal-letter.txt";
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  Download
                </Button>
              </div>
            </div>
            <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap font-mono text-xs leading-relaxed">
              {appealLetter.data.letter}
            </pre>
          </div>
        )}
      </div>
      {suggestions.summary_for_coder && (
        <div className="rounded-md bg-muted p-3 text-sm">{suggestions.summary_for_coder}</div>
      )}
      {suggestions.carc_rarc_codes && suggestions.carc_rarc_codes.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            CARC / RARC codes
          </p>
          <div className="flex flex-wrap gap-2">
            {suggestions.carc_rarc_codes.map((c) => (
              <Badge key={c.code} variant="outline">
                <span className="font-mono">{c.code}</span> · {c.description}
              </Badge>
            ))}
          </div>
        </div>
      )}
      {suggestions.root_cause && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Root cause
          </p>
          <p className="text-sm">{suggestions.root_cause}</p>
        </div>
      )}
      {suggestions.corrections && suggestions.corrections.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Suggested corrections
          </p>
          <div className="space-y-2">
            {suggestions.corrections.map((c, i) => (
              <div key={i} className="rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {c.line_number != null && <Badge variant="outline">Line {c.line_number}</Badge>}
                  <Badge variant="secondary">{c.field}</Badge>
                  <Badge variant="outline" className={confColor[c.confidence] ?? ""}>
                    {c.confidence}
                  </Badge>
                </div>
                <div className="mt-2 grid gap-1 text-sm md:grid-cols-2">
                  <div>
                    <span className="text-xs text-muted-foreground">Current: </span>
                    <span className="font-mono text-xs">{c.current_value}</span>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Change to: </span>
                    <span className="font-mono text-xs font-semibold text-primary">
                      {c.suggested_value}
                    </span>
                  </div>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{c.rationale}</p>
              </div>
            ))}
          </div>
        </div>
      )}
      {suggestions.additional_documentation_needed &&
        suggestions.additional_documentation_needed.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Additional documentation needed
            </p>
            <ul className="ml-4 list-disc text-sm">
              {suggestions.additional_documentation_needed.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          </div>
        )}
      {suggestions.appeal_letter_bullets && suggestions.appeal_letter_bullets.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Appeal letter bullets
          </p>
          <ul className="ml-4 list-disc text-sm">
            {suggestions.appeal_letter_bullets.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
