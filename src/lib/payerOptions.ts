// Payer list shared by the upload page and the case Documents panel.
// The AI coding pipeline reads cases.payer and applies that payer's
// billing instructions, SOPs, medical policy and LCD/NCD coverage as of
// the current date.
export const PAYER_OPTIONS = [
  "Medicare",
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
