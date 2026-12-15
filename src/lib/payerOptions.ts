// Payer Ruleset Registry (Part 6.2 of General Coding Improvement Framework)
export type ClaimFormType = "CMS-1500" | "UB-04";
export type PayerCategory = "Medicare" | "Commercial";

export type PayerRuleset = {
  payer_id: string;
  payer_name: string;
  payer_type: PayerCategory;
  bilateral_units: 1 | 2;
  modifier_57_policy: "strict_90_day" | "standard";
  modifier_25_policy: "strict_separate_em" | "standard";
  laterality_required: boolean;
  lcd_ncd_applicable: boolean;
  timely_filing_days: number;
};

export const MEDICARE_PAYER_OPTIONS = [
  "Medicare Part B (Traditional Fee-for-Service)",
  "Medicare Advantage (Part C)",
  "Railroad Medicare",
] as const;

export const COMMERCIAL_PAYER_OPTIONS = [
  "General",
  "UnitedHealthcare",
  "Aetna",
  "Blue Cross Blue Shield (BCBS)",
  "Cigna",
  "Humana",
  "Anthem",
  "Tricare",
  "Medicaid",
  "Workers Compensation",
] as const;

export const PAYER_OPTIONS = [
  ...MEDICARE_PAYER_OPTIONS,
  ...COMMERCIAL_PAYER_OPTIONS,
] as const;

export function getPayerRuleset(payerName: string | null | undefined): PayerRuleset {
  const raw = (payerName ?? "").trim();
  const isMedicare = /medicare/i.test(raw) && !/advantage|part c|replacement|\bMA\b/i.test(raw);
  const isMedicareAdv = /medicare advantage|part c/i.test(raw);

  if (isMedicare) {
    return {
      payer_id: "medicare_ffs",
      payer_name: raw || "Medicare Part B",
      payer_type: "Medicare",
      bilateral_units: 1,
      modifier_57_policy: "strict_90_day",
      modifier_25_policy: "strict_separate_em",
      laterality_required: true,
      lcd_ncd_applicable: true,
      timely_filing_days: 365,
    };
  }

  if (isMedicareAdv) {
    return {
      payer_id: "medicare_advantage",
      payer_name: raw,
      payer_type: "Medicare",
      bilateral_units: 1,
      modifier_57_policy: "strict_90_day",
      modifier_25_policy: "strict_separate_em",
      laterality_required: true,
      lcd_ncd_applicable: true,
      timely_filing_days: 180,
    };
  }

  return {
    payer_id: raw ? raw.toLowerCase().replace(/[^a-z0-9]+/g, "_") : "commercial_general",
    payer_name: raw || "General Commercial",
    payer_type: "Commercial",
    bilateral_units: 1,
    modifier_57_policy: "standard",
    modifier_25_policy: "standard",
    laterality_required: true,
    lcd_ncd_applicable: false,
    timely_filing_days: 90,
  };
}
