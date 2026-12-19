// src/components/Cms1500ClaimPreview.tsx
import React, { useState } from "react";
import { Download, Printer, Table2 } from "lucide-react";

const POINTER_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];

export function Cms1500ClaimPreview({
  report,
  dos,
  payer,
  onExportJson,
  onExportExcel,
  onPrintPdf,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  report: any;
  dos?: string | null;
  payer?: string | null;
  onExportJson?: () => void;
  onExportExcel?: () => void;
  onPrintPdf?: () => void;
}) {
  const [copied, setCopied] = useState(false);

  if (!report) return null;

  const diagnoses = Array.isArray(report.diagnoses) ? report.diagnoses.slice(0, 12) : [];
  const procedures = Array.isArray(report.procedures) ? report.procedures : [];
  const rvuItems = Array.isArray(report.rcm_summary?.rvu?.items)
    ? report.rcm_summary.rvu.items
    : [];
  const conversionFactor = Number(report.rcm_summary?.rvu?.conversionFactor || 33.4009);

  const lines = procedures.map((proc: any, idx: number) => {
    const code = String(proc.cpt || proc.hcpcs || "").trim();
    const rvuMatch = rvuItems.find((r: any) => r.line === proc.line_number || r.code === code);
    const workRvu = Number(rvuMatch?.rvu || 0);
    const units = Number(proc.units?.value || 1);
    const estPayout = Number((workRvu * conversionFactor * units).toFixed(2));

    const pointerLetters = (proc.dx_pointers || [])
      .map((ptr: number) => POINTER_LETTERS[ptr - 1] || "")
      .filter(Boolean)
      .join(", ");

    const mods = (proc.modifiers || [])
      .map((m: any) => String(m.code || "").trim())
      .filter(Boolean);

    return {
      lineNum: proc.line_number || idx + 1,
      dos: dos || "Current DOS",
      pos: proc.place_of_service || "11",
      code,
      mods,
      pointerLetters: pointerLetters || "A",
      units,
      workRvu,
      estPayout,
      description: proc.description || "",
    };
  });

  const totalWorkRvu = Number(
    lines.reduce((sum: number, l: any) => sum + l.workRvu * l.units, 0).toFixed(2),
  );
  const totalEstPayout = Number(
    lines.reduce((sum: number, l: any) => sum + l.estPayout, 0).toFixed(2),
  );

  const handleCopyClaim = () => {
    const dxText = diagnoses
      .map(
        (d: any, i: number) =>
          `  [${POINTER_LETTERS[i]}] ${d.icd10_cm} - ${d.icd10_description || ""}`,
      )
      .join("\n");

    const procText = lines
      .map(
        (l: any) =>
          `  Line ${l.lineNum} | DOS: ${l.dos} | POS: ${l.pos} | Code: ${l.code}${
            l.mods.length ? "-" + l.mods.join("-") : ""
          } | Pointers: ${l.pointerLetters} | Units: ${l.units} | Est: $${l.estPayout.toFixed(2)}`,
      )
      .join("\n");

    const summary = `CMS-1500 CLAIM SUMMARY (${payer || "General"})\n\nBOX 21 - DIAGNOSES:\n${dxText}\n\nBOX 24 - SERVICE LINES:\n${procText}\n\nTOTAL WORK RVU: ${totalWorkRvu} | ESTIMATED PAYOUT: $${totalEstPayout.toFixed(2)}`;
    navigator.clipboard.writeText(summary);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-sm overflow-hidden">
      {/* TOP PAYOUT & ACTION BAR */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800">
        <div>
          <div className="inline-flex items-center rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100 shadow-xs">
            CMS-1500 (02/12) Claim Form Preview & Estimated Payout
          </div>
          <p className="text-xs text-zinc-500 mt-1.5">
            Payer:{" "}
            <span className="font-medium text-zinc-700 dark:text-zinc-300">
              {payer || "General"}
            </span>{" "}
            • CMS CF: ${conversionFactor.toFixed(4)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="text-right mr-2">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">
              Est. Work RVU Payout
            </div>
            <div className="text-xl font-extrabold text-emerald-600 dark:text-emerald-400">
              ${totalEstPayout.toFixed(2)}{" "}
              <span className="text-xs font-normal text-zinc-500">({totalWorkRvu} RVU)</span>
            </div>
          </div>

          {onExportJson && (
            <button
              type="button"
              onClick={onExportJson}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 text-xs font-semibold hover:bg-zinc-100 dark:hover:bg-zinc-700 transition"
            >
              <Download className="h-3.5 w-3.5" />
              Export JSON
            </button>
          )}

          {onExportExcel && (
            <button
              type="button"
              onClick={onExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 text-xs font-semibold hover:bg-zinc-100 dark:hover:bg-zinc-700 transition"
            >
              <Table2 className="h-3.5 w-3.5" />
              Export Excel
            </button>
          )}

          {onPrintPdf && (
            <button
              type="button"
              onClick={onPrintPdf}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 text-xs font-semibold hover:bg-zinc-100 dark:hover:bg-zinc-700 transition"
            >
              <Printer className="h-3.5 w-3.5" />
              Print PDF
            </button>
          )}

          <button
            type="button"
            onClick={handleCopyClaim}
            className="px-3.5 py-2 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold hover:opacity-90 transition"
          >
            {copied ? "Copied Claim!" : "Copy CMS-1500"}
          </button>
        </div>
      </div>

      {/* BOX 21: DIAGNOSIS CODES (A - L) */}
      <div className="p-5 border-b border-zinc-200 dark:border-zinc-800">
        <div className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300 mb-3">
          Box 21. Diagnosis or Nature of Illness or Injury (ICD-10-CM)
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {diagnoses.map((dx: any, idx: number) => (
            <div
              key={idx}
              className="flex items-start gap-2.5 p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/50"
            >
              <span className="inline-flex items-center justify-center w-6 h-6 rounded bg-zinc-800 dark:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-bold shrink-0">
                {POINTER_LETTERS[idx]}
              </span>
              <div className="min-w-0">
                <div className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                  {dx.icd10_cm}
                </div>
                <div className="text-xs text-zinc-500 truncate" title={dx.icd10_description}>
                  {dx.icd10_description}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* BOX 24: SERVICE LINES TABLE */}
      <div className="p-5 overflow-x-auto">
        <div className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300 mb-3">
          Box 24. Procedures, Services, or Supplies
        </div>
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="border-b border-zinc-200 dark:border-zinc-800 text-[11px] uppercase text-zinc-500">
              <th className="py-2 pr-3">Line</th>
              <th className="py-2 px-3">24A. DOS</th>
              <th className="py-2 px-3">24B. POS</th>
              <th className="py-2 px-3">24D. CPT / HCPCS</th>
              <th className="py-2 px-3">Modifiers</th>
              <th className="py-2 px-3">24E. Pointer</th>
              <th className="py-2 px-3 text-right">24G. Units</th>
              <th className="py-2 px-3 text-right">Work RVU</th>
              <th className="py-2 pl-3 text-right">24F. Est. Payout</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
            {lines.map((line: any) => (
              <tr key={line.lineNum} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/40">
                <td className="py-2.5 pr-3 font-semibold text-zinc-500">{line.lineNum}</td>
                <td className="py-2.5 px-3 text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                  {line.dos}
                </td>
                <td className="py-2.5 px-3 font-mono text-xs">{line.pos}</td>
                <td className="py-2.5 px-3">
                  <div className="font-bold text-zinc-900 dark:text-zinc-100">{line.code}</div>
                  <div className="text-xs text-zinc-500 max-w-xs truncate" title={line.description}>
                    {line.description}
                  </div>
                </td>
                <td className="py-2.5 px-3">
                  {line.mods.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {line.mods.map((m: string) => (
                        <span
                          key={m}
                          className="px-1.5 py-0.5 text-xs font-mono font-semibold rounded bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300"
                        >
                          {m}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-xs text-zinc-400">—</span>
                  )}
                </td>
                <td className="py-2.5 px-3 font-bold text-zinc-900 dark:text-zinc-100">
                  {line.pointerLetters}
                </td>
                <td className="py-2.5 px-3 text-right font-medium">{line.units}</td>
                <td className="py-2.5 px-3 text-right text-zinc-600 dark:text-zinc-400">
                  {line.workRvu > 0 ? line.workRvu.toFixed(2) : "ASP/Drug"}
                </td>
                <td className="py-2.5 pl-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                  {line.estPayout > 0 ? `$${line.estPayout.toFixed(2)}` : "Carrier Priced"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
