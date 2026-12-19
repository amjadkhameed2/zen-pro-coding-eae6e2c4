// 835 ERA remittance parsing + CARC / RARC classification for the self-learning
// loop. The point: a denial must be saved WITH its reason, because only some
// reasons say anything about whether the CODING was wrong:
//
//   coding / medical necessity / bundling / non-covered  -> negative example
//   missing documentation / auth / eligibility / TF / dup -> admin gap (NOT a code error)
//   CO-45 fee-schedule adjustment, PR-1/2/3, CO-253       -> informational, not a denial
//
// Data: a curated subset of the X12 CARC/RARC code lists (the complete, current
// lists are published free by X12 / WPC; load them through an Upgrade Pack of
// kind `carc_rarc` to extend or override).

export type CarcCategory =
  | "coding_error"
  | "medical_necessity"
  | "bundling"
  | "non_covered"
  | "missing_documentation"
  | "authorization"
  | "eligibility"
  | "timely_filing"
  | "duplicate"
  | "cob"
  | "provider_enrollment"
  | "wrong_payer"
  | "contractual_adjustment"
  | "patient_responsibility"
  | "other";

export type LearningSignal = "negative_example" | "admin_gap" | "informational";

export type CarcInfo = { description: string; category: CarcCategory };

export const CARC: Record<string, CarcInfo> = {
  "1": { description: "Deductible amount", category: "patient_responsibility" },
  "2": { description: "Coinsurance amount", category: "patient_responsibility" },
  "3": { description: "Co-payment amount", category: "patient_responsibility" },
  "4": {
    description:
      "Procedure code inconsistent with the modifier used or a required modifier is missing",
    category: "coding_error",
  },
  "5": {
    description: "Procedure code/bill type inconsistent with place of service",
    category: "coding_error",
  },
  "6": {
    description: "Procedure/revenue code inconsistent with the patient's age",
    category: "coding_error",
  },
  "7": {
    description: "Procedure/revenue code inconsistent with the patient's gender",
    category: "coding_error",
  },
  "8": {
    description: "Procedure code inconsistent with the provider type/specialty",
    category: "provider_enrollment",
  },
  "9": { description: "Diagnosis inconsistent with the patient's age", category: "coding_error" },
  "10": {
    description: "Diagnosis inconsistent with the patient's gender",
    category: "coding_error",
  },
  "11": { description: "Diagnosis inconsistent with the procedure", category: "medical_necessity" },
  "12": {
    description: "Diagnosis inconsistent with the provider type",
    category: "provider_enrollment",
  },
  "15": {
    description:
      "Authorization number missing, invalid, or does not apply to the billed services/provider",
    category: "authorization",
  },
  "16": {
    description: "Claim/service lacks information or has submission/billing error(s)",
    category: "missing_documentation",
  },
  "18": { description: "Exact duplicate claim/service", category: "duplicate" },
  "19": {
    description: "Work-related injury - liability of the Workers' Compensation carrier",
    category: "cob",
  },
  "22": {
    description: "May be covered by another payer per coordination of benefits",
    category: "cob",
  },
  "23": { description: "Impact of prior payer(s) adjudication", category: "cob" },
  "24": {
    description: "Charges covered under a capitation agreement",
    category: "contractual_adjustment",
  },
  "26": { description: "Expenses incurred prior to coverage", category: "eligibility" },
  "27": { description: "Expenses incurred after coverage terminated", category: "eligibility" },
  "29": { description: "Time limit for filing has expired", category: "timely_filing" },
  "31": { description: "Patient cannot be identified as our insured", category: "eligibility" },
  "45": {
    description: "Charge exceeds fee schedule / maximum allowable (contractual obligation)",
    category: "contractual_adjustment",
  },
  "50": {
    description: "Non-covered: not deemed a medical necessity by the payer",
    category: "medical_necessity",
  },
  "55": {
    description: "Procedure/treatment deemed experimental/investigational",
    category: "non_covered",
  },
  "56": { description: "Procedure/treatment not deemed proven effective", category: "non_covered" },
  "58": {
    description: "Treatment rendered in an inappropriate or invalid place of service",
    category: "coding_error",
  },
  "59": {
    description: "Processed based on multiple or concurrent procedure rules",
    category: "contractual_adjustment",
  },
  "96": { description: "Non-covered charge(s)", category: "non_covered" },
  "97": {
    description:
      "Benefit included in the payment/allowance for another service already adjudicated",
    category: "bundling",
  },
  "109": {
    description: "Claim/service not covered by this payer/contractor - send to correct payer",
    category: "wrong_payer",
  },
  "119": {
    description: "Benefit maximum for this time period or occurrence has been reached",
    category: "non_covered",
  },
  "131": { description: "Claim-specific negotiated discount", category: "contractual_adjustment" },
  "138": {
    description: "Appeal procedures not followed or time limits not met",
    category: "timely_filing",
  },
  "140": {
    description: "Patient/insured health identification number and name do not match",
    category: "eligibility",
  },
  "146": {
    description: "Diagnosis was invalid for the date(s) of service reported",
    category: "coding_error",
  },
  "148": {
    description: "Information from another provider was not provided or was insufficient",
    category: "missing_documentation",
  },
  "150": {
    description: "Information submitted does not support this level of service",
    category: "coding_error",
  },
  "151": {
    description: "Information submitted does not support this many/frequency of services",
    category: "coding_error",
  },
  "167": {
    description: "This (these) diagnosis(es) is (are) not covered",
    category: "medical_necessity",
  },
  "170": {
    description: "Payment denied when performed/billed by this type of provider",
    category: "provider_enrollment",
  },
  "181": {
    description: "Procedure code was invalid on the date of service",
    category: "coding_error",
  },
  "182": {
    description: "Procedure modifier was invalid on the date of service",
    category: "coding_error",
  },
  "185": {
    description: "The rendering provider is not eligible to perform the service billed",
    category: "provider_enrollment",
  },
  "197": {
    description: "Precertification/authorization/notification absent",
    category: "authorization",
  },
  "198": { description: "Precertification/authorization exceeded", category: "authorization" },
  "199": { description: "Revenue code and procedure code do not match", category: "coding_error" },
  "204": {
    description: "Service/equipment/drug not covered under the patient's current benefit plan",
    category: "non_covered",
  },
  "209": {
    description:
      "Per regulatory or other agreement the provider cannot collect this amount from the patient",
    category: "contractual_adjustment",
  },
  "226": {
    description:
      "Information requested from the billing/rendering provider was not provided or was insufficient",
    category: "missing_documentation",
  },
  "227": {
    description:
      "Information requested from the patient/insured was not provided or was insufficient",
    category: "missing_documentation",
  },
  "234": { description: "This procedure is not paid separately", category: "bundling" },
  "236": {
    description:
      "Procedure or procedure/modifier combination not compatible with another procedure on the same day (NCCI)",
    category: "bundling",
  },
  "237": { description: "Legislated/regulatory penalty", category: "contractual_adjustment" },
  "243": {
    description: "Services not authorized by network/primary care providers",
    category: "authorization",
  },
  "250": {
    description:
      "Attachment/documentation received was the wrong document; expected one still missing",
    category: "missing_documentation",
  },
  "251": {
    description: "Attachment/documentation received was incomplete or deficient",
    category: "missing_documentation",
  },
  "252": {
    description: "An attachment/other documentation is required to adjudicate this claim/service",
    category: "missing_documentation",
  },
  "253": {
    description: "Sequestration - reduction in federal payment",
    category: "contractual_adjustment",
  },
  "272": { description: "Coverage/program guidelines were not met", category: "medical_necessity" },
  "273": { description: "Coverage/program guidelines were exceeded", category: "non_covered" },
  "288": { description: "Referral absent", category: "authorization" },
  "298": {
    description: "The billing provider is not eligible to receive payment for the service billed",
    category: "provider_enrollment",
  },
  "302": {
    description: "Precertification/authorization time limit has expired",
    category: "authorization",
  },
  B7: {
    description:
      "Provider not certified/eligible to be paid for this procedure/service on this date of service",
    category: "provider_enrollment",
  },
  B9: { description: "Patient is enrolled in a hospice", category: "eligibility" },
  B10: {
    description: "Allowed amount reduced because a component of the basic procedure/test was paid",
    category: "bundling",
  },
  B12: {
    description: "Services not documented in patient's medical records",
    category: "missing_documentation",
  },
  B13: { description: "Previously paid", category: "duplicate" },
  B14: {
    description: "Only one visit or consultation per physician per day is covered",
    category: "coding_error",
  },
  B16: { description: "'New patient' qualifications were not met", category: "coding_error" },
};

