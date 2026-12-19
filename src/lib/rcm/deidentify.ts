// HIPAA Safe Harbor de-identification + tokenization (pure TypeScript, no
// dependencies: runs in the browser and on the server).
//
//  * Removes / tokenizes the 18 Safe Harbor identifier classes plus indirect
//    narrative identifiers (employer, clinic, neighbourhood, referring clinic).
//  * Consistent per-patient DATE SHIFTING (default) so intervals - global
//    periods, follow-up windows, timely filing - stay mathematically valid.
//    `dateMode: "token"` gives static DATE_01 tokens instead.
//  * Ages over 89 are collapsed to "90+".
//  * Returns a vault (token -> original). The vault MUST be stored separately
//    (encrypted) and never sent to an LLM.
//
// NOTE (honest limits): this is regex + cue-phrase scrubbing. Free-text
// identifiers with no cue ("he is the mayor") cannot be caught without an NER
// model; `extraScrubbers` lets you plug one in (e.g. Transformers.js / ONNX).
// Date shifting is an Expert-Determination style control, not strict Safe
// Harbor (which removes all date elements except year) - use
// `dateMode: "token"` if you need strict Safe Harbor.

export type VaultEntry = {
  token: string;
  type: string;
  original: string;
  /** For shifted dates: the shifted ISO date that replaced the original. */
  shifted?: string;
  /** For dates: the original date as ISO (YYYY-MM-DD) - used when restoring structured JSON. */
  originalIso?: string;
};

export type DeidOptions = {
  dateMode?: "shift" | "token";
  /** Per-patient day offset. Reuse the stored one for every document of a patient. */
  offsetDays?: number;
  /** Existing vault entries so tokens stay consistent across documents. */
  existingVault?: VaultEntry[];
  /** Optional extra scrubbers (NER model etc.). Return character ranges to tokenize. */
  extraScrubbers?: Array<(text: string) => Array<{ start: number; end: number; type: string }>>;
  /** Prepend a one-line notice describing the de-identification convention. */
  addHeader?: boolean;
};

export type DeidResult = {
  text: string;
  vault: VaultEntry[]; // full vault (existing + new)
  newEntries: VaultEntry[];
  offsetDays: number;
  stats: Record<string, number>;
  warnings: string[];
};

export const DEID_HEADER =
  "[DEIDENTIFIED: identifiers are replaced by tokens; every date is consistently shifted by a hidden per-patient offset - intervals are real, absolute dates are not]";

// ---------------------------------------------------------------- helpers
const ci = (w: string) =>
  w
    .split("")
    .map((c) => (/[a-z]/i.test(c) ? `[${c.toLowerCase()}${c.toUpperCase()}]` : c))
    .join("");
const alt = (words: string[]) => words.map(ci).join("|");

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const monthIndex = (s: string): number => {
  const k = s.toLowerCase().slice(0, 3);
  return MONTHS.findIndex((m) => m.startsWith(k)) + 1;
};
const MONTH_RE =
  "(?:[Jj]an(?:uary)?|[Ff]eb(?:ruary)?|[Mm]ar(?:ch)?|[Aa]pr(?:il)?|[Mm]ay|[Jj]un(?:e)?|[Jj]ul(?:y)?|[Aa]ug(?:ust)?|[Ss]ep(?:t(?:ember)?)?|[Oo]ct(?:ober)?|[Nn]ov(?:ember)?|[Dd]ec(?:ember)?)";

const NAME_PART = "[A-Z][a-z'’\\-]+(?:[A-Z][a-z]+)*";
const NAME = `${NAME_PART}(?:[ \\t]+[A-Z]\\b\\.?)?(?:[ \\t]+${NAME_PART}){0,2}`;
const LASTFIRST = `${NAME_PART},[ \\t]*${NAME_PART}(?:[ \\t]+[A-Z]\\b\\.?)?`;

const NAME_STOP = new Set(
  [
    "male",
    "female",
    "unknown",
    "none",
    "n/a",
    "na",
    "not",
    "yes",
    "no",
    "the",
    "and",
    "with",
    "presents",
    "denies",
    "reports",
    "states",
    "complains",
    "is",
    "was",
    "has",
    "had",
    "seen",
    "evaluated",
    "tolerated",
    "ambulatory",
    "history",
    "visit",
    "encounter",
    "information",
    "name",
    "date",
    "number",
    "type",
    "status",
    "signature",
    "signed",
    "address",
    "age",
    "sex",
    "gender",
    "dob",
    "mrn",
    "plan",
    "note",
    "notes",
    "report",
    "chart",
    "record",
    "diagnosis",
    "assessment",
    "procedure",
    "medication",
    "allergies",
    "vitals",
    "exam",
    "left",
    "right",
    "bilateral",
    "normal",
    "abnormal",
    "stable",
    "improved",
    "worsened",
  ].map((s) => s.toLowerCase()),
);

