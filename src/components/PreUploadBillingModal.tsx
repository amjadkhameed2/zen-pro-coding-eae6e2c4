// src/components/PreUploadBillingModal.tsx
import React, { useState } from "react";

export type ClaimFormType = "CMS-1500" | "UB-04";

export interface BillingContextSelection {
  claimForm: ClaimFormType;
  payerCategory: "Medicare" | "Commercial";
  payerName: string;
}

const COMMERCIAL_PAYERS = [
  "General Commercial (Standard Rules)",
  "UnitedHealthcare (UHC)",
  "Aetna",
  "BlueCross BlueShield (BCBS)",
  "Cigna",
  "Humana Commercial",
];

export function PreUploadBillingModal({
  open,
  onClose,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: (selection: BillingContextSelection) => void;
}) {
  const [claimForm, setClaimForm] = useState<ClaimFormType | null>(null);
  const [payerCategory, setPayerCategory] = useState<"Medicare" | "Commercial" | null>(null);
  const [commercialPayer, setCommercialPayer] = useState<string>(COMMERCIAL_PAYERS[0]);

  if (!open) return null;

  const handleContinue = () => {
    if (!claimForm || !payerCategory) return;
    onConfirm({
      claimForm,
      payerCategory,
      payerName: payerCategory === "Medicare" ? "Medicare" : commercialPayer,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-2xl p-6 space-y-6">
        <div>
          <h2 className="text-xl font-bold text-zinc-900 dark:text-zinc-100">
            Select Claim Form & Insurance Payer
          </h2>
          <p className="text-sm text-zinc-500 mt-1">
            Choose the billing form and payer ruleset before uploading medical records.
          </p>
        </div>

        {/* STEP 1: FORM TYPE */}
        <div className="space-y-2">
          <label className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            1. Claim Form Type
          </label>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setClaimForm("CMS-1500")}
              className={`p-4 rounded-xl border text-left transition ${
                claimForm === "CMS-1500"
                  ? "border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 ring-2 ring-blue-600"
                  : "border-zinc-200 dark:border-zinc-700 hover:border-zinc-400"
              }`}
            >
              <div className="font-bold text-zinc-900 dark:text-zinc-100">CMS-1500</div>
              <div className="text-xs text-zinc-500 mt-1">
                Professional / Physician / Clinic Claims (CPT, HCPCS, POS, Modifiers -25/-57/-26)
              </div>
            </button>

            <button
              type="button"
              onClick={() => setClaimForm("UB-04")}
              className={`p-4 rounded-xl border text-left transition ${
                claimForm === "UB-04"
                  ? "border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 ring-2 ring-blue-600"
                  : "border-zinc-200 dark:border-zinc-700 hover:border-zinc-400"
              }`}
            >
              <div className="font-bold text-zinc-900 dark:text-zinc-100">UB-04 (CMS-1450)</div>
              <div className="text-xs text-zinc-500 mt-1">
                Institutional / Hospital Facility Claims (Revenue Codes, Bill Type, ICD-10-PCS)
              </div>
            </button>
          </div>
        </div>

        {/* STEP 2: INSURANCE PAYER (Shown after form selection) */}
        {claimForm && (
          <div className="space-y-3 animate-in fade-in duration-200">
            <label className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
              2. Insurance & Ruleset
            </label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setPayerCategory("Medicare")}
                className={`p-3.5 rounded-xl border text-left transition ${
                  payerCategory === "Medicare"
                    ? "border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 ring-2 ring-emerald-600"
                    : "border-zinc-200 dark:border-zinc-700 hover:border-zinc-400"
                }`}
              >
                <div className="font-bold text-zinc-900 dark:text-zinc-100">Medicare</div>
                <div className="text-xs text-zinc-500 mt-1">
                  Enforces CMS LCD/NCD Medical Necessity, MUE & NCCI Edits
                </div>
              </button>

              <button
                type="button"
                onClick={() => setPayerCategory("Commercial")}
                className={`p-3.5 rounded-xl border text-left transition ${
                  payerCategory === "Commercial"
                    ? "border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40 ring-2 ring-indigo-600"
                    : "border-zinc-200 dark:border-zinc-700 hover:border-zinc-400"
                }`}
              >
                <div className="font-bold text-zinc-900 dark:text-zinc-100">Commercial</div>
                <div className="text-xs text-zinc-500 mt-1">
                  Private Payers & General Commercial Billing Rules (LCD Advisory Only)
                </div>
              </button>
            </div>

            {payerCategory === "Commercial" && (
              <div className="pt-1">
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Select Commercial Payer
                </label>
                <select
                  value={commercialPayer}
                  onChange={(e) => setCommercialPayer(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100"
                >
                  {COMMERCIAL_PAYERS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {/* ACTIONS */}
        <div className="flex items-center justify-end gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!claimForm || !payerCategory}
            onClick={handleContinue}
            className="px-5 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-40 hover:bg-blue-700 transition"
          >
            Continue to Upload →
          </button>
        </div>
      </div>
    </div>
  );
}