export const RARC: Record<string, { description: string; category: CarcCategory }> = {
  M51: { description: "Missing/incomplete/invalid procedure code(s)", category: "coding_error" },
  M76: {
    description: "Missing/incomplete/invalid diagnosis or condition",
    category: "coding_error",
  },
  M127: {
    description: "Missing patient medical record for this service",
    category: "missing_documentation",
  },
  MA63: { description: "Missing/incomplete/invalid principal diagnosis", category: "coding_error" },
  MA130: {
    description:
      "Claim contains incomplete/invalid information; unprocessable - submit a new claim",
    category: "missing_documentation",
  },
  N1: {
    description: "You may appeal this decision in writing within the required time limits",
    category: "other",
  },
  N4: { description: "Missing/incomplete/invalid prior insurance carrier EOB", category: "cob" },
  N19: { description: "Procedure code incidental to primary procedure", category: "bundling" },
  N20: {
    description: "Service not payable with other service rendered on the same date",
    category: "bundling",
  },
  N29: {
    description: "Missing documentation/orders/notes/summary/report/chart",
    category: "missing_documentation",
  },
  N54: {
    description: "Claim information is inconsistent with pre-certified/authorized services",
    category: "authorization",
  },
  N115: {
    description: "Decision based on a Local Coverage Determination (LCD)",
    category: "medical_necessity",
  },
  N130: {
    description: "Consult plan benefit documents for restrictions on this service",
    category: "non_covered",
  },
  N211: { description: "You may not appeal this decision", category: "other" },
  N290: {
    description: "Missing/incomplete/invalid rendering provider primary identifier",
    category: "provider_enrollment",
  },
  N362: {
    description: "Number of days or units of service exceeds acceptable maximum",
    category: "coding_error",
  },
  N386: {
    description: "Decision based on a National Coverage Determination (NCD)",
    category: "medical_necessity",
  },
  N432: { description: "Adjustment based on a Recovery Audit", category: "other" },
  N522: {
    description: "Duplicate of a claim processed, or to be processed, as a crossover claim",
    category: "duplicate",
  },
  N657: {
    description: "This should be billed with the appropriate code for these services",
    category: "coding_error",
  },
};