const UPPER_STOP = new Set([
  "DOB",
  "DOS",
  "MRN",
  "SEX",
  "AGE",
  "DATE",
  "PHONE",
  "ADDRESS",
  "ID",
  "NO",
  "SSN",
  "MALE",
  "FEMALE",
  "NAME",
  "PATIENT",
  "UNKNOWN",
  "N/A",
  "NONE",
  "ACCOUNT",
  "MEMBER",
  "POLICY",
  "GROUP",
  "CPT",
  "ICD",
]);

const UPPER_WORD = `(?!(?:${[...UPPER_STOP].join("|")})\\b)[A-Z]{2,}`;

const isStopName = (s: string) => {
  const w = s.trim().toLowerCase().split(/\s+/);
  return w.length === 0 || NAME_STOP.has(w[0] ?? "") || s.trim().length < 3;
};

// ------------------------------------------------------------ date logic
type Ymd = { y: number; m: number; d: number };
const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const iso = ({ y, m, d }: Ymd) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;

function validYmd(v: Ymd): boolean {
  if (v.m < 1 || v.m > 12 || v.d < 1 || v.d > 31 || v.y < 1850 || v.y > 2200) return false;
  const dt = new Date(Date.UTC(v.y, v.m - 1, v.d));
  return dt.getUTCFullYear() === v.y && dt.getUTCMonth() === v.m - 1 && dt.getUTCDate() === v.d;
}

export function shiftIsoDate(isoDate: string, offsetDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  return iso({ y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() });
}

function expandYear(yy: number): number {
  if (yy >= 100) return yy;
  return yy <= 39 ? 2000 + yy : 1900 + yy; // 2-digit years: 00-39 => 20xx
}

