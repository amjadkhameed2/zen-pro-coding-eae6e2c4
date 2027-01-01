// Deterministic "missed charge" scan. Reads the (true, restored) record text and flags services that the
// note says were PERFORMED in the office today but are missing from the claim.
// Findings only: it never adds a charge by itself (the coder confirms against the chart).
// Services that were only ordered / scheduled / sent out / referred / declined are never flagged.

export type MissedChargeFinding = {
  severity: "warning";
  code: string;
  message: string;
  suggestion: string;
  /** The note line the finding is based on (literal text). */
  evidence: string;
  /** true only when the note states performed + resulted/interpreted unambiguously: the engine may add the line itself. */
  auto: boolean;
  modifiers: string[];
};
export type Billed = { code: string; modifiers: string[] };

const NOT_PERFORMED =
  /\b(order(ed)?|will (be )?(obtain|perform|order|do|repeat|give|administer)|schedul\w*|to be (done|performed|given)|referr\w*|outside|send out|sent out|if needed|consider\w*|deferred|pending|next (week|visit|month)|declined|refused|recommend\w*|due (for|on)|offered|not (performed|done|given|administered|discussed)|plan(ned)? (to|for)|follow[- ]up with)\b/i;
const PERFORMED =
  /\b(obtained|performed|resulted|done|tracing|interpreted|in[- ]office|in office|today|analy[sz]er|clia|administered|given|injected|completed|scored|results?)\b/i;
const HISTORY_OR_HOME =
  /\b(home|self[- ]monitor\w*|patient (reports?|reported|states?)|log\b|readings?|last (year|month)|prior|previous|history of)\b/i;

const find = (lines: string[], ...tests: Array<RegExp | ((l: string) => boolean)>) =>
  lines.find((l) => tests.every((t) => (typeof t === "function" ? t(l) : t.test(l))));

