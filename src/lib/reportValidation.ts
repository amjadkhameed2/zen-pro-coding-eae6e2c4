// Field-by-field validation for report demographics (Part 3).
// Never invents values — missing fields surface as "Not found in documentation".

export const MISSING = "Not found in documentation";

export type FieldStatus = "ok" | "missing" | "invalid" | "conflict";

export type FieldCheck = {
  field: string;
  label: string;
  value: string | null;
  status: FieldStatus;
  message: string;
};

export type Demographics = {
  patient_name?: string | null;
  patient_ref?: string | null;
  mrn?: string | null;
  date_of_birth?: string | null;
  dob?: string | null;
  age?: number | null;
  sex?: string | null;
  phone_number?: string | null;
};

export type Insurance = {
  payer?: string | null;
  payer_name?: string | null;
  member_id?: string | null;
  group_number?: string | null;
};

export type EncounterMeta = {
  date_of_service?: string | null;
  place_of_service?: string | null;
  facility?: string | null;
  provider?: string | null;
  referring_provider?: string | null;
  rendering_provider?: string | null;
  npi?: string | null;
  document_number?: string | null;
};

export type Conflict = { field: string; values?: string[]; note?: string };

const nameOk = (v: string) => /^[A-Za-z .,'\-/()]+$/.test(v.trim());
const phoneOk = (v: string) => (v.match(/\d/g) ?? []).length >= 7;
const isoDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v.trim());
const futureDate = (v: string) => {
  const d = new Date(v.trim());
  return !Number.isNaN(d.getTime()) && d.getTime() > Date.now();
};

function check(
  field: string,
  label: string,
  raw: string | number | null | undefined,
  validator?: (v: string) => boolean,
  invalidMsg = "Value does not look valid",
): FieldCheck {
  const value = raw == null || String(raw).trim() === "" ? null : String(raw).trim();
  if (value === null) return { field, label, value: null, status: "missing", message: MISSING };
  if (validator && !validator(value)) {
    return { field, label, value, status: "invalid", message: invalidMsg };
  }
  return { field, label, value, status: "ok", message: value };
}

export function validateReportFields(
  demo: Demographics | null | undefined,
  insurance: Insurance | null | undefined,
  encounter: EncounterMeta | null | undefined,
  conflicts: Conflict[] | null | undefined,
): FieldCheck[] {
  const dobRaw = demo?.date_of_birth || demo?.dob || null;
  const checks: FieldCheck[] = [
    check(
      "patient_name",
      "Patient name",
      demo?.patient_name,
      nameOk,
      "Name should contain letters only",
    ),
    check("mrn", "Patient ID / MRN", demo?.mrn ?? demo?.patient_ref),
    check(
      "date_of_birth",
      "Date of birth",
      dobRaw,
      (v) => isoDate(v) && !futureDate(v),
      "DOB must be a valid past date",
    ),
    check("age", "Age", demo?.age, (v) => /^\d{1,3}$/.test(v), "Age must be a number"),
    check("sex", "Sex", demo?.sex),
    check(
      "phone_number",
      "Phone number",
      demo?.phone_number,
      phoneOk,
      "Phone must contain at least 7 digits",
    ),
    check("payer_name", "Insurance", insurance?.payer_name),
    check("member_id", "Member ID", insurance?.member_id),
    check("group_number", "Group number", insurance?.group_number),
    check(
      "date_of_service",
      "Date of service",
      encounter?.date_of_service,
      (v) => isoDate(v) && !futureDate(v),
      "DOS must be a valid past date",
    ),
    check("place_of_service", "Place of service", encounter?.place_of_service),
    check("facility", "Facility", encounter?.facility),
    check("referring_provider", "Referring provider", encounter?.referring_provider),
    check("rendering_provider", "Rendering provider", encounter?.rendering_provider),
    check(
      "npi",
      "NPI",
      encounter?.npi,
      (v) => /^\d{10}$/.test(v.replace(/\D/g, "")),
      "NPI must be exactly 10 digits",
    ),
    check("document_number", "Document number", encounter?.document_number),
  ];
  if (conflicts && conflicts.length > 0) {
    for (const c of conflicts) {
      checks.push({
        field: c.field,
        label: c.field,
        value: (c.values ?? []).join(" vs ") || null,
        status: "conflict",
        message: `Conflict found: ${(c.values ?? []).join(" vs ")}${c.note ? ` — ${c.note}` : ""}`,
      });
    }
  }
  return checks;
}

export function fmtField(f: FieldCheck): string {
  return f.status === "ok" ? (f.value ?? MISSING) : MISSING;
}