/** Parses the numeric/ISO/month-name date formats found in clinical notes. */
export function parseDateString(raw: string): Ymd | null {
  const s = raw.trim();
  let m = s.match(/^((?:19|20)\d{2})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const v = { y: +m[1]!, m: +m[2]!, d: +m[3]! };
    return validYmd(v) ? v : null;
  }
  m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})$/);
  if (m) {
    const a = +m[1]!,
      b = +m[2]!,
      y = expandYear(+m[3]!);
    // US MM/DD first; fall back to DD/MM only when MM/DD is impossible
    const us = { y, m: a, d: b };
    if (validYmd(us)) return us;
    const eu = { y, m: b, d: a };
    return validYmd(eu) ? eu : null;
  }
  m = s.match(
    new RegExp(`^(${MONTH_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+((?:19|20)\\d{2})$`),
  );
  if (m) {
    const v = { y: +m[3]!, m: monthIndex(m[1]!), d: +m[2]! };
    return validYmd(v) ? v : null;
  }
  m = s.match(
    new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_RE})\\.?,?\\s+((?:19|20)\\d{2})$`),
  );
  if (m) {
    const v = { y: +m[3]!, m: monthIndex(m[2]!), d: +m[1]! };
    return validYmd(v) ? v : null;
  }
  return null;
}

/** Random non-zero per-patient offset in [-365, 365] (uses WebCrypto when present). */
export function randomOffsetDays(): number {
  let n: number;
  try {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    n = a[0]!;
  } catch {
    n = Math.floor(Math.random() * 0xffffffff);
  }
  const off = (n % 730) - 365; // -365..364
  return off === 0 ? 17 : off;
}

// -------------------------------------------------------------- patterns
type Match = {
  start: number;
  end: number;
  type: string;
  value: string;
  /** Replacement for the covered range; defaults to a token. */
  replacement?: string;
  shiftedIso?: string;
  /** If true only `[valueStart, valueEnd)` of the match is replaced. */
};

type Pattern = {
  type: string;
  re: RegExp;
  /** Capture-group index holding the sensitive value (0 = whole match). */
  group?: number;
  validate?: (m: RegExpExecArray) => boolean;
  typeOf?: (m: RegExpExecArray, text: string) => string;
};

const LABEL_IDS = alt([
  "MRN",
  "Medical Record Number",
  "Medical Record No",
  "Medical Record #",
  "Patient ID",
  "Acct",
  "Account Number",
  "Account No",
  "Account #",
  "Account",
  "Member ID",
  "Member #",
  "Subscriber ID",
  "Policy Number",
  "Policy No",
  "Policy #",
  "Policy",
  "Group Number",
  "Group No",
  "Group #",
  "Health Plan ID",
  "Beneficiary ID",
  "MBI",
  "Claim Number",
  "Claim No",
  "Claim #",
  "License Number",
  "License No",
  "License #",
  "License",
  "DEA",
  "NPI",
  "Certificate Number",
  "Certificate #",
  "Serial Number",
  "Serial No",
  "Serial #",
  "Device ID",
  "UDI",
  "VIN",
  "Plate",
  "Document No",
  "Document Number",
  "Document #",
  "Doc #",
  "Fin",
  "Encounter ID",
  "Visit ID",
  "Case Number",
  "Case #",
  "Chart Number",
  "Chart #",
]);

const ID_VALUE = "[A-Za-z0-9][A-Za-z0-9\\-/]{3,24}";
const STREET_SUFFIX = alt([
  "Street",
  "St",
  "Avenue",
  "Ave",
  "Road",
  "Rd",
  "Boulevard",
  "Blvd",
  "Drive",
  "Dr",
  "Lane",
  "Ln",
  "Court",
  "Ct",
  "Way",
  "Place",
  "Pl",
  "Terrace",
  "Highway",
  "Hwy",
  "Parkway",
  "Pkwy",
  "Circle",
  "Cir",
]);

const PROVIDER_TITLE = alt(["Dr", "Prof", "Doctor"]);
const PERSON_TITLE = alt(["Mr", "Mrs", "Ms", "Miss", "Mx"]);
const PATIENT_CUE = alt([
  "Patient Name",
  "Pt Name",
  "Patient",
  "Pt",
  "Name",
  "Insured",
  "Subscriber",
  "Guarantor",
]);
const PROVIDER_CUE = alt([
  "Provider",
  "Physician",
  "Attending",
  "Surgeon",
  "Referring Provider",
  "Referring Physician",
  "Referred by",
  "Rendering Provider",
  "Ordering Provider",
  "PCP",
  "Primary Care Provider",
  "Signed by",
  "Electronically signed by",
  "Reviewed by",
  "Dictated by",
  "Authored by",
  "Assistant",
]);
const RELATIVE_CUE = alt([
  "Spouse",
  "Wife",
  "Husband",
  "Mother",
  "Father",
  "Sister",
  "Brother",
  "Son",
  "Daughter",
  "Emergency Contact",
  "Next of Kin",
  "Guardian",
]);
const ORG_SUFFIX = alt([
  "Hospital",
  "Clinic",
  "Medical Center",
  "Medical Group",
  "Health Center",
  "Healthcare",
  "Health System",
  "Surgery Center",
  "Urgent Care",
  "Laboratory",
  "Laboratories",
  "Imaging Center",
  "Pharmacy",
  "Institute",
  "Associates",
  "Physicians",
  "Mills",
  "University",
  "College",
  "School",
  "Church",
  "Industries",
  "Corporation",
  "Corp",
  "Inc",
  "LLC",
  "Ltd",
  "Factory",
  "Restaurant",
  "Bank",
]);
const PLACE_SUFFIX = alt([
  "Town",
  "City",
  "Colony",
  "Village",
  "Heights",
  "Park",
  "Hills",
  "County",
  "District",
  "Tehsil",
  "Province",
  "Valley",
  "Township",
]);

const PATTERNS: Pattern[] = [
  { type: "URL", re: /\b(?:https?:\/\/|www\.)[^\s<>"')]+/gi },
  { type: "EMAIL", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  {
    type: "IP",
    re: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g,
  },
  { type: "SSN", re: /\b\d{3}-\d{2}-\d{4}\b/g },
  {
    type: "SSN",
    re: new RegExp(
      `\\b(?:${ci("SSN")}|${ci("Social Security(?: Number| No\\.?| #)?")})\\s*[:#]?\\s*(\\d{9})\\b`,
      "g",
    ),
    group: 1,
  },
  {
    // Medicare Beneficiary Identifier
    type: "HEALTHPLAN",
    re: /\b[1-9][AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9]\d[AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9]\d[AC-HJKMNP-RT-Y]{2}\d{2}\b/g,
  },
  {
    type: "ID",
    re: new RegExp(`\\b(${LABEL_IDS})\\b[ \\t]*(?:[:#\\-]|is)?[ \\t]*(${ID_VALUE})`, "g"),
    group: 2,
    validate: (m) => /\d/.test(m[2] ?? ""),
    typeOf: (m) => {
      const l = (m[1] ?? "").toLowerCase();
      if (/mrn|medical record|patient id|chart|fin\b|encounter|visit|case/.test(l)) return "MRN";
      if (/acct|account/.test(l)) return "ACCOUNT";
      if (/member|subscriber|policy|group|health plan|beneficiary|mbi|claim/.test(l))
        return "HEALTHPLAN";
      if (/license|dea|npi|certificate/.test(l)) return "LICENSE";
      if (/serial|device|udi/.test(l)) return "DEVICE";
      if (/vin|plate/.test(l)) return "VEHICLE";
      return "ID";
    },
  },
  {
    type: "PHONE",
    re: /(?<![\d.])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?![\d])/g,
    typeOf: (m, text) => {
      const before = text.slice(Math.max(0, m.index - 14), m.index);
      return /[Ff][Aa][Xx]/.test(before) ? "FAX" : "PHONE";
    },
  },
  {
    type: "PHONE",
    re: /(?<![\d.])\+\d{1,3}[\s.-]?\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}(?![\d])/g, // international
  },
  // ---- dates (handled specially: shift or token) ----
  { type: "DATE", re: /\b(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}\b/g },
  { type: "DATE", re: /(?<![\d/.-])\d{1,2}[/\-.]\d{1,2}[/\-.](?:\d{4}|\d{2})(?![\d/])/g },
  {
    type: "DATE",
    re: new RegExp(`\\b${MONTH_RE}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+(?:19|20)\\d{2}\\b`, "g"),
  },
  {
    type: "DATE",
    re: new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_RE}\\.?,?\\s+(?:19|20)\\d{2}\\b`, "g"),
  },
  {
    type: "MONTHYEAR",
    re: new RegExp(`\\b${MONTH_RE}\\.?,?\\s+((?:19|20)\\d{2})\\b`, "g"),
  },
  // ---- addresses ----
  {
    type: "ADDRESS",
    re: new RegExp(
      `\\b\\d{1,6}\\s+(?:[A-Z][A-Za-z.]*\\s+){1,4}(?:${STREET_SUFFIX})\\b\\.?(?:[ \\t]*,?[ \\t]*(?:#|${alt(["Apt", "Suite", "Ste", "Unit"])})\\.?[ \\t]*\\w+)?`,
      "g",
    ),
  },
  { type: "ADDRESS", re: /\bP\.?\s?O\.?\s+Box\s+\d+\b/gi },
  { type: "ZIP", re: /\b[A-Z]{2}\s+(\d{5}(?:-\d{4})?)\b/g, group: 1 },
  {
    type: "ZIP",
    re: new RegExp(
      `\\b(?:${ci("ZIP")}(?: ${ci("code")})?)\\s*[:#]?\\s*(\\d{5}(?:-\\d{4})?)\\b`,
      "g",
    ),
    group: 1,
  },
  // ---- person names ----
  {
    type: "PROVIDER",
    re: new RegExp(`\\b(?:${PROVIDER_TITLE})\\.?[ \\t]+(${NAME})`, "g"),
    group: 1,
    validate: (m) => !isStopName(m[1] ?? ""),
  },
  {
    type: "PERSON",
    re: new RegExp(`\\b(?:${PERSON_TITLE})\\.?[ \\t]+(${NAME})`, "g"),
    group: 1,
    validate: (m) => !isStopName(m[1] ?? ""),
  },
  {
    type: "PATIENT",
    re: new RegExp(`\\b(?:${PATIENT_CUE})\\b[ \\t]*[:\\-][ \\t]*(${LASTFIRST}|${NAME})`, "g"),
    group: 1,
    validate: (m) => !isStopName(m[1] ?? ""),
  },
  {
    type: "PATIENT",
    re: new RegExp(
      `\\b${ci("patient")}\\s+(${NAME_PART}[ \\t]+${NAME_PART})[ \\t]+(?:is|was|presents|has|had|reports|denies|states|returns|comes)\\b`,
      "g",
    ),
    group: 1,
    validate: (m) => !isStopName(m[1] ?? ""),
  },
  {
    // ALL-CAPS form fields: "PATIENT NAME: JOHN DOE"
    type: "PATIENT",
    re: new RegExp(
      `\\b(?:PATIENT NAME|PT NAME|NAME|PATIENT|INSURED|SUBSCRIBER|GUARANTOR)\\b[ \\t]*[:\\-][ \\t]*(${UPPER_WORD}(?:,?[ \\t]+${UPPER_WORD}){1,2})`,
      "g",
    ),
    group: 1,
  },
  {
    type: "PROVIDER",
    re: new RegExp(`\\b(?:${PROVIDER_CUE})\\b[ \\t]*[:\\-][ \\t]*(${LASTFIRST}|${NAME})`, "g"),
    group: 1,
    validate: (m) => !isStopName(m[1] ?? ""),
  },
  {
    type: "RELATIVE",
    re: new RegExp(
      `\\b(?:${RELATIVE_CUE})\\b[ \\t]*[:\\-,]?[ \\t]*(?:is|named|name)?[ \\t]*(${NAME})`,
      "g",
    ),
    group: 1,
    validate: (m) =>
      !isStopName(m[1] ?? "") &&
      /[:\-,]|named|name|is/i.test(m[0].slice(0, m[0].length - (m[1] ?? "").length)),
  },
  // ---- indirect narrative identifiers ----
  {
    type: "EMPLOYER",
    re: new RegExp(
      `\\b(?:${alt(["works at", "works for", "employed by", "employed at", "employer", "worked at", "works as .{0,30} at"])})\\b[ \\t]*[:\\-]?[ \\t]*((?:[A-Z][\\w&'’\\-]*)(?:[ \\t]+(?:[A-Z][\\w&'’\\-]*|of|and|&)){0,5})`,
      "g",
    ),
    group: 1,
    validate: (m) => !isStopName(m[1] ?? ""),
  },
  {
    type: "FACILITY",
    re: new RegExp(`\\b((?:[A-Z][A-Za-z&'’\\-]+[ \\t]+){1,5}(?:${ORG_SUFFIX}))\\b`, "g"),
    group: 1,
    validate: (m) =>
      !/^(?:The|This|That|Our|Local|Urgent|Medical|Surgery|Health|Imaging)\s/.test(m[1] ?? "") ||
      /\s[A-Z][a-z]+\s/.test(m[1] ?? ""),
  },
  {
    type: "LOCATION",
    re: new RegExp(
      `\\b(?:${alt(["lives in", "lives near", "resides in", "resident of", "moved from", "moved to", "born in", "native of", "visiting from", "hometown"])})\\b[ \\t]*[:\\-]?[ \\t]*([A-Z][a-z]+(?:[ \\t]+[A-Z][a-z]+){0,2})(?:,[ \\t]*[A-Z][a-z]+)?`,
      "g",
    ),
    group: 1,
  },
  {
    type: "LOCATION",
    re: new RegExp(`\\b((?:[A-Z][a-z]+[ \\t]+){1,2}(?:${PLACE_SUFFIX}))\\b`, "g"),
    group: 1,
  },
  // ---- ages over 89 ----
  {
    type: "AGE90",
    re: /\b(9\d|1[01]\d)(?=\s*(?:-?\s*(?:years?|yrs?|y)\.?[\s-]*old|y\/?o\b|yo\b))/gi,
    group: 1,
  },
  { type: "AGE90", re: /\b[Aa]ge[d]?\s*[:-]?\s*(9\d|1[01]\d)\b/g, group: 1 },
];

