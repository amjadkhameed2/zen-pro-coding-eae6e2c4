// Payer & claim form definitions shared by the upload modal, Documents panel,
// and coding/compliance pipeline.

export type ClaimFormType = "CMS-1500" | "UB-04";
export type PayerCategory = "Medicare" | "Commercial";

export const MEDICARE_PAYER_OPTIONS = [
  "Medicare Part A",
  "Medicare Part B",
  "Medicare Advantage Plan",
] as const;

export const COMMERCIAL_PAYER_OPTIONS = [
  "General",
  "Medicaid",
  "Blue Cross Blue Shield",
  "Aetna",
  "Cigna",
  "UnitedHealthcare",
  "Humana",
  "Tricare",
  "Workers' Comp",
  "Auto Insurance",
  "Self-pay / Other",
] as const;

export const PAYER_OPTIONS = [
  ...MEDICARE_PAYER_OPTIONS,
  ...COMMERCIAL_PAYER_OPTIONS,
] as const;

export function isMedicarePayer(payer?: string | null): boolean {
  if (!payer) return false;
  return /medicare/i.test(payer.trim());
}
