// 100% in-browser text extraction. No server, no AI credits.
//  1. pdfjs-dist pulls the native (selectable) text from every PDF page.
//  2. Only pages with little/no selectable text (scans) are rendered to a
//     canvas and sent through tesseract.js.
//  3. Images go straight to tesseract.js; .txt files are read as-is.
// Heavy libs are imported dynamically so SSR never evaluates them.
import { PAGE_BREAK, trimMedicalText, type FilterResult } from "./medicalFilter";
import {
  joinWithColumnGaps,
  normalizeCheckboxes,
  reviewPage,
  type OcrLine,
  type OcrReview,
} from "../rcm/ocr-confidence";

export type OcrStage = "pending" | "extracting" | "ocr" | "completed" | "error";
export type OcrProgress = {
  stage: OcrStage;
  page: number;
  totalPages: number;
  pct: number;
  message?: string;
};

export type OcrOutput = {
  text: string; // full text with page markers
  pages: string[];
  pageCount: number;
  ocrPages: number; // pages that needed Tesseract
  filter: FilterResult; // client-side trimmed text for the AI
  review: OcrReview | null; // field-aware confidence review of scanned pages (null for native text)
};

const MIN_NATIVE_CHARS = 60; // below this (after stripping page numbers) a page is treated as scanned
const RENDER_SCALE = 2.2; // ~160 dpi: good OCR accuracy vs. speed

type TessWord = { text: string; confidence: number };
type TessData = {
  text: string;
  blocks?: Array<{ paragraphs: Array<{ lines: Array<{ words: TessWord[] }> }> }> | null;
};
type TesseractWorker = {
  recognize: (
    img: HTMLCanvasElement | File | Blob,
    opts?: object,
    out?: { blocks: boolean },
  ) => Promise<{ data: TessData }>;
  terminate: () => Promise<unknown>;
};

/** One lazily-created Tesseract worker shared across a whole queue. */
export class OcrEngine {
  private worker: Promise<TesseractWorker> | null = null;
  private onPct: ((p: number) => void) | null = null;

  setProgressListener(fn: ((p: number) => void) | null) {
    this.onPct = fn;
  }

  private async get(): Promise<TesseractWorker> {
    if (!this.worker) {
      this.worker = (async () => {
        const { createWorker } = await import("tesseract.js");
        return (await createWorker("eng", 1, {
          logger: (m: { status?: string; progress?: number }) => {
            if (m.status === "recognizing text" && typeof m.progress === "number")
              this.onPct?.(m.progress);
          },
        })) as unknown as TesseractWorker;
      })();
    }
    return this.worker;
  }

  async recognize(img: HTMLCanvasElement | File | Blob): Promise<string> {
    const w = await this.get();
    const { data } = await w.recognize(img);
    return data.text ?? "";
  }

  /** Text + per-word confidences (tesseract.js v7 `blocks` output). */
  async recognizeDetailed(
    img: HTMLCanvasElement | File | Blob,
  ): Promise<{ text: string; lines: OcrLine[] }> {
    const w = await this.get();
    const { data } = await w.recognize(img, {}, { blocks: true });
    const lines: OcrLine[] = [];
    for (const b of data.blocks ?? [])
      for (const p of b.paragraphs ?? [])
        for (const l of p.lines ?? [])
          lines.push({
            words: (l.words ?? []).map((x) => ({ text: x.text, confidence: x.confidence })),
          });
    return { text: data.text ?? "", lines };
  }

  async dispose() {
    if (!this.worker) return;
    const w = await this.worker.catch(() => null);
    this.worker = null;
    await w?.terminate().catch(() => undefined);
  }
}

// Group pdf.js text items into lines by their Y coordinate so tables/headings keep their shape.
type PdfItem = { str: string; transform: number[]; width?: number; hasEOL?: boolean };
function itemsToText(items: PdfItem[]): string {
  const rows: Array<{ y: number; parts: Array<{ x: number; s: string; w: number }> }> = [];
  for (const it of items) {
    if (!("str" in it) || !it.str) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    if (x === undefined || y === undefined) continue;
    const row = rows.find((r) => Math.abs(r.y - y) < 3);
    const w = typeof it.width === "number" ? it.width : it.str.length * 5;
    if (row) row.parts.push({ x, s: it.str, w });
    else rows.push({ y, parts: [{ x, s: it.str, w }] });
  }
  rows.sort((a, b) => b.y - a.y); // top of page first
  // Wide horizontal gaps (lab tables / columns) become " | " so values stay attached to their column.
  return rows
    .map((r) =>
      joinWithColumnGaps(r.parts.map((p) => ({ str: p.s, x: p.x, width: p.w })))
        .replace(/[ \t]{2,}/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n");
}

/** Contrast boost + binarise: a genuinely different second look for the 2-pass agreement check. */
function preprocess(src: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext("2d");
  const sctx = src.getContext("2d");
  if (!ctx || !sctx) return src;
  const img = sctx.getImageData(0, 0, src.width, src.height);
  const d = img.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4)
    sum += 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
  const mean = sum / (d.length / 4);
  const thr = Math.min(200, Math.max(90, mean * 0.85));
  for (let i = 0; i < d.length; i += 4) {
    const g = 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
    const v = g < thr ? 0 : 255;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Two-pass OCR of a canvas -> normalised text + flagged lines needing coder review. */
type ReviewAcc = {
  flagged: Array<ReturnType<typeof reviewPage>["flagged"][number] & { page: number }>;
  total: number;
  critical: number;
};
async function fileToCanvas(file: File | Blob): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file);
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("Canvas not available for OCR");
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return c;
}

async function ocrCanvas(
  engine: OcrEngine,
  canvas: HTMLCanvasElement,
  page: number,
  review: ReviewAcc,
): Promise<string> {
  const p1 = await engine.recognizeDetailed(canvas);
  let p2: { lines: OcrLine[] } | null = null;
  try {
    p2 = await engine.recognizeDetailed(preprocess(canvas));
  } catch {
    /* second pass is best-effort */
  }
  const r = reviewPage(p1.lines, p2?.lines ?? null);
  review.total += r.totalLines;
  review.critical += r.criticalFlags;
  for (const f of r.flagged) review.flagged.push({ ...f, page });
  return normalizeCheckboxes(p1.text).text;
}

async function loadPdfjs() {
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
  }
  return pdfjs;
}

