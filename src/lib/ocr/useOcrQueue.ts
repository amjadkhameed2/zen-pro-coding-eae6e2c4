// Sequential multi-file OCR queue with per-file progress for the UI.
import { useCallback, useEffect, useRef, useState } from "react";
import { OcrEngine, extractFileText, type OcrStage } from "./clientOcr";

export type QueueItem = {
  id: string; // document id
  name: string;
  stage: OcrStage;
  pct: number;
  page: number;
  totalPages: number;
  message?: string;
  error?: string;
  stats?: {
    ocrPages: number;
    pageCount: number;
    originalChars: number;
    filteredChars: number;
    fellBack: boolean;
  };
};

export type QueueJob = { documentId: string; file: File };
export type SaveFn = (args: {
  documentId: string;
  status: "processing" | "done" | "error";
  text?: string;
  filteredText?: string;
  pageCount?: number;
  ocrPages?: number;
  ocrReview?: unknown;
  error?: string;
}) => Promise<unknown>;

export function useOcrQueue(save: SaveFn, onDone?: () => void) {
  const [items, setItems] = useState<QueueItem[]>([]);
  const queue = useRef<QueueJob[]>([]);
  const running = useRef(false);
  const engine = useRef<OcrEngine | null>(null);
  const saveRef = useRef(save);
  const doneRef = useRef(onDone);
  saveRef.current = save;
  doneRef.current = onDone;

  const patch = useCallback((id: string, p: Partial<QueueItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...p } : it)));
  }, []);

  const drain = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    engine.current ??= new OcrEngine();
    try {
      while (queue.current.length > 0) {
        const job = queue.current.shift();
        if (!job) break;
        try {
          patch(job.documentId, { stage: "extracting", pct: 0 });
          await saveRef.current({ documentId: job.documentId, status: "processing" });
          const out = await extractFileText(job.file, engine.current, (p) =>
            patch(job.documentId, {
              stage: p.stage,
              pct: p.pct,
              page: p.page,
              totalPages: p.totalPages,
              message: p.message ?? "",
            }),
          );
          await saveRef.current({
            documentId: job.documentId,
            status: "done",
            text: out.text,
            filteredText: out.filter.text,
            pageCount: out.pageCount,
            ocrPages: out.ocrPages,
            ...(out.review ? { ocrReview: out.review } : {}),
          });
          patch(job.documentId, {
            stage: "completed",
            pct: 100,
            stats: {
              ocrPages: out.ocrPages,
              pageCount: out.pageCount,
              originalChars: out.filter.originalChars,
              filteredChars: out.filter.filteredChars,
              fellBack: out.filter.fellBack,
            },
          });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          patch(job.documentId, { stage: "error", error: msg });
          await saveRef
            .current({ documentId: job.documentId, status: "error", error: msg })
            .catch(() => undefined);
        }
        doneRef.current?.();
      }
    } finally {
      running.current = false;
      await engine.current?.dispose(); // free the WASM worker between batches
      engine.current = null;
    }
  }, [patch]);

  const enqueue = useCallback(
    (jobs: QueueJob[]) => {
      setItems((prev) => [
        ...prev.filter((p) => !jobs.some((j) => j.documentId === p.id)),
        ...jobs.map((j): QueueItem => ({
          id: j.documentId,
          name: j.file.name,
          stage: "pending",
          pct: 0,
          page: 0,
          totalPages: 0,
        })),
      ]);
      queue.current.push(...jobs);
      void drain();
    },
    [drain],
  );

  const clearFinished = useCallback(
    () => setItems((p) => p.filter((i) => i.stage !== "completed")),
    [],
  );
  useEffect(
    () => () => {
      void engine.current?.dispose();
    },
    [],
  );

  const busy = items.some(
    (i) => i.stage === "pending" || i.stage === "extracting" || i.stage === "ocr",
  );
  return { items, enqueue, busy, clearFinished };
}
