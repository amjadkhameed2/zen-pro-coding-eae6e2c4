// Payer normalization, source tracking, and billing context resolution.

export type PayerClass =
  "MEDICARE_FFS" | "MEDICARE_ADVANTAGE" | "COMMERCIAL" | "MEDICAID" | "UNKNOWN";

export type PayerResolution = {
  payer_name: string | null;
  payer_class: PayerClass;
  payer_source: "case" | "extracted" | "none";
  payer_confidence: "high" | "medium" | "low";
};

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const s = (v: unknown) => (v == null ? "" : String(v).trim());

const GENERIC_PAYER_RE = /^(general|unknown|unspecified|n\/a|none|self[- ]?pay)$/i;

export function normalizePayerClass(name: string | null | undefined): PayerClass {
  const clean = s(name);
  if (!clean || GENERIC_PAYER_RE.test(clean)) return "UNKNOWN";
  if (/medicare/i.test(clean)) {
    if (/advantage|part\s*c|replacement|\bma\b|\bhmo\b|\bppo\b/i.test(clean)) {
      return "MEDICARE_ADVANTAGE";
    }
    return "MEDICARE_FFS";
  }
  if (/medicaid|medi-cal/i.test(clean)) return "MEDICAID";
  return "COMMERCIAL";
}

export function resolvePayerContext(args: {
  casePayer?: string | null;
  extracted?: unknown;
}): PayerResolution {
  const caseVal = s(args.casePayer);
  if (caseVal && !GENERIC_PAYER_RE.test(caseVal)) {
    return {
      payer_name: caseVal,
      payer_class: normalizePayerClass(caseVal),
      payer_source: "case",
      payer_confidence: "high",
    };
  }

  const ins =
    isRec(args.extracted) && isRec(args.extracted["insurance"])
      ? (args.extracted["insurance"] as Rec)
      : null;
  const extractedVal = s(ins?.["payer_name"]);
  if (extractedVal && !GENERIC_PAYER_RE.test(extractedVal)) {
    return {
      payer_name: extractedVal,
      payer_class: normalizePayerClass(extractedVal),
      payer_source: "extracted",
      payer_confidence: "medium",
    };
  }

  return {
    payer_name: null,
    payer_class: "UNKNOWN",
    payer_source: "none",
    payer_confidence: "low",
  };
}

export type BillingEntityType =
  | "professional"
  | "hospital_inpatient_facility"
  | "hospital_outpatient_facility"
  | "asc_facility"
  | "other"
  | "unknown";

export type BillingContextResolution = {
  billing_entity_type: BillingEntityType;
  claim_form: "CMS-1500" | "UB-04" | null;
  place_of_service: string | null;
  on_campus_or_off_campus: "on_campus" | "off_campus" | null;
  medicare_billing_part: "A" | "B" | null;
  billing_payer_name: string | null;
  pos_ambiguous: boolean;
  pos_missing: boolean;
  issues: string[];
};

