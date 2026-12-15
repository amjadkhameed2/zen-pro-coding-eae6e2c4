// src/components/PreUploadBillingModal.tsx
import React, { useState, useEffect } from "react";
import {
  COMMERCIAL_PAYER_OPTIONS,
  MEDICARE_PAYER_OPTIONS,
  getPayerRuleset,
  type ClaimFormType,
  type PayerCategory,
} from "@/lib/payerOptions";
import { ArrowLeft, CheckCircle2, FileText, ShieldCheck } from "lucide-react";

export type { ClaimFormType };

export interface BillingContextSelection {
  claimForm: ClaimFormType;
  payerCategory: PayerCategory;
  payerName: string;
  placeOfService: string;
}

const POS_OPTIONS = [
  { code: "11", label: "11 — Office / Outpatient Clinic" },
  { code: "21", label: "21 — Inpatient Hospital" },
  { code: "22", label: "22 — On Campus Outpatient Hospital" },
  { code: "23", label: "23 — Emergency Room (ED)" },
  { code: "24", label: "24 — Ambulatory Surgical Center (ASC)" },
  { code: "02", label: "02 — Telehealth (Other than Home)" },
] as const;

export function PreUploadBillingModal({
  open,
  onClose,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: (selection: BillingContextSelection) => void;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [claimForm, setClaimForm] = useState<ClaimFormType | null>(null);
  const [payerCategory, setPayerCategory] = useState<PayerCategory>("Medicare");
  const [medicarePlan, setMedicarePlan] = useState<string>(MEDICARE_PAYER_OPTIONS[0]);
  const [commercialPayer, setCommercialPayer] = useState<string>(COMMERCIAL_PAYER_OPTIONS[0]);
  const [placeOfService, setPlaceOfService] = useState<string>("11");

  useEffect(() => {
    if (open) {
      setStep(1);
      setClaimForm(null);
      setPayerCategory("Medicare");
      setMedicarePlan(MEDICARE_PAYER_OPTIONS[0]);
      setCommercialPayer(COMMERCIAL_PAYER_OPTIONS[0]);
      setPlaceOfService("11");
    }
  }, [open]);

  if (!open) return null;

  const selectedPayer = payerCategory === "Medicare" ? medicarePlan : commercialPayer;
  const canProceed = !!claimForm && !!selectedPayer.trim();
  const ruleset = getPayerRuleset(selectedPayer);

  const handleSelectForm = (form: ClaimFormType) => {
    setClaimForm(form);
    if (form === "UB-04") setPlaceOfService("21");
    setStep(2);
  };

  const handleContinue = () => {
    if (!canProceed || !claimForm) return;
    onConfirm({
      claimForm,
      payerCategory,
      payerName: selectedPayer.trim(),
      placeOfService,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-2xl p-6 space-y-6">
        {/* HEADER */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-primary mb-1">
              Step {step} of 2 · Required Upload Gate
            </div>
            <h2 className="text-xl font-bold text-zinc-900 dark:text-zinc-100">
              {step === 1 ? "Select Claim Form" : "Select Insurance, Payer & POS"}
            </h2>
            <p className="text-sm text-zinc-500 mt-1">
              {step === 1
                ? "Choose the billing claim form format before uploading records."
                : "Payer and form type lock in the exact coverage ruleset (Medicare LCD/NCD vs. Commercial)."}
            </p>
          </div>
          {step === 2 && (
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </button>
          )}
        </div>

        {/* SCREEN 1: FORM TYPE */}
        {step === 1 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => handleSelectForm("CMS-1500")}
              className="group relative p-5 rounded-xl border-2 border-zinc-200 dark:border-zinc-700 hover:border-primary hover:bg-primary/5 text-left transition flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="inline-flex items-center gap-1.5 font-bold text-base text-zinc-900 dark:text-zinc-100">
                    <FileText className="h-4 w-4 text-primary" />
                    CMS-1500
                  </span>
                  <span className="px-2 py-0.5 text-[10px] font-semibold uppercase rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                    Professional
                  </span>
                </div>
                <p className="text-xs text-zinc-500 leading-relaxed">
                  Professional / Physician &amp; Outpatient Clinic Claims (CPT, HCPCS, POS, Modifiers).
                </p>
              </div>
              <div className="mt-4 text-xs font-semibold text-primary group-hover:translate-x-0.5 transition-transform">
                Select CMS-1500 →
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleSelectForm("UB-04")}
              className="group relative p-5 rounded-xl border-2 border-zinc-200 dark:border-zinc-700 hover:border-primary hover:bg-primary/5 text-left transition flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="inline-flex items-center gap-1.5 font-bold text-base text-zinc-900 dark:text-zinc-100">
                    <FileText className="h-4 w-4 text-primary" />
                    UB-04
                  </span>
                  <span className="px-2 py-0.5 text-[10px] font-semibold uppercase rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                    Institutional
                  </span>
                </div>
                <p className="text-xs text-zinc-500 leading-relaxed">
                  Institutional / Hospital Facility Claims (Inpatient/Outpatient Facility Ruleset).
                </p>
              </div>
              <div className="mt-4 text-xs font-semibold text-primary group-hover:translate-x-0.5 transition-transform">
                Select UB-04 →
              </div>
            </button>
          </div>
        )}

        {/* SCREEN 2: INSURANCE, PAYER & POS */}
        {step === 2 && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setPayerCategory("Medicare")}
                className={`p-4 rounded-xl border text-left transition ${
                  payerCategory === "Medicare"
                    ? "border-primary bg-primary/5 ring-2 ring-primary"
                    : "border-zinc-200 dark:border-zinc-700 hover:border-zinc-400"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-zinc-900 dark:text-zinc-100">Medicare</span>
                  {payerCategory === "Medicare" && (
                    <CheckCircle2 className="h-4 w-4 text-primary" />
                  )}
                </div>
                <p className="text-xs text-zinc-500 mt-1">
                  Applies Medicare LCD, NCD &amp; CMS coverage articles during coding.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setPayerCategory("Commercial")}
                className={`p-4 rounded-xl border text-left transition ${
                  payerCategory === "Commercial"
                    ? "border-primary bg-primary/5 ring-2 ring-primary"
                    : "border-zinc-200 dark:border-zinc-700 hover:border-zinc-400"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-zinc-900 dark:text-zinc-100">Commercial</span>
                  {payerCategory === "Commercial" && (
                    <CheckCircle2 className="h-4 w-4 text-primary" />
                  )}
                </div>
                <p className="text-xs text-zinc-500 mt-1">
                  Uses AMA CPT/ICD-10 billing guidelines (Medicare LCD/NCD excluded).
                </p>
              </button>
            </div>

            {payerCategory === "Medicare" ? (
              <div className="space-y-2 pt-1">
                <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Select Medicare Plan (Required)
                </label>
                <div className="grid gap-2">
                  {MEDICARE_PAYER_OPTIONS.map((plan) => (
                    <button
                      key={plan}
                      type="button"
                      onClick={() => setMedicarePlan(plan)}
                      className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-left text-sm transition ${
                        medicarePlan === plan
                          ? "border-primary bg-primary/5 font-semibold text-zinc-900 dark:text-zinc-100"
                          : "border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800"
                      }`}
                    >
                      <span>{plan}</span>
                      <span className="text-[11px] text-primary font-medium">
                        LCD / NCD Active
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-2 pt-1">
                <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Select Commercial Payer (Required)
                </label>
                <select
                  value={commercialPayer}
                  onChange={(e) => setCommercialPayer(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2.5 text-sm text-zinc-900 dark:text-zinc-100"
                >
                  {COMMERCIAL_PAYER_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      {p === "General"
                        ? "General (Standard Billing Guidelines for All Payers)"
                        : p}
                    </option>
                  ))}
                </select>
                <p className="flex items-center gap-1.5 text-xs text-zinc-500">
                  <ShieldCheck className="h-3.5 w-3.5 text-primary shrink-0" />
                  {commercialPayer === "General"
                    ? "General billing guidelines will be used across all commercial payers without Medicare LCD/NCD restrictions."
                    : `Standard commercial billing guidelines applied for ${commercialPayer} (Medicare LCD/NCD edits skipped).`}
                </p>
              </div>
            )}

            {/* PLACE OF SERVICE (RECOMMENDED) */}
            <div className="space-y-1.5 pt-1">
              <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Place of Service (POS)
              </label>
              <select
                value={placeOfService}
                onChange={(e) => setPlaceOfService(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100"
              >
                {POS_OPTIONS.map((pos) => (
                  <option key={pos.code} value={pos.code}>
                    {pos.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-zinc-500">
                Ruleset: <b>{ruleset.payer_name}</b> · Form: <b>{claimForm}</b> · Timely Filing:{" "}
                <b>{ruleset.timely_filing_days} days</b>
              </p>
            </div>
          </div>
        )}

        {/* FOOTER ACTIONS */}
        <div className="flex items-center justify-end gap-3 pt-3 border-t border-zinc-200 dark:border-zinc-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400"
          >
            Cancel
          </button>
          {step === 2 && (
            <button
              type="button"
              disabled={!canProceed}
              onClick={handleContinue}
              className="px-5 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition"
            >
              Continue to Upload →
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
