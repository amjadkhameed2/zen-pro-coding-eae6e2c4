// Setting-aware CMS NCCI table selection (Practitioner vs. Hospital Outpatient vs. DME).
// Falls back to Practitioner tables if Hospital/DME tables are absent in an older or test DB.

export type NcciPtpTable = "ncci_ptp_edits" | "ncci_ptp_hospital_edits";
export type NcciMueTable = "ncci_mue_limits" | "ncci_mue_hospital_limits" | "ncci_mue_dme_limits";

/** Places of service governed by Hospital Outpatient / Facility NCCI edits. */
const HOSPITAL_NCCI_POS = new Set(["19", "21", "22", "23", "24", "51", "61"]);
const DME_CODE_RE = /^[EKL]\d{4}$/i;

export function normalizePos(pos?: string | null): string {
  const digits = String(pos ?? "").replace(/\D/g, "");
  return digits ? digits.slice(0, 2).padStart(2, "0") : "";
}

export function isHospitalNcciPos(pos?: string | null): boolean {
  return HOSPITAL_NCCI_POS.has(normalizePos(pos));
}

export function ncciPtpTableForPos(pos?: string | null): NcciPtpTable {
  return isHospitalNcciPos(pos) ? "ncci_ptp_hospital_edits" : "ncci_ptp_edits";
}

export function ncciMueTableForLine(code: string, pos?: string | null): NcciMueTable {
  const normPos = normalizePos(pos);
  if (isHospitalNcciPos(normPos)) return "ncci_mue_hospital_limits";
  if (normPos === "12" || DME_CODE_RE.test(code.trim())) return "ncci_mue_dme_limits";
  return "ncci_mue_limits";
}