const TOKEN_PREFIX: Record<string, string> = {
  PATIENT: "PATIENT",
  PROVIDER: "PROVIDER",
  RELATIVE: "RELATIVE",
  FACILITY: "FACILITY",
  EMPLOYER: "EMPLOYER",
  LOCATION: "LOCATION",
  ADDRESS: "ADDRESS",
  ZIP: "ZIP",
  PHONE: "PHONE",
  FAX: "FAX",
  EMAIL: "EMAIL",
  URL: "URL",
  IP: "IP",
  SSN: "SSN",
  MRN: "MRN_TOKEN",
  ACCOUNT: "ACCOUNT",
  HEALTHPLAN: "HEALTHPLAN_ID",
  LICENSE: "LICENSE",
  DEVICE: "DEVICE",
  VEHICLE: "VEHICLE",
  ID: "ID",
  DATE: "DATE",
  PERSON: "PERSON",
  DATE_DOB: "DOB",
  DATE_DOS: "DOS",
  DATE_ADMIT: "ADMIT_DATE",
  DATE_DISCHARGE: "DISCHARGE_DATE",
  DATE_DEATH: "DEATH_DATE",
  DATE_DATE: "DATE",
};

const BIOMETRIC_WARN =
  /\b(fingerprints?|voiceprints?|retinal scan|iris scan|full[- ]face (?:photo|image)|facial recognition|photograph(?:ic)? of (?:the )?face)\b/i;