const SIGNAL_OF: Record<CarcCategory, LearningSignal> = {
  coding_error: "negative_example",
  medical_necessity: "negative_example",
  bundling: "negative_example",
  non_covered: "negative_example",
  missing_documentation: "admin_gap",
  authorization: "admin_gap",
  eligibility: "admin_gap",
  timely_filing: "admin_gap",
  duplicate: "admin_gap",
  cob: "admin_gap",
  provider_enrollment: "admin_gap",
  wrong_payer: "admin_gap",
  contractual_adjustment: "informational",
  patient_responsibility: "informational",
  other: "informational",
};

export type Adjustment = {
  group: "CO" | "PR" | "OA" | "PI" | "CR" | string;
  carc: string;
  amount: number | null;
  line?: number | null;
  category: CarcCategory;
  signal: LearningSignal;
  description: string;
};

export type EraLine = {
  line: number;
  code: string;
  modifiers: string[];
  billed: number | null;
  paid: number | null;
  units: number | null;
  adjustments: Adjustment[];
  rarcs: string[];
};

export type ParsedEra = {
  format: "x12_835" | "text";
  claim_status: string | null;
  billed: number | null;
  paid: number | null;
  lines: EraLine[];
  claim_adjustments: Adjustment[];
  rarcs: string[];
};