async function ocrPdf(
  file: File,
  engine: OcrEngine,
  onProgress: (p: OcrProgress) => void,
  review: ReviewAcc,
): Promise<{ pages: string[]; ocrPages: number }> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await task.promise;
  const total = pdf.numPages;
  const pages: string[] = [];
  let ocrPages = 0;

  try {
    for (let i = 1; i <= total; i++) {
      onProgress({
        stage: "extracting",
        page: i,
        totalPages: total,
        pct: Math.round(((i - 1) / total) * 100),
      });
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      let text = normalizeCheckboxes(itemsToText(content.items as unknown as PdfItem[])).text;
      const substantiveChars = text
        .replace(/page\s+\d+\s*(?:of|\/)\s*\d+/gi, "")
        .replace(/\s/g, "").length;

      if (substantiveChars < MIN_NATIVE_CHARS) {
        // Scanned page -> render + Tesseract
        ocrPages++;
        onProgress({
          stage: "ocr",
          page: i,
          totalPages: total,
          pct: Math.round(((i - 1) / total) * 100),
          message: `OCR page ${i}/${total}`,
        });
        const viewport = page.getViewport({ scale: RENDER_SCALE });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas not available for OCR");
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        engine.setProgressListener((p) =>
          onProgress({
            stage: "ocr",
            page: i,
            totalPages: total,
            pct: Math.round(((i - 1 + p) / total) * 100),
            message: `OCR page ${i}/${total}`,
          }),
        );
        text = (await ocrCanvas(engine, canvas, i, review)).trim();
        engine.setProgressListener(null);
        canvas.width = canvas.height = 0; // free memory
      }
      pages.push(text);
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return { pages, ocrPages };
}

/** Extract text from a PDF / image / text file entirely in the browser. */
export async function extractFileText(
  file: File,
  engine: OcrEngine,
  onProgress: (p: OcrProgress) => void = () => undefined,
): Promise<OcrOutput> {
  const mime = (file.type || "").toLowerCase();
  const name = file.name.toLowerCase();
  let pages: string[];
  let ocrPages = 0;
  const acc: ReviewAcc = { flagged: [], total: 0, critical: 0 };

  if (mime === "application/pdf" || name.endsWith(".pdf")) {
    ({ pages, ocrPages } = await ocrPdf(file, engine, onProgress, acc));
  } else if (mime.startsWith("image/")) {
    onProgress({ stage: "ocr", page: 1, totalPages: 1, pct: 0, message: "OCR image" });
    engine.setProgressListener((p) =>
      onProgress({ stage: "ocr", page: 1, totalPages: 1, pct: Math.round(p * 100) }),
    );
    pages = [(await ocrCanvas(engine, await fileToCanvas(file), 1, acc)).trim()];
    engine.setProgressListener(null);
    ocrPages = 1;
  } else if (mime.startsWith("text/") || mime === "application/json" || name.endsWith(".txt")) {
    pages = [await file.text()];
  } else {
    throw new Error(`Unsupported file type: ${file.type || name}. Upload PDF, image, or text.`);
  }

  const joined = pages.join(PAGE_BREAK);
  if (joined.replace(/\s/g, "").length === 0)
    throw new Error("No readable text found in this file.");
  const text = pages.map((p, i) => `--- Page ${i + 1} ---\n${p}`).join("\n\n");
  const filter = trimMedicalText(pages);
  const review: OcrReview | null =
    ocrPages > 0
      ? {
          engine: "tesseract(2-pass: raw + binarised)",
          thresholds: { critical: 95, normal: 85, agreementSlack: 5 },
          totalLines: acc.total,
          flagged: acc.flagged,
          criticalFlags: acc.critical,
        }
      : null;
  return { text, pages, pageCount: pages.length, ocrPages, filter, review };
}