function dateLabelKind(text: string, index: number): string {
  const before =
    text
      .slice(Math.max(0, index - 28), index)
      .toLowerCase()
      .split(/[,;\n]/)
      .pop() ?? "";
  if (/dob|birth|born/.test(before)) return "DOB";
  if (/admi/.test(before)) return "ADMIT";
  if (/discharg/.test(before)) return "DISCHARGE";
  if (/dos|service|visit|procedure|surgery|encounter|seen/.test(before)) return "DOS";
  if (/death|died|expired/.test(before)) return "DEATH";
  return "DATE";
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.,;:]+$/, "")
    .trim();

// ------------------------------------------------------------ main entry
export function deidentify(input: string, options: DeidOptions = {}): DeidResult {
  const dateMode = options.dateMode ?? "shift";
  const offsetDays = options.offsetDays ?? randomOffsetDays();
  const text = input;
  const taken = new Uint8Array(text.length);
  const selected: Match[] = [];
  const warnings: string[] = [];

  const free = (s: number, e: number) => {
    for (let i = s; i < e; i++) if (taken[i]) return false;
    return true;
  };
  const claim = (m: Match) => {
    for (let i = m.start; i < m.end; i++) taken[i] = 1;
    selected.push(m);
  };

  for (const p of PATTERNS) {
    const re = new RegExp(p.re.source, p.re.flags.includes("g") ? p.re.flags : p.re.flags + "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      if (p.validate && !p.validate(m)) continue;
      let value = m[p.group ?? 0] ?? "";
      if (!value) continue;
      let start = m.index;
      if (p.group) {
        const rel = m[0].lastIndexOf(value);
        start = m.index + (rel >= 0 ? rel : 0);
      }
      value = value.replace(/['’]s$/, "");
      const end = start + value.length;
      if (!free(start, end)) continue;
      const type = p.typeOf ? p.typeOf(m, text) : p.type;
      claim({ start, end, type, value });
    }
  }

  // Extra (NER) scrubbers
  for (const fn of options.extraScrubbers ?? []) {
    try {
      for (const r of fn(text)) {
        if (r.end > r.start && free(r.start, r.end))
          claim({
            start: r.start,
            end: r.end,
            type: r.type || "PERSON",
            value: text.slice(r.start, r.end),
          });
      }
    } catch {
      warnings.push("An extra scrubber failed and was skipped.");
    }
  }

  // Name consistency: every other occurrence of a detected person name / last name.
  const personTypes = new Set(["PATIENT", "PROVIDER", "RELATIVE", "PERSON"]);
  const nameVariants = new Map<string, string>(); // lowercase variant -> type
  for (const m of selected) {
    if (!personTypes.has(m.type)) continue;
    const val = m.value.includes(",")
      ? m.value.split(",").reverse().join(" ").trim() // "Doe, John" -> "John Doe"
      : m.value;
    const parts = val.split(/\s+/).filter((w) => w.replace(/\./g, "").length >= 3);
    if (parts.length === 0) continue;
    nameVariants.set(norm(val), m.type);
    for (const w of parts) if (!NAME_STOP.has(w.toLowerCase())) nameVariants.set(norm(w), m.type);
  }
  for (const v of options.existingVault ?? []) {
    if (!personTypes.has(v.type)) continue;
    for (const w of v.original.replace(",", " ").split(/\s+/)) {
      if (w.replace(/\./g, "").length >= 3 && !NAME_STOP.has(w.toLowerCase()))
        nameVariants.set(norm(w), v.type);
    }
  }
  for (const [variant, type] of nameVariants) {
    const re = new RegExp(
      `\\b${variant.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}\\b`,
      "gi",
    );
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const s = m.index,
        e = s + m[0].length;
      if (free(s, e)) claim({ start: s, end: e, type, value: m[0] });
    }
  }

  // Known vault values from earlier documents of the same patient.
  const existing = options.existingVault ?? [];
  for (const v of existing) {
    if (!v.original || v.original.length < 3 || v.type === "DATE" || v.type.startsWith("DATE_"))
      continue;
    const re = new RegExp(
      `(?<![A-Za-z0-9])${v.original.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}(?![A-Za-z0-9])`,
      "gi",
    );
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const s = m.index,
        e = s + m[0].length;
      if (free(s, e)) claim({ start: s, end: e, type: v.type, value: m[0] });
    }
  }

  if (BIOMETRIC_WARN.test(text))
    warnings.push(
      "Text mentions biometric identifiers / face photographs - remove the source image before sharing.",
    );

  // ---- assign tokens in order of appearance ----
  selected.sort((a, b) => a.start - b.start);
  const vault: VaultEntry[] = [...existing];
  const newEntries: VaultEntry[] = [];
  const byKey = new Map<string, VaultEntry>();
  const counters = new Map<string, number>();
  for (const v of existing) {
    byKey.set(`${v.type}|${norm(v.original)}`, v);
    const m = v.token.match(/^(.*)_(\d+)$/);
    if (m) counters.set(m[1]!, Math.max(counters.get(m[1]!) ?? 0, +m[2]!));
  }

  const stats: Record<string, number> = {};
  const bump = (t: string) => (stats[t] = (stats[t] ?? 0) + 1);

  const tokenFor = (
    type: string,
    original: string,
    shifted?: string,
    originalIso?: string,
  ): VaultEntry => {
    const key = `${type}|${norm(original)}`;
    const hit = byKey.get(key);
    if (hit) return hit;
    const prefix = TOKEN_PREFIX[type] ?? type;
    const n = (counters.get(prefix) ?? 0) + 1;
    counters.set(prefix, n);
    const entry: VaultEntry = {
      token: `${prefix}_${pad(n)}`,
      type,
      original,
      ...(shifted ? { shifted } : {}),
      ...(originalIso ? { originalIso } : {}),
    };
    byKey.set(key, entry);
    vault.push(entry);
    newEntries.push(entry);
    return entry;
  };

  const isPerson = (t: string) => personTypes.has(t);
  const isSingleWord = (v: string) => v.trim().split(/\s+/).length === 1;
  const PRIORITY = ["PATIENT", "PROVIDER", "RELATIVE", "PERSON"];
  // pass 1: everything that is not a bare surname, so surnames can attach to full names
  for (const m of selected) {
    if (isPerson(m.type) && isSingleWord(m.value)) continue;
    if (m.type === "DATE" || m.type === "MONTHYEAR" || m.type === "AGE90") continue;
    tokenFor(m.type, m.value);
  }
  const resolvePerson = (type: string, value: string): VaultEntry => {
    const w = norm(value);
    const cands = vault.filter(
      (v) =>
        isPerson(v.type) &&
        v.original
          .toLowerCase()
          .split(/[\s,]+/)
          .includes(w),
    );
    cands.sort((a, b) => PRIORITY.indexOf(a.type) - PRIORITY.indexOf(b.type));
    return cands[0] ?? tokenFor(type, value);
  };

  const parts: string[] = [];
  let cursor = 0;
  for (const m of selected) {
    parts.push(text.slice(cursor, m.start));
    let repl: string;

    if (m.type === "DATE") {
      const ymd = parseDateString(m.value);
      if (!ymd) {
        // unparseable date-like string: leave it (could be a lab ratio or version)
        parts.push(text.slice(m.start, m.end));
        cursor = m.end;
        continue;
      }
      const kind = dateLabelKind(text, m.start);
      bump("DATE");
      if (dateMode === "shift") {
        const shifted = shiftIsoDate(iso(ymd), offsetDays);
        const e = tokenFor(`DATE_${kind}`, m.value, shifted, iso(ymd));
        if (!e.shifted) e.shifted = shifted;
        repl = e.shifted;
      } else {
        repl = tokenFor(`DATE_${kind}`, m.value).token;
      }
    } else if (m.type === "MONTHYEAR") {
      bump("DATE");
      repl = m.value.match(/(?:19|20)\d{2}/)?.[0] ?? "YEAR"; // only the year survives
    } else if (m.type === "AGE90") {
      bump("AGE90");
      repl = "90+";
    } else if (isPerson(m.type) && isSingleWord(m.value)) {
      bump(m.type);
      repl = resolvePerson(m.type, m.value).token;
    } else {
      bump(m.type);
      repl = tokenFor(m.type, m.value).token;
    }
    parts.push(repl);
    cursor = m.end;
  }
  parts.push(text.slice(cursor));

  let out = parts.join("");
  if (options.addHeader) out = `${DEID_HEADER}\n${out}`;
  return { text: out, vault, newEntries, offsetDays, stats, warnings };
}

