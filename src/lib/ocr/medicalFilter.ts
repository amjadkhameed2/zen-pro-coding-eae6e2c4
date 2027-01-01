// Client-side "token saver": strips headers, footers, legal boilerplate and
// non-clinical sections before the text is sent to the AI. Pure functions, no
// dependencies — safe to run in the browser and easy to unit test.
//
// Safety net: if the filter can't find recognisable clinical sections (or would
// remove most of the record) it falls back to the boilerplate-cleaned full text
// so coding accuracy never silently suffers.

export type FilterResult = {
  text: string;
  originalChars: number;
  filteredChars: number;
  sections: string[];
  fellBack: boolean;
};

/** Page separator used when joining per-page text. */
export const PAGE_BREAK = "\f";

// ---- 1. Sections to KEEP --------------------------------------------------
const KEEP: Array<{ name: string; re: RegExp }> = [
  {
    name: "Chief Complaint",
    re: /^(chief\s+complaint|c\/c|cc|reason\s+for\s+(visit|consult(ation)?|admission|encounter)|presenting\s+(complaint|problem))\b/i,
  },
  {
    name: "HPI / Clinical Documentation",
    re: /^(history\s+of\s+(the\s+)?present\s+illness|hpi|interval\s+history|subjective|history\s+of\s+present\s+illness|clinical\s+(documentation|note|summary|course|history)|hospital\s+course|progress\s+note|consult(ation)?\s+note|emergency\s+(department\s+)?note|ed\s+course)\b/i,
  },
  {
    name: "Medical Decision Making",
    re: /^(medical\s+decision\s+making|mdm|complexity|risk\s+stratification|data\s+reviewed)\b/i,
  },
  {
    name: "Assessment/Diagnosis",
    re: /^(assessment(\s*(and|&|\/)\s*plan)?|a\s*[&/]\s*p|impression|diagnos[ie]s|final\s+diagnos[ie]s|discharge\s+diagnos[ie]s|clinical\s+impression|problem\s+list|dx)\b/i,
  },
  {
    name: "Procedures",
    re: /^(procedures?(\s+performed)?|operative\s+(report|note)|operation(\s+performed)?|surgical\s+(notes?|procedure)|procedure\s+notes?|pre-?operative\s+diagnosis|post-?operative\s+diagnosis|indications?(\s+for\s+(procedure|surgery))?|description\s+of\s+(the\s+)?procedure|findings|anesthesia|specimens?|complications|estimated\s+blood\s+loss|ebl)\b/i,
  },
  {
    name: "Medications/Orders",
    re: /^(medications?(\s+(administered|given|list))?|current\s+medications|meds|orders?|infusions?|injections?|mar|drugs?\s+administered|chemotherapy|treatment\s+(given|administered)|home\s+medications)\b/i,
  },
  {
    name: "Labs/Radiology",
    re: /^(labs?|laboratory(\s+(results|data))?|radiology|imaging|diagnostic\s+(studies|tests|results)|results|studies|x-?ray|ct|mri|ultrasound|pathology|ecg|ekg|echo(cardiogram)?)\b/i,
  },
  {
    name: "In-office services",
    re: /^(tests?\s+(performed|done|obtained|completed)|(in[- ]?office|office|point[- ]of[- ]care|poc|bedside)\s+(tests?|testing|procedures?|services?|diagnostics?|labs?)|services?\s+(performed|rendered|provided)|diagnostic\s+(tests?|studies)\s+(performed|done)|procedures?\s+(done|completed)|time\s+statement|total\s+time|counsel(l)?ing|screenings?)\b/i,
  },
  {
    name: "Past Medical / Surgical History",
    re: /^(past\s+(medical|surgical)\s+history|pmh|psh|surgical\s+history|medical\s+history|immunizations?)\b/i,
  },
  {
    name: "Vitals / Physical Exam",
    re: /^(vitals?|vital\s+signs|physical\s+exam(ination)?|pe|objective)\b/i,
  },
  {
    name: "Plan",
    re: /^(plan|disposition|follow[\s-]?up|recommendations?|discharge\s+(plan|instructions)|treatment\s+plan)\b/i,
  },
];