export function scanMissedCharges(text: string, billed: Billed[]): MissedChargeFinding[] {
  const out: MissedChargeFinding[] = [];
  const codes = new Set(billed.map((b) => b.code.toUpperCase()));
  const has = (...c: string[]) => c.some((x) => codes.has(x));
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const performed = (l: string) => PERFORMED.test(l) && !NOT_PERFORMED.test(l);
  const push = (
    code: string,
    what: string,
    line: string,
    suggestion: string,
    opt: { auto?: boolean; modifiers?: string[] } = {},
  ) =>
    out.push({
      severity: "warning",
      code,
      message: `Possible missed charge: ${what} ("${line.slice(0, 110)}") but no matching code is on the claim.`,
      suggestion,
      evidence: line,
      auto: !!opt.auto,
      modifiers: opt.modifiers ?? [],
    });

  // 12-lead ECG performed and/or interpreted in the office
  const ecg = find(
    lines,
    /\b(electrocardiogram|ecg|ekg)\b/i,
    performed,
    (l) =>
      !/\b(prior|previous|old|last|repeat)\s+(ecg|ekg|electrocardiogram)\b|\bhistory of (an? )?(ecg|ekg|electrocardiogram)\b|\b(ecg|ekg) in (19|20)\d\d\b/i.test(
        l,
      ),
  );
  if (ecg && !has("93000", "93005", "93010")) {
    const interp = /interpret|read by|report/i.test(ecg);
    const tracing = /tracing|obtained|performed/i.test(ecg);
    const code = interp && tracing ? "93000" : interp ? "93010" : "93005";
    push(
      code,
      "an ECG appears to have been done in the office",
      ecg,
      `Add ${code}${code === "93000" ? " (tracing + interpretation and report)" : ""} if a written interpretation and report exist in the chart.`,
      {
        auto:
          code === "93000" &&
          /\b(interpretation|report)\b[^\n]*\b(written|filed|signed|documented)\b|\b(written|filed)\b[^\n]*\b(interpretation|report)\b/i.test(
            ecg,
          ),
      },
    );
  }

  // Point-of-care HbA1c (QW modifier is checked separately by the CLIA rule)
  const a1c = find(
    lines,
    /\b(point[- ]of[- ]care|poc|in[- ]office|clia[- ]waived)\b/i,
    /\b(hemoglobin a1c|hba1c|a1c)\b/i,
    performed,
  );
  if (a1c && !has("83036", "83037")) {
    const waived = /clia[- ]waived|waived/i.test(a1c);
    push(
      "83036",
      "a point-of-care HbA1c was resulted in the office",
      a1c,
      "Add 83036" + (waived ? "-QW (CLIA-waived test)." : "."),
      {
        auto: /\b(performed|resulted|done)\b/i.test(a1c) && /\b\d{1,2}(\.\d)?\s*%/.test(a1c),
        modifiers: waived ? ["QW"] : [],
      },
    );
  }

  // Point-of-care glucose
  const glu = find(
    lines,
    /\b(point[- ]of[- ]care|poc|fingerstick|finger[- ]stick|in[- ]office|clinic)\b[^\n]*\bglucose\b|\bglucose\b[^\n]*\b(point[- ]of[- ]care|poc|in[- ]office)\b/i,
    performed,
    (l) => !HISTORY_OR_HOME.test(l),
  );
  if (glu && !has("82947", "82948", "82962"))
    push(
      "82947",
      "a point-of-care glucose was done in the office",
      glu,
      "Add 82947 (or 82962 for a glucose-monitoring device), with QW when done under a certificate of waiver.",
    );

  // Urinalysis dipstick
  const ua = find(
    lines,
    /\b(urinalysis|urine dip(stick)?|dipstick|\bUA\b)\b/i,
    performed,
    (l) => !/\b(culture|microalbumin|albumin\/creatinine)\b/i.test(l),
  );
  if (ua && !has("81000", "81001", "81002", "81003"))
    push(
      "81000-81003",
      "an in-office urinalysis appears to have been performed",
      ua,
      "Add 81002 (non-automated, no microscopy) or 81003 (automated, no microscopy); 81000/81001 when microscopy was done. Check the method used.",
    );

  // Urine pregnancy test
  const preg = find(
    lines,
    /\b(urine )?(pregnancy|hcg)\b[^\n]*\b(point[- ]of[- ]care|poc|in[- ]office|dipstick|cassette|rapid)\b/i,
    performed,
  );
  if (preg && !has("81025", "84703"))
    push(
      "81025",
      "an in-office urine pregnancy test was done",
      preg,
      "Add 81025 (urine pregnancy test, visual color comparison).",
    );

  // Rapid strep / flu
  const strep = find(
    lines,
    /\b(rapid strep|strep (a )?(antigen|screen|test)|group a strep)\b/i,
    performed,
  );
  if (strep && !has("87880", "87070", "87081"))
    push("87880", "a rapid strep test was done", strep, "Add 87880 (+QW).");
  const flu = find(
    lines,
    /\b(influenza|flu|covid|sars)\b[^\n]*\b(rapid|antigen|swab|test)\b/i,
    performed,
    (l) => !/\b(vaccine|vaccination|shot|immuni[sz])\w*/i.test(l),
  );
  if (flu && !has("87804", "87811", "87502", "87631", "87635", "87426"))
    push(
      "87804",
      "a rapid influenza/COVID antigen test appears to have been done",
      flu,
      "Add 87804 (influenza, per analyte), 87811 (SARS-CoV-2) or the matching code, with QW if CLIA-waived.",
    );

  // Injection administration
  const inj = find(
    lines,
    /\b(injection|injected|inject)\b|\b(administered|given)\b[^\n]*\b(IM|SQ|SC|intramuscular|subcutaneous|subcut)\b/i,
    /\b(IM|SQ|SC|intramuscular|subcutaneous|subcut|intramuscularly)\b/i,
    performed,
    (l) => !/\b(vaccine|vaccination|immuni[sz]\w*|shot for (flu|tetanus))\b|\bprescri\w+/i.test(l),
  );
  if (
    inj &&
    !has(
      "96372",
      "96374",
      "96365",
      "96401",
      "20550",
      "20551",
      "20552",
      "20553",
      "20600",
      "20604",
      "20610",
      "20611",
    )
  )
    push(
      "96372",
      "an injection was given in the office",
      inj,
      "Add 96372 (therapeutic IM/SC injection) plus the drug HCPCS J-code with correct units (and NDC if the payer requires it).",
    );

  // Vaccine administration
  const vac = find(
    lines,
    /\b(vaccine|vaccination|immuni[sz]ation|flu shot|tdap|pneumococcal|shingrix|hepatitis [ab] vaccine|covid[- ]19 vaccine)\b/i,
    /\b(administered|given|received|injected)\b/i,
    performed,
  );
  if (vac && !has("90460", "90461", "90471", "90472", "90473", "90474", "G0008", "G0009", "G0010"))
    push(
      "90471",
      "a vaccine was administered",
      vac,
      "Add the administration code (90471/90472, or 90460/90461 with counseling for age 18 and under; Medicare: G0008 flu, G0009 pneumococcal, G0010 hepatitis B) plus the vaccine product code.",
    );

  // Spirometry
  const spiro = find(
    lines,
    /\bspirometry\b/i,
    performed,
    /\b(performed|obtained|done today|FEV1|FVC|results?)\b/i,
  );
  if (spiro && !has("94010", "94060", "94375", "94620"))
    push(
      "94010",
      "spirometry appears to have been performed",
      spiro,
      "Add 94010 (or 94060 if pre/post bronchodilator) when a tracing and interpretation exist.",
    );

  // Standardized screening instruments
  const scr = find(
    lines,
    /\b(phq-?9|phq-?2|gad-?7|audit-?c|edinburgh|depression screening)\b/i,
    /\b(administered|completed|scored|score)\b/i,
    (l) => !NOT_PERFORMED.test(l),
  );
  if (scr && !has("96127", "96160", "96161", "G0444", "G0442", "G0443", "99497"))
    push(
      "96127",
      "a standardized screening instrument was administered and scored",
      scr,
      "Add 96127 per instrument (96160/96161 for patient/caregiver-focused), or G0444 for the Medicare annual depression screening.",
    );

  // Tobacco-cessation counselling with documented minutes
  const tob = find(
    lines,
    /\b(tobacco|smoking|nicotine) cessation\b[^\n]*\b(counsel\w*|discuss\w*)\b|\bcounsel\w*\b[^\n]*\b(tobacco|smoking|nicotine) cessation\b/i,
    /\b(\d{1,2})\s*(minutes|min)\b/i,
    (l) => !NOT_PERFORMED.test(l),
  );
  if (tob && !has("99406", "99407", "G0436", "G0437")) {
    const mins = Number(/(\d{1,2})\s*(?:minutes|min)\b/i.exec(tob)?.[1] ?? 0);
    if (mins >= 3)
      push(
        mins > 10 ? "99407" : "99406",
        `tobacco-cessation counselling of ${mins} minutes is documented`,
        tob,
        `Add ${mins > 10 ? "99407 (>10 min)" : "99406 (3-10 min)"}; the minutes must be separate from the E/M time.`,
      );
  }

  // Advance care planning with documented minutes
  const acp = find(
    lines,
    /\badvance care planning\b|\badvance directive\b[^\n]*\bdiscuss\w*/i,
    /\b(\d{1,3})\s*(minutes|min)\b/i,
    (l) => !NOT_PERFORMED.test(l),
  );
  if (acp && !has("99497", "99498")) {
    const mins = Number(/(\d{1,3})\s*(?:minutes|min)\b/i.exec(acp)?.[1] ?? 0);
    if (mins >= 16)
      push(
        "99497",
        `advance care planning of ${mins} minutes is documented`,
        acp,
        "Add 99497 (first 30 min, needs at least 16 min) and 99498 for each additional 30 min; minutes are separate from E/M time.",
      );
  }

  // Venipuncture done in the office
  const vp = find(
    lines,
    /\bvenipuncture\b|\bblood (was )?drawn\b/i,
    /\b(performed|today|in[- ]office|in office)\b/i,
    (l) => !NOT_PERFORMED.test(l) && !/\bnot (performed|done)\b/i.test(l),
  );
  if (vp && !has("36415", "36416"))
    push(
      "36415",
      "venipuncture was documented",
      vp,
      "Add 36415 if the draw was done by the practice (not billed by an outside lab).",
    );

  // Laboratory order & specimen collection inventory (CBC, CMP, BMP, TSH, HbA1c, Lipid panel).
  // "Ordered and collected today" creates a review warning (auto: false) to confirm performing/billing entity;
  // ordered-only or explicitly sent-out labs are not flagged.
  const SENT_OUT_LAB =
    /\b(outside\s+lab|send\s*out|sent\s*out|sent\s+to\s+(?:quest|labcorp|reference\s+lab)|billed\s+by\s+(?:outside|reference)\s+lab|to\s+be\s+(?:drawn|done)\s+at\s+outside)\b/i;
  const COLLECTED_OR_IN_OFFICE_LAB =
    /\b(collected(?:\s+today)?|specimen\s+collected|blood\s+drawn|drawn\s+today|performed\s+(?:in[- ]office|today)|in[- ]office|resulted\s+(?:in[- ]office|today))\b/i;

  const labSpecs: Array<{
    name: string;
    re: RegExp;
    codes: string[];
    displayCode: string;
    suggestion: string;
  }> = [
    {
      name: "CBC",
      re: /\b(cbc|complete\s+blood\s+count)\b/i,
      codes: ["85025", "85027"],
      displayCode: "85025/85027",
      suggestion:
        "Confirm whether the practice performed/bills the CBC or sent it to an outside lab, and confirm test method (85025 with automated differential vs 85027 without differential). Do not guess from 'CBC' alone.",
    },
    {
      name: "Comprehensive Metabolic Panel (CMP)",
      re: /\b(cmp|comprehensive\s+metabolic\s+panel)\b/i,
      codes: ["80053"],
      displayCode: "80053",
      suggestion:
        "Add 80053 only if performed and billed by this reporting entity; do not bill if sent to an outside lab.",
    },
    {
      name: "Basic Metabolic Panel (BMP)",
      re: /\b(bmp|basic\s+metabolic\s+panel)\b/i,
      codes: ["80048"],
      displayCode: "80048",
      suggestion:
        "Add 80048 only if performed and billed by this reporting entity; do not bill if sent to an outside lab.",
    },
    {
      name: "TSH",
      re: /\b(tsh|thyroid[- ]stimulating\s+hormone)\b/i,
      codes: ["84443"],
      displayCode: "84443",
      suggestion:
        "Add 84443 only if performed and billed by this reporting entity; do not bill if sent to an outside lab.",
    },
    {
      name: "HbA1c",
      re: /\b(hemoglobin\s+a1c|hba1c|a1c)\b/i,
      codes: ["83036", "83037"],
      displayCode: "83036",
      suggestion:
        "Add 83036 only if performed and billed by this reporting entity (append -QW only if CLIA-waived status is confirmed); do not bill if sent to an outside lab.",
    },
    {
      name: "Lipid panel",
      re: /\b(lipid\s+panel|fasting\s+lipids)\b/i,
      codes: ["80061"],
      displayCode: "80061",
      suggestion:
        "Add 80061 only if performed and billed by this reporting entity; do not bill if sent to an outside lab.",
    },
  ];

  for (const lab of labSpecs) {
    if (has(...lab.codes)) continue;
    // Skip if already flagged by POC A1c check above
    if (lab.name === "HbA1c" && out.some((f) => f.code === "83036")) continue;
    const labLine = find(
      lines,
      lab.re,
      COLLECTED_OR_IN_OFFICE_LAB,
      (l) => !SENT_OUT_LAB.test(l) && !HISTORY_OR_HOME.test(l),
    );
    if (labLine) {
      push(
        lab.displayCode,
        `${lab.name} was ordered/collected`,
        labLine,
        lab.suggestion,
        { auto: false },
      );
    }
  }

  return out;
}