// -------------------------------------------------------------- reverse
/** Replace tokens (and shifted ISO dates) in `text` with the original values. */
export function reidentify(
  text: string,
  vault: VaultEntry[],
  dateStyle: "original" | "iso" = "original",
): string {
  let out = text;
  const tokens = vault
    .filter((v) => v.token && v.type !== "DATE" && !v.type.startsWith("DATE_"))
    .sort((a, b) => b.token.length - a.token.length);
  for (const v of tokens) out = out.split(v.token).join(v.original);
  for (const v of vault) {
    if (!v.type.startsWith("DATE_")) continue;
    const back = dateStyle === "iso" && v.originalIso ? v.originalIso : v.original;
    if (v.shifted) out = out.split(v.shifted).join(back);
    else if (v.token) out = out.split(v.token).join(back);
  }
  return out;
}

/** Deep re-identification of a JSON value. Strings that are exactly a shifted date come back as ISO. */
export function reidentifyDeep<T>(value: T, vault: VaultEntry[]): T {
  if (typeof value === "string") {
    const exact = vault.find((v) => v.type.startsWith("DATE_") && v.shifted === value);
    if (exact?.originalIso) return exact.originalIso as unknown as T;
    return reidentify(value, vault) as unknown as T;
  }
  if (Array.isArray(value)) return value.map((v) => reidentifyDeep(v, vault)) as unknown as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        reidentifyDeep(v, vault),
      ]),
    ) as unknown as T;
  }
  return value;
}

