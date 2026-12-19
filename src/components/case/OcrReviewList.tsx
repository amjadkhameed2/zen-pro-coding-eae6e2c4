import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getOcrReview, resolveOcrFlag } from "@/lib/documents.functions";

/** Lines the two OCR passes disagreed on (or low confidence on numbers/units/laterality): coder confirms/corrects before coding. */
export function OcrReviewList({
  documentId,
  onChanged,
}: {
  documentId: string;
  onChanged?: () => void;
}) {
  const qc = useQueryClient();
  const getFn = useServerFn(getOcrReview);
  const resolveFn = useServerFn(resolveOcrFlag);
  const { data } = useQuery({
    queryKey: ["ocr-review", documentId],
    queryFn: () => getFn({ data: { documentId } }),
  });
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const m = useMutation({
    mutationFn: (v: { flagIndex: number; correctedText: string }) =>
      resolveFn({ data: { documentId, ...v } }),
    onSuccess: () => {
      toast.success("Line confirmed");
      qc.invalidateQueries({ queryKey: ["ocr-review", documentId] });
      onChanged?.();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const r = data?.review;
  if (!r || !Array.isArray(r.flagged)) return null;
  const resolved = new Set<number>(r.resolved ?? []);
  const open = r.flagged
    .map(
      (
        f: {
          text: string;
          page?: number;
          issues: Array<{ pass1: string; pass2?: string; critical: boolean; reason: string }>;
        },
        i: number,
      ) => ({ f, i }),
    )
    .filter(({ i }: { i: number }) => !resolved.has(i));
  if (open.length === 0) return null;
  return (
    <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs dark:bg-amber-950/30">
      <p className="mb-2 font-semibold">
        {open.length} OCR line(s) need your review before coding (numbers, units, laterality need
        95% confidence; the two OCR passes must agree)
      </p>
      <div className="space-y-2">
        {open.slice(0, 25).map(
          ({
            f,
            i,
          }: {
            f: {
              text: string;
              page?: number;
              issues: Array<{ pass1: string; pass2?: string; critical: boolean; reason: string }>;
            };
            i: number;
          }) => (
            <div key={i} className="space-y-1">
              <div className="text-muted-foreground">
                Page {f.page ?? "?"}:{" "}
                {f.issues
                  .map(
                    (x) =>
                      `“${x.pass1}”${x.pass2 && x.pass2 !== x.pass1 ? ` vs “${x.pass2}”` : ""}${x.critical ? " (critical)" : ""}`,
                  )
                  .join(", ")}
              </div>
              <div className="flex gap-2">
                <Input
                  className="h-8 text-xs"
                  value={drafts[i] ?? f.text}
                  onChange={(e) => setDrafts((d) => ({ ...d, [i]: e.target.value }))}
                />
                <Button
                  size="sm"
                  disabled={m.isPending}
                  onClick={() => m.mutate({ flagIndex: i, correctedText: drafts[i] ?? f.text })}
                >
                  Confirm
                </Button>
              </div>
            </div>
          ),
        )}
      </div>
    </div>
  );
}