// ---- 2. Headings that END a kept section (non-clinical / low-value) --------
const DROP_HEADING =
  /^(review\s+of\s+systems|ros|family\s+history|social\s+history|allergies|insurance(\s+information)?|billing(\s+information)?|guarantor|consent|authorization|disclaimer|confidentiality|privacy|notice|terms|signature|electronically\s+signed|attestation|legal|advance\s+directives?|education|patient\s+instructions)\b/i;

// ---- 3. Demographic / encounter / MDM lines we must never lose -------------
const KEEP_LINE =
  /\b(patient(\s+name)?|name|dob|date\s+of\s+birth|mrn|account|acct|sex|gender|age|dos|date\s+of\s+(service|visit|procedure|surgery|admission|discharge)|visit\s+date|encounter|document\s*(no|number|#)|doc\s*#|insurance|payer|member\s*id|policy|group\s*(no|number|#)|npi|provider|physician|surgeon|attending|referring|rendering|place\s+of\s+service|pos|facility|specialty|total\s+time|time\s+spent|minutes?|start\s+time|stop\s+time|end\s+time|medical\s+decision\s+making|mdm)\b\s*[:#-]/i;
// In-office services, procedures & MDM statements must never be filtered out.
const SERVICE_LINE =
  /\b(ecg|ekg|electrocardiogram|point[- ]of[- ]care|poc\b|clia|cryotherapy|cryosurgery|liquid nitrogen|destruction of|biopsy|excision|laceration|repair|sutur\w*|debridement|incision\s+and\s+drainage|i\s*&\s*d|injection|injected|administered|vaccine|spirometry|nebuli[sz]er|dipstick|swab|venipuncture|tracing|interpret\w*|consent obtained|high\s+complexity|moderate\s+complexity|low\s+complexity|decision\s+(to\s+proceed|for\s+surgery)|ultrasound|labs?\s+confirmed|bmi|a1c|hba1c|egfr|creatinine|troponin)\b/i;
const TIME_LINE = /\b(\d{1,3})\s*(min(ute)?s?|hours?|hrs?)\b/i;

// ---- 4. Boilerplate to remove ----------------------------------------------
const BOILERPLATE_PARA =
  /(confidentiality\s+notice|this\s+(e-?mail|fax|message|communication|document)\s+(is|contains|may\s+contain)|intended\s+(only\s+)?for\s+the\s+(use|recipient)|privileged\s+and\s+confidential|if\s+you\s+(have\s+)?received\s+this\s+(in\s+error|communication|fax)|hipaa|notice\s+of\s+privacy|unauthori[sz]ed\s+(use|disclosure|review)|all\s+rights\s+reserved|terms\s+(and|&)\s+conditions|disclaimer|copyright\s+©?|©\s*\d{4}|do\s+not\s+(copy|distribute)|proprietary\s+and\s+confidential)/i;
const PAGE_NOISE =
  /^\s*(page\s+\d+\s*(of|\/)\s*\d+|\d+\s*(of|\/)\s*\d+|-\s*\d+\s*-|fax\s*(no|#)?[:\s].*|printed\s+(on|by)[:\s].*|generated\s+(on|by)[:\s].*|report\s+run\s+(date|on)[:\s].*|\[?unreadable\s+page\]?)\s*$/i;

function normaliseForRepeat(line: string): string {
  return line.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
}

/** Remove running headers/footers (short lines repeated on many pages) and page-number noise. */
function stripRunningHeadersFooters(pages: string[]): string[] {
  if (pages.length < 3)
    return pages.map((p) =>
      p
        .split("\n")
        .filter((l) => !PAGE_NOISE.test(l))
        .join("\n"),
    );
  const counts = new Map<string, number>();
  const perPage = pages.map((p) => {
    const lines = p
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const edge = new Set([...lines.slice(0, 4), ...lines.slice(-4)].map(normaliseForRepeat));
    edge.forEach((k) => {
      if (k.length > 0 && k.length < 120) counts.set(k, (counts.get(k) ?? 0) + 1);
    });
    return p;
  });
  const threshold = Math.max(3, Math.ceil(pages.length * 0.5));
  const repeated = new Set([...counts.entries()].filter(([, n]) => n >= threshold).map(([k]) => k));
  return perPage.map((p) =>
    p
      .split("\n")
      .filter((l) => !PAGE_NOISE.test(l) && !repeated.has(normaliseForRepeat(l.trim())))
      .join("\n"),
  );
}

/** Drop whole paragraphs that are legal/privacy boilerplate. */
function stripBoilerplateParagraphs(text: string): string {
  return text
    .split(/\n{2,}/)
    .filter((para) => !(BOILERPLATE_PARA.test(para) && para.length < 1500))
    .join("\n\n");
}

function headingOf(line: string): { kind: "keep" | "drop" | "none"; name?: string; rest: string } {
  const t = line.trim();
  if (!t || t.length > 120) return { kind: "none", rest: t };
  const m = t.match(/^([A-Za-z][A-Za-z0-9 &/\-()]{1,60}?)\s*[:\-–]\s*(.*)$/);
  const head = m?.[1] ?? t;
  const rest = m?.[2] ?? "";
  const looksLikeHeading =
    !!m ||
    (t === t.toUpperCase() && /[A-Z]/.test(t) && t.length <= 60) ||
    KEEP.some((k) => k.re.test(t) && t.length <= 45);
  if (!looksLikeHeading) return { kind: "none", rest: t };
  for (const k of KEEP) if (k.re.test(head)) return { kind: "keep", name: k.name, rest };
  if (DROP_HEADING.test(head)) return { kind: "drop", rest };
  return { kind: "none", rest: t };
}

export function trimMedicalText(input: string | string[]): FilterResult {
  const pages = Array.isArray(input) ? input : input.split(PAGE_BREAK);
  const originalChars = pages.join("\n").length;

  const cleanedPages = stripRunningHeadersFooters(pages);
  const cleaned = stripBoilerplateParagraphs(cleanedPages.join("\n\n"))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const lines = cleaned.split("\n");
  const out: string[] = [];
  const sections = new Set<string>();
  let keep = true;
  let headerLines = 0;
  let sawKeepHeading = false;

  for (const line of lines) {
    const h = headingOf(line);
    if (h.kind === "keep") {
      keep = true;
      sawKeepHeading = true;
      if (h.name) sections.add(h.name);
      out.push(line);
      continue;
    }
    if (h.kind === "drop") {
      keep = false;
      if (KEEP_LINE.test(line) || SERVICE_LINE.test(line)) out.push(line);
      continue;
    }
    if (
      !keep &&
      h.kind === "none" &&
      line.trim().length > 3 &&
      line.trim().length <= 60 &&
      line.trim() === line.trim().toUpperCase() &&
      /[A-Z]{3}/.test(line)
    ) {
      keep = true;
      out.push(line);
      continue;
    }
    if (keep) {
      if (!sawKeepHeading) {
        headerLines++;
        if (headerLines > 60) continue;
      }
      out.push(line);
    } else if (
      KEEP_LINE.test(line) ||
      SERVICE_LINE.test(line) ||
      (TIME_LINE.test(line) && /\b(total|spent|face|counsel|time)\b/i.test(line))
    ) {
      out.push(line);
    }
  }

  const filtered = out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const tooSmall = filtered.length < 400 || filtered.length < cleaned.length * 0.25;
  if (!sawKeepHeading || tooSmall) {
    return {
      text: cleaned,
      originalChars,
      filteredChars: cleaned.length,
      sections: [],
      fellBack: true,
    };
  }
  return {
    text: filtered,
    originalChars,
    filteredChars: filtered.length,
    sections: [...sections],
    fellBack: false,
  };
}