/** True date of service from a shifted ISO date (server-side rule engine only). */
export function unshiftIsoDate(
  shiftedIso: string | null | undefined,
  offsetDays: number,
): string | null {
  if (!shiftedIso || !/^\d{4}-\d{2}-\d{2}$/.test(shiftedIso)) return null;
  return shiftIsoDate(shiftedIso, -offsetDays);
}

const PLACEHOLDER =
  /^(none|unknown|unk|pending|n\/a|na|nil|null|not|declined|refused|self|blank|medicare|medicaid|commercial|private|cash|uninsured|on|available|provided|given|required|verified|active|inactive|redacted)$/i;
/** A labelled ID is a leak only if its value is neither one of our own tokens (HEALTHPLAN_ID_01) nor a placeholder word. */
function hasLabelledIdLeak(text: string): boolean {
  const re = new RegExp(
    `\\b(?:${alt(["MRN", "SSN", "Member ID", "Subscriber ID", "Policy Number"])})\\b\\s*[:#]\\s*([A-Za-z0-9_-]{4,})`,
    "g",
  );
  for (const m of text.matchAll(re)) {
    const v = m[1] ?? "";
    if (/^[A-Z][A-Z_]*_(?:TOKEN_)?\d{1,3}$/.test(v)) continue; // our own replacement token
    if (PLACEHOLDER.test(v) || !/[A-Za-z0-9]/.test(v)) continue;
    return true;
  }
  return false;
}

/** Quick leak test: returns identifier classes still visible in `text` (used as a pre-LLM gate). */
export function findResidualIdentifiers(text: string): string[] {
  const probes: Array<[string, RegExp]> = [
    ["EMAIL", /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
    ["SSN", /\b\d{3}-\d{2}-\d{4}\b/],
    ["PHONE", /(?<![\d.])\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)/],
    ["URL", /\b(?:https?:\/\/|www\.)[^\s]+/i],
    ["IP", /\b(?:\d{1,3}\.){3}\d{1,3}\b/],
    ["US_DATE", /(?<![\d/.-])\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2})(?![\d/])/],
    [
      "TEXT_DATE",
      new RegExp(`\\b${MONTH_RE}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+(?:19|20)\\d{2}\\b`),
    ],
  ];
  const leaks = probes.filter(([, re]) => re.test(text)).map(([n]) => n);
  if (hasLabelledIdLeak(text)) leaks.push("LABELLED_ID");
  return leaks;
}