export function resolveBillingContext(args: {
  sourceNote?: string;
  extracted?: unknown;
  claimForm?: "CMS-1500" | "UB-04" | null;
  procedures?: Rec[];
  payer?: string | null;
}): BillingContextResolution {
  const note = s(args.sourceNote);
  const norm = note.toLowerCase();
  const enc =
    isRec(args.extracted) && isRec(args.extracted["encounter"])
      ? (args.extracted["encounter"] as Rec)
      : null;
  const procs = Array.isArray(args.procedures) ? args.procedures : [];

  const rawCampus = s(enc?.["on_campus_or_off_campus"]).toLowerCase();
  const onCampusDoc = rawCampus === "on_campus" || /\bon[- ]campus\b/i.test(norm);
  const offCampusDoc = rawCampus === "off_campus" || /\boff[- ]campus\b/i.test(norm);
  const campus: "on_campus" | "off_campus" | null = offCampusDoc
    ? "off_campus"
    : onCampusDoc
      ? "on_campus"
      : null;

  const rawEntity = s(enc?.["billing_entity_type"]).toLowerCase();
  const encounterType = s(enc?.["encounter_type"]);
  const documentedInpatient =
    /\binpatient\b|acute[- ]care hospital admission/i.test(encounterType) ||
    /\b(?:acute[- ]care\s+)?inpatient\s+(?:hospital|facility|claim|admission|setting)\b|\bhospitalized\b|\badmitted (?:to (?:the )?hospital|as an inpatient)\b/i.test(
      note,
    );
  let billingEntity: BillingEntityType = "unknown";
  if (
    rawEntity === "professional" ||
    rawEntity === "hospital_inpatient_facility" ||
    rawEntity === "hospital_outpatient_facility" ||
    rawEntity === "asc_facility" ||
    rawEntity === "other"
  ) {
    billingEntity = rawEntity;
    if (
      documentedInpatient &&
      rawEntity === "hospital_outpatient_facility" &&
      !/\boutpatient\b/i.test(encounterType)
    ) {
      billingEntity = "hospital_inpatient_facility";
    }
  } else if (documentedInpatient) {
    billingEntity = "hospital_inpatient_facility";
  } else if (/\b(professional\s+claim|surgeon['’]?s?\s+claim|physician\s+billing)\b/i.test(norm)) {
    billingEntity = "professional";
  } else if (/\b(facility\s+claim|ub-?04|837i|hospital\s+facility\s+billing)\b/i.test(norm)) {
    billingEntity = /\basc\b|ambulatory\s+surgi/i.test(norm)
      ? "asc_facility"
      : /\bhospital\s+outpatient\b/i.test(norm)
        ? "hospital_outpatient_facility"
        : "unknown";
  }

  // Determine claim_form: explicit arg > extracted > unambiguous entity
  const encForm = s(enc?.["claim_form"]).toUpperCase();
  let claimForm: "CMS-1500" | "UB-04" | null =
    args.claimForm === "CMS-1500" || args.claimForm === "UB-04"
      ? args.claimForm
      : encForm === "CMS-1500" || encForm === "UB-04"
        ? (encForm as "CMS-1500" | "UB-04")
        : null;
  if (!claimForm && /\bUB-?04\b|\b837i\b/i.test(norm)) claimForm = "UB-04";

  const isSurgicalOrAsc =
    /\b(ambulatory\s+surgi|\basc\b|operating\s+room|operative\s+report|arthroscop|meniscectom|anesthesia)\b/i.test(
      norm,
    ) || procs.some((p) => /^[1-6]\d{4}$/.test(s(p["cpt"] || p["hcpcs"])));

  if (!claimForm) {
    if (billingEntity === "professional") claimForm = "CMS-1500";
    else if (
      billingEntity === "hospital_inpatient_facility" ||
      billingEntity === "hospital_outpatient_facility" ||
      billingEntity === "asc_facility"
    )
      claimForm = "UB-04";
    else if (!isSurgicalOrAsc && !/\bhospital\s+outpatient\b/i.test(norm)) {
      // Routine office/outpatient E/M without facility ambiguity defaults to professional CMS-1500 only if POS 11 is established
      const procPos = s(procs[0]?.["place_of_service"]) || s(enc?.["place_of_service"]);
      if (procPos === "11") {
        claimForm = "CMS-1500";
        billingEntity = "professional";
      }
    }
  }

  const procPos = s(procs.find((p) => s(p["place_of_service"]))?.["place_of_service"]);
  const encPos = s(enc?.["place_of_service"]).replace(/\D/g, "");
  const facilityClaim =
    billingEntity === "hospital_inpatient_facility" ||
    billingEntity === "hospital_outpatient_facility" ||
    billingEntity === "asc_facility";
  const pos = facilityClaim || claimForm === "UB-04" ? null : procPos || encPos || null;

  const isHospOutpatient =
    /\bhospital\s+outpatient(?:\s+department)?\b|\boutpatient\s+hospital\b/i.test(norm);
  const posAmbiguous =
    (isHospOutpatient && !campus && (pos === "19" || pos === "22" || !pos)) ||
    (pos === "19" && !offCampusDoc);

  const posMissing =
    !facilityClaim &&
    claimForm !== "UB-04" &&
    (!pos || procs.some((p) => !s(p["place_of_service"]) && !encPos));

  const issues: string[] = [];
  if (billingEntity === "hospital_inpatient_facility" && claimForm === "CMS-1500") {
    issues.push(
      "Inpatient hospital facility billing requires an institutional UB-04 / 837I claim, not CMS-1500.",
    );
    claimForm = "UB-04";
  }
  if (
    rawEntity === "hospital_outpatient_facility" &&
    documentedInpatient &&
    /\boutpatient\b/i.test(encounterType)
  ) {
    issues.push(
      "Encounter data conflicts: the extracted encounter is both inpatient and outpatient.",
    );
  }
  if (claimForm === "UB-04" && billingEntity === "unknown") {
    issues.push(
      "UB-04 institutional billing is documented, but inpatient versus outpatient facility context is not established.",
    );
  }
  if (posAmbiguous) {
    issues.push(
      pos === "19" && !offCampusDoc
        ? "POS 19 (off-campus hospital outpatient) is not established by the record; confirm whether the hospital outpatient department is on-campus (POS 22) or off-campus (POS 19)."
        : "Hospital outpatient department documented without on-campus (POS 22) vs off-campus (POS 19) status.",
    );
  } else if (posMissing && note) {
    issues.push("Place of Service (POS) is missing or not established by the record.");
  }

  if (!claimForm && note) {
    issues.push(
      "Billing entity / claim form (CMS-1500 professional vs UB-04 facility) is not established by the record.",
    );
  }

  const medicarePart: "A" | "B" | null =
    normalizePayerClass(args.payer) === "MEDICARE_FFS"
      ? billingEntity === "hospital_inpatient_facility"
        ? "A"
        : billingEntity === "professional" ||
            billingEntity === "hospital_outpatient_facility" ||
            billingEntity === "asc_facility"
          ? "B"
          : null
      : null;

  return {
    billing_entity_type: billingEntity,
    claim_form: claimForm,
    place_of_service: pos,
    on_campus_or_off_campus: campus,
    medicare_billing_part: medicarePart,
    billing_payer_name: medicarePart
      ? `Medicare Part ${medicarePart} (Traditional Fee-for-Service)`
      : s(args.payer) || null,
    pos_ambiguous: posAmbiguous,
    pos_missing: posMissing,
    issues,
  };
}