const num = (v: string | undefined) => {
  if (v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function classifyCarc(
  group: string,
  carc: string,
  extra?: Record<string, CarcInfo>,
): Pick<Adjustment, "category" | "signal" | "description"> {
  const code = carc.replace(/^0+(?=\d)/, "").toUpperCase();
  const info = extra?.[code] ?? CARC[code];
  let category: CarcCategory = info?.category ?? "other";
  // Group code overrides: PR is always patient responsibility, regardless of reason.
  if (group === "PR") category = "patient_responsibility";
  return {
    category,
    signal: SIGNAL_OF[category],
    description: info?.description ?? `CARC ${code} (not in table)`,
  };
}

/** Parse an X12 835 (segments `~`, elements `*`) or loose text such as "CO-45 $120.00, CO-50". */
export function parseEra(raw: string, extra?: { carc?: Record<string, CarcInfo> }): ParsedEra {
  const text = raw.trim();
  if (/\bCLP\*|\bCAS\*|\bSVC\*/.test(text)) return parseX12(text, extra?.carc);
  return parseLoose(text, extra?.carc);
}

function parseX12(text: string, extra?: Record<string, CarcInfo>): ParsedEra {
  const segs = text
    .split(/~|\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const era: ParsedEra = {
    format: "x12_835",
    claim_status: null,
    billed: null,
    paid: null,
    lines: [],
    claim_adjustments: [],
    rarcs: [],
  };
  let cur: EraLine | null = null;
  let lineNo = 0;
  for (const seg of segs) {
    const e = seg.split("*");
    switch (e[0]) {
      case "CLP":
        era.claim_status = e[2] ?? null;
        era.billed = num(e[3]);
        era.paid = num(e[4]);
        cur = null;
        break;
      case "SVC": {
        lineNo++;
        const [, code = "", ...mods] = (e[1] ?? "").split(":");
        cur = {
          line: lineNo,
          code: code.toUpperCase(),
          modifiers: mods.filter(Boolean),
          billed: num(e[2]),
          paid: num(e[3]),
          units: num(e[5]),
          adjustments: [],
          rarcs: [],
        };
        era.lines.push(cur);
        break;
      }
      case "CAS": {
        const group = e[1] ?? "";
        for (let i = 2; i + 1 < e.length; i += 3) {
          const carc = e[i];
          if (!carc) continue;
          const adj: Adjustment = {
            group,
            carc: carc.toUpperCase(),
            amount: num(e[i + 1]),
            line: cur?.line ?? null,
            ...classifyCarc(group, carc, extra),
          };
          (cur ? cur.adjustments : era.claim_adjustments).push(adj);
        }
        break;
      }
      case "LQ":
        if (e[1] === "HE" && e[2]) {
          const r = e[2].toUpperCase();
          (cur ? cur.rarcs : era.rarcs).push(r);
          if (cur) era.rarcs.push(r);
        }
        break;
      case "MIA":
      case "MOA":
        for (const f of e.slice(1)) if (/^(MA|N)\d+$/i.test(f)) era.rarcs.push(f.toUpperCase());
        break;
    }
  }
  era.rarcs = [...new Set(era.rarcs)];
  return era;
}

function parseLoose(text: string, extra?: Record<string, CarcInfo>): ParsedEra {
  const era: ParsedEra = {
    format: "text",
    claim_status: null,
    billed: null,
    paid: null,
    lines: [],
    claim_adjustments: [],
    rarcs: [],
  };
  const re =
    /\b(CO|PR|OA|PI|CR)\s*[-:\s]\s*([A-Z]?\d{1,3})\b(?:[^\d\n$]{0,12}\$?\s*(\d[\d,]*\.\d{2}))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    era.claim_adjustments.push({
      group: m[1]!,
      carc: m[2]!.toUpperCase(),
      amount: m[3] ? Number(m[3].replace(/,/g, "")) : null,
      line: null,
      ...classifyCarc(m[1]!, m[2]!, extra),
    });
  }
  const rarc = text.match(/\b(?:MA|N|M)\d{1,3}\b/g) ?? [];
  era.rarcs = [...new Set(rarc.map((r) => r.toUpperCase()))].filter((r) => RARC[r]);
  const paid = text.match(/\b(?:paid|payment|paid amount)[^\d$\n]{0,15}\$?\s*(\d[\d,]*\.\d{2})/i);
  if (paid) era.paid = Number(paid[1]!.replace(/,/g, ""));
  return era;
}

export type OutcomeSummary = {
  outcome:
    "paid" | "partially_paid" | "denied_coding" | "denied_admin" | "denied_other" | "informational";
  signals: Array<{
    signal: "trusted" | LearningSignal;
    line: number | null;
    code: string | null;
    carc: string | null;
    category: CarcCategory | null;
    detail: string;
  }>;
  notes: string[];
};

/**
 * Turns a parsed remittance into learning signals (the table in the architecture guide).
 * A line is `trusted` ONLY when paid > 0 and no coding-class adjustment hit it.
 */
export function summarizeOutcome(era: ParsedEra): OutcomeSummary {
  const signals: OutcomeSummary["signals"] = [];
  const notes: string[] = [];
  const lines: EraLine[] = era.lines.length
    ? era.lines
    : [
        {
          line: 0,
          code: "",
          modifiers: [],
          billed: era.billed,
          paid: era.paid,
          units: null,
          adjustments: era.claim_adjustments,
          rarcs: era.rarcs,
        },
      ];

  let paidLines = 0,
    negLines = 0,
    adminLines = 0;
  for (const l of lines) {
    const all = [...l.adjustments, ...(era.lines.length ? era.claim_adjustments : [])];
    const neg = all.filter((a) => a.signal === "negative_example" && a.group !== "PR");
    const admin = all.filter((a) => a.signal === "admin_gap");
    const paid = (l.paid ?? 0) > 0;
    const code = l.code || null;
    const lineNo = l.line || null;
    if (neg.length) {
      negLines++;
      for (const a of neg)
        signals.push({
          signal: "negative_example",
          line: lineNo,
          code,
          carc: `${a.group}-${a.carc}`,
          category: a.category,
          detail: a.description,
        });
    }
    if (admin.length) {
      adminLines++;
      for (const a of admin)
        signals.push({
          signal: "admin_gap",
          line: lineNo,
          code,
          carc: `${a.group}-${a.carc}`,
          category: a.category,
          detail: `${a.description} - documentation/administrative issue, NOT a code-definition error`,
        });
    }
    if (paid && !neg.length) {
      paidLines++;
      signals.push({
        signal: "trusted",
        line: lineNo,
        code,
        carc: null,
        category: null,
        detail: "Paid without a coding-class adjustment",
      });
    }
    for (const a of all.filter((x) => x.signal === "informational"))
      if (a.category === "contractual_adjustment" && a.carc === "45")
        notes.push(`CO-45 on ${code ?? "claim"} is a fee-schedule adjustment, not a denial.`);
  }

  let outcome: OutcomeSummary["outcome"];
  if (negLines > 0 && paidLines === 0) outcome = "denied_coding";
  else if (adminLines > 0 && paidLines === 0 && negLines === 0) outcome = "denied_admin";
  else if (paidLines > 0 && (negLines > 0 || adminLines > 0)) outcome = "partially_paid";
  else if (paidLines > 0) outcome = "paid";
  else outcome = lines.some((l) => l.adjustments.length) ? "informational" : "denied_other";
  return { outcome, signals, notes: [...new Set(notes)] };
}

export const isDenialCarc = (group: string, carc: string) => {
  const c = classifyCarc(group, carc);
  return c.signal !== "informational";
};
