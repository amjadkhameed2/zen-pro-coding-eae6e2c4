// General rules for diagnostic tests that can be billed as global / technical / professional.
// Nothing here is specific to one patient or one note: every rule works from the CPT code family,
// the place of service and what the note says about WHERE the tracing was done and WHO interpreted it.

/** Places of service where the facility bills the technical component (so the practice bills -26 / professional only). */
export const FACILITY_POS = new Set(["19", "21", "22", "23", "24", "31", "34", "51", "61"]);

const num = (code: string): number | null => (/^\d{5}$/.test(code) ? Number(code) : null);

/**
 * Diagnostic-test code ranges. These services have no pre- or post-service work that overlaps an E/M,
 * so NCCI does NOT require modifier 25 on the E/M billed the same day (unlike minor procedures with a
 * 000/010 global period, or therapeutic injections/infusions).
 */
const DIAGNOSTIC_RANGES: Array<[number, number]> = [
  [93000, 93356], // ECG, rhythm strips, stress tests, Holter, device checks, echocardiography
  // (cardiac catheterization 93451+ and cardiac rehab 93797/93798 are real procedures/therapy: not listed)
  [93880, 93998], // non-invasive vascular studies
  [94010, 94375], // spirometry / pulmonary function testing
  [94726, 94799], // plethysmography, diffusing capacity, pulse oximetry
  [95800, 95830], // sleep studies
  [95860, 95999], // EMG, nerve conduction, EEG, evoked potentials
  [91010, 91299], // GI motility / pH studies
  [92081, 92145], // visual fields, ophthalmic diagnostic testing
  [92225, 92287], // ophthalmoscopy, fundus photography, ophthalmic imaging
  [92550, 92597], // audiology
];

export function isDiagnosticTestCode(code: string): boolean {
  const n = num(code.toUpperCase());
  if (n === null) return false;
  return DIAGNOSTIC_RANGES.some(([lo, hi]) => n >= lo && n <= hi);
}

/**
 * CMS PFS PC/TC indicator: 1 = diagnostic test (PC and TC can be split), 2 = professional component only,
 * 3 = technical component only, 4 = global test only. Any of these identifies a diagnostic test.
 */
export function isDiagnosticByPctc(pctcInd: string | null | undefined): boolean {
  return ["1", "2", "3", "4"].includes(String(pctcInd ?? "").trim());
}

// ------------------------------------------------------------------ ECG: global vs technical vs professional
const ECG_COMPONENT_CODES = new Set(["93000", "93005", "93010"]);
const ECG_WORD = /\b(ecg|ekg|electrocardiogra(?:m|phy))\b/i;

/** The tracing itself was recorded by the practice (not an outside/prior tracing that was merely reviewed). */
const TRACING_DONE_HERE =
  /\b(ecg|ekg|electrocardiogram|12[- ]lead)\b[^.\n;]{0,60}\b(performed|obtained|done|recorded|completed|acquired|run)\b[^.\n;]{0,40}\b(in[- ]office|in[- ]clinic|in the (office|clinic)|at (the )?(office|clinic)|at today'?s visit|today|on[- ]site|point[- ]of[- ]care|here)\b|\b(in[- ]office|in[- ]clinic|office|clinic|point[- ]of[- ]care)\s+(12[- ]lead\s+)?(ecg|ekg|electrocardiogram)\b|\b(performed|obtained|done|recorded)\b[^.\n;]{0,25}\b(in[- ]office|in[- ]clinic)\b[^.\n;]{0,40}\b(ecg|ekg|electrocardiogram|12[- ]lead)\b/i;

/** The billing provider interpreted it and documented a result. */
const PROVIDER_INTERPRETED =
  /\b(independently\s+interpreted|interpreted\s+by\s+(the\s+)?(provider|physician|me|undersigned|clinician)|(reviewed\s+and\s+)?interpreted\s+by\s+(the\s+)?(provider|physician)|my\s+interpretation|interpretation\s*(and|&)\s*report|ecg\s+interpretation\s*:|read\s+by\s+(me|the\s+provider))\b/i;

/** The ECG was recorded/read elsewhere and only reviewed today. */
const OUTSIDE_ECG =
  /\b(outside|prior|previous|old|hospital|ed|er|emergency)\s+(ecg|ekg|electrocardiogram)\b|\b(ecg|ekg|electrocardiogram)\s+(from|done at|performed at)\s+(the\s+)?(hospital|er|ed|emergency|outside|another)\b/i;

export type ComponentFix = { from: string; to: string; reason: string; rule_ref: string };

/**
 * Pick the right ECG code from where it was performed and who interpreted it:
 *   - recorded in the office AND interpreted by the billing provider, non-facility POS  -> 93000 (global)
 *   - recorded in the office, no interpretation documented                              -> 93005 (tracing only)
 *   - interpretation only (tracing recorded elsewhere) or facility POS                  -> 93010 (professional)
 * Returns null when the billed code is already right or the note does not say enough to decide.
 */
export function resolveEcgComponent(args: {
  code: string;
  pos: string;
  note: string;
}): ComponentFix | null {
  const code = args.code.toUpperCase();
  if (!ECG_COMPONENT_CODES.has(code) || !ECG_WORD.test(args.note)) return null;

  const facility = FACILITY_POS.has(args.pos);
  // Look only at sentences that mention the ECG, so an unrelated "interpreted" elsewhere in the note can't leak in.
  // Hard-wrapped notes split a sentence across lines, so un-wrap lines that do not start a new bullet/heading first.
  const unwrapped = args.note.replace(/\n(?!\s*(?:[-*•]|\d+[.)]|#|[A-Z][A-Za-z /]{1,30}:))/g, " ");
  const ecgText = unwrapped
    .split(/\n+|(?<=[.;])\s+/)
    .filter((l) => ECG_WORD.test(l))
    .join("\n");
  if (OUTSIDE_ECG.test(ecgText) && !TRACING_DONE_HERE.test(ecgText)) return null;

  const tracingHere = TRACING_DONE_HERE.test(ecgText);
  const interpreted = PROVIDER_INTERPRETED.test(ecgText);

  if (!facility && tracingHere && interpreted && code !== "93000") {
    return {
      from: code,
      to: "93000",
      reason:
        "The ECG was recorded in the office and interpreted by the billing provider (non-facility POS), so the global code 93000 applies. 93005/93010 are only for a single component.",
      rule_ref: "CPT 93000-93010 / CMS PFS PC-TC indicator 4 (global)",
    };
  }
  if (!facility && tracingHere && !interpreted && code === "93010") {
    return {
      from: code,
      to: "93005",
      reason:
        "The tracing was recorded in the office but no provider interpretation is documented, so only the technical component (93005) is supported.",
      rule_ref: "CPT 93005 / CMS PFS PC-TC indicator 3",
    };
  }
  return null;
}
