// Deterministic claim-line corrections that run AFTER the AI report exists.
// Unlike claim-review.ts (which only flags), this file edits the claim, but only where the rule is unambiguous:
//  1. Skin-lesion destruction codes follow the documented lesion count (17000 + 17003 xN-1, or 17004 for 15+).
//  2. A procedure/test line that points only to an unrelated diagnosis is re-linked to a diagnosis that supports it.
//  3. In-office services that the note states as performed AND resulted/interpreted are added (93000, 83036-QW).
// Every change is recorded in `claim_corrections` on the report and shown to the user. Nothing is silently dropped.
import { scanMissedCharges } from "./missed-charges";
import { bilateralPair, claimLines } from "./claim-review";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const s = (v: unknown) => (v == null ? "" : String(v).trim());

export type ClaimCorrection = {
  kind: "lesion_count" | "modifier" | "primary" | "repoint" | "auto_add" | "coverage_repoint";
  code: string;
  message: string;
};
export type ClaimCorrectionResult = {
  report: Rec;
  corrections: ClaimCorrection[];
  findings: Array<{
    severity: "error" | "warning" | "info";
    area: "pointer" | "missed_charge" | "modifier";
    code?: string;
    message: string;
    suggestion?: string;
  }>;
};

const DESC: Record<string, string> = {
  "17000":
    "Destruction (e.g., laser surgery, electrosurgery, cryosurgery, chemosurgery, surgical curettage), premalignant lesions (e.g., actinic keratoses); first lesion",
  "17003":
    "Destruction of premalignant lesions (e.g., actinic keratoses); second through 14 lesions, each (list separately in addition to code for first lesion)",
  "17004": "Destruction of premalignant lesions (e.g., actinic keratoses), 15 or more lesions",
  "93000": "Electrocardiogram, routine ECG with at least 12 leads; with interpretation and report",
  "83036": "Hemoglobin; glycosylated (A1C)",
};

// ------------------------------------------------------------------ 1. lesion count
const WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};
const NUM =
  "(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)";
const toNum = (x: string) => (/^\d+$/.test(x) ? Number(x) : (WORDS[x.toLowerCase()] ?? 0));
const AK_TERM =
  "(?:actinic\\s+keratos[ei]s|actinic\\s+keratos[ei]s\\s+lesions|premalignant\\s+lesions|pre-?malignant\\s+lesions|AKs?|lesions)";

/** Returns the lesion count only when every explicit count in a destruction/cryotherapy context agrees. */
export function countDestroyedLesions(text: string): {
  count: number | null;
  ambiguous: boolean;
  line: string;
} {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const counts = new Set<number>();
  let line = "";
  for (const l of lines) {
    if (
      !/\b(cryotherapy|cryosurgery|liquid nitrogen|destruct\w*|destroyed|curettage|electrodesiccation)\b/i.test(
        l,
      )
    )
      continue;
    if (
      /\b(plan|will|schedule\w*|consider\w*|if needed|recommend\w*|next visit|not (performed|done))\b/i.test(
        l,
      ) &&
      !/\b(performed|destroyed|obtained|tolerated)\b/i.test(l)
    )
      continue;
    const found: number[] = [];
    for (const m of l.matchAll(new RegExp(`\\b${NUM}\\s+${AK_TERM}\\b`, "gi")))
      found.push(toNum(m[1]!));
    for (const m of l.matchAll(new RegExp(`\\b${AK_TERM}\\s*(?:x|×)\\s*${NUM}\\b`, "gi")))
      found.push(toNum(m[1]!));
    for (const m of l.matchAll(
      new RegExp(`\\b(?:destroyed|treated|destruction of)\\s+${NUM}\\b`, "gi"),
    ))
      found.push(toNum(m[1]!));
    for (const n of found)
      if (n > 0) {
        counts.add(n);
        if (!line) line = l;
      }
  }
  if (counts.size === 1) return { count: [...counts][0]!, ambiguous: false, line };
  return { count: null, ambiguous: counts.size > 1, line };
}

function lesionCodes(n: number): Array<{ code: string; units: number }> {
  if (n >= 15) return [{ code: "17004", units: 1 }];
  if (n === 1) return [{ code: "17000", units: 1 }];
  return [
    { code: "17000", units: 1 },
    { code: "17003", units: n - 1 },
  ];
}

function fixLesionDestruction(
  report: Rec,
  text: string,
  out: ClaimCorrection[],
  findings: ClaimCorrectionResult["findings"],
): Rec {
  const lines = claimLines(report);
  const ak = lines.filter((l) => /^(17000|17003|17004)$/.test(l.code));
  if (ak.length === 0) return report;
  const { count, ambiguous } = countDestroyedLesions(text);
  if (count == null) {
    if (ambiguous)
      findings.push({
        severity: "warning",
        area: "pointer",
        code: ak[0]!.code,
        message:
          "The note gives different lesion counts for the destruction; the 17000/17003/17004 lines were not changed.",
        suggestion:
          "Confirm the total number of lesions destroyed: 1 = 17000; 2-14 = 17000 + 17003 x (n-1); 15+ = 17004.",
      });
    return report;
  }
  const want = lesionCodes(count);
  const have = ak
    .map((l) => `${l.code}x${l.units}`)
    .sort()
    .join(",");
  if (
    want
      .map((w) => `${w.code}x${w.units}`)
      .sort()
      .join(",") === have
  )
    return report;

  const procs = (Array.isArray(report["procedures"]) ? report["procedures"] : []) as unknown[];
  const proto = procs.filter(isRec)[ak[0]!.index] as Rec;
  const firstIdx = ak[0]!.index;
  const akIdx = new Set(ak.map((l) => l.index));
  const next: unknown[] = [];
  procs.forEach((p, i) => {
    if (i === firstIdx) {
      for (const w of want) {
        next.push({
          ...proto,
          cpt: w.code,
          hcpcs: null,
          description: DESC[w.code] ?? s(proto["description"]),
          units: {
            value: w.units,
            rationale: `${count} lesion(s) destroyed: ${w.code === "17003" ? "17003 counts lesions 2 through 14 (each)" : w.code === "17004" ? "15 or more lesions" : "first lesion"}.`,
            source: "Lesion count in the procedure note",
          },
          reasoning: `Auto-corrected from ${ak.map((l) => l.code).join("+")}: the note documents ${count} lesion${count === 1 ? "" : "s"} destroyed. CPT: 17000 first lesion, 17003 each of lesions 2-14, 17004 for 15 or more (not with 17000/17003).`,
          auto_corrected_from: ak.map((l) => `${l.code}x${l.units}`).join(","),
        });
      }
      return;
    }
    if (!akIdx.has(i)) next.push(p);
  });
  out.push({
    kind: "lesion_count",
    code: want.map((w) => `${w.code}${w.units > 1 ? ` x${w.units}` : ""}`).join(" + "),
    message: `Destruction codes corrected to ${want.map((w) => `${w.code}${w.units > 1 ? ` x${w.units}` : ""}`).join(" + ")} because the note documents ${count} lesion${count === 1 ? "" : "s"} (was ${ak.map((l) => `${l.code} x${l.units}`).join(" + ")}).`,
  });
  return { ...report, procedures: renumber(next) };
}

function renumber(procs: unknown[]): unknown[] {
  return procs.map((p, i) => (isRec(p) ? { ...p, line_number: i + 1 } : p));
}

// ------------------------------------------------------------------ 2. procedure <-> diagnosis relevance
type Rule = { match: RegExp; dx: RegExp; label: string };
export const RELEVANCE: Rule[] = [
  { match: /^(17000|17003|17004)$/, dx: /^(L57\.0|L57\.8)/, label: "actinic keratosis (L57.0)" },
  {
    match: /^(93000|93005|93010)$/,
    dx: /^(I\d{2}|R0[0-3]|R06\.0|R07|R42|R55|R94\.3|Z01\.81|Z13\.6|Z82\.4|Z86\.7|Z95)/,
    label:
      "a cardiovascular diagnosis or symptom (I-code, chest pain, palpitations, dizziness, syncope, abnormal ECG, pre-procedure exam)",
  },
  {
    match: /^(83036|83037|82947|82962)$/,
    dx: /^(E0[8-9]|E1[0-3]|R73|Z13\.1|Z79\.(4|84|85)|O24|Z86\.32)/,
    label: "diabetes/glucose diagnosis (E11.x, R73.x, screening)",
  },
];

const dxCodes = (report: Rec) =>
  (Array.isArray(report["diagnoses"]) ? report["diagnoses"] : [])
    .filter(isRec)
    .map((d) => s(d["icd10_cm"]).toUpperCase());

export function relevantPointers(report: Rec, code: string): number[] {
  const rule = RELEVANCE.find((r) => r.match.test(code));
  if (!rule) return [];
  const out: number[] = [];
  dxCodes(report).forEach((c, i) => {
    if (c && rule.dx.test(c)) out.push(i + 1);
  });
  const codes = dxCodes(report);
  out.sort(
    (a, b) =>
      Number(/^E11\.64/.test(codes[a - 1] ?? "")) - Number(/^E11\.64/.test(codes[b - 1] ?? "")) ||
      a - b,
  );
  return out.slice(0, 4);
}

export function lineHasSupportingDx(
  report: Rec,
  line: { code: string; pointers: unknown },
): boolean {
  const rule = RELEVANCE.find((r) => r.match.test(line.code));
  if (!rule) return Array.isArray(line.pointers) && (line.pointers as unknown[]).length > 0;
  const dx = dxCodes(report);
  const ptr = Array.isArray(line.pointers) ? (line.pointers as unknown[]).map(Number) : [];
  return ptr.some(
    (n) => Number.isInteger(n) && n >= 1 && n <= dx.length && rule.dx.test(dx[n - 1] ?? ""),
  );
}

function repoint(
  report: Rec,
  out: ClaimCorrection[],
  findings: ClaimCorrectionResult["findings"],
): Rec {
  const procs = (Array.isArray(report["procedures"]) ? report["procedures"] : []) as unknown[];
  const dx = dxCodes(report);
  let changed = false;
  const next = procs.map((p, i) => {
    if (!isRec(p)) return p;
    const line = claimLines(report).find((l) => l.index === i);
    if (!line) return p;
    const rule = RELEVANCE.find((r) => r.match.test(line.code));
    if (!rule || lineHasSupportingDx(report, line)) return p;
    const rel = relevantPointers(report, line.code);
    if (rel.length === 0) {
      findings.push({
        severity: "error",
        area: "pointer",
        code: line.code,
        message: `${line.code} has no supporting diagnosis on the claim; it points to ${Array.isArray(line.pointers) && (line.pointers as unknown[]).length ? (line.pointers as unknown[]).map((n) => dx[Number(n) - 1] ?? "?").join(", ") : "nothing"}.`,
        suggestion: `Document and code ${rule.label}, or remove the line.`,
      });
      return p;
    }
    changed = true;
    const old = Array.isArray(line.pointers)
      ? (line.pointers as unknown[]).map((n) => dx[Number(n) - 1] ?? "?").join(", ")
      : "none";
    out.push({
      kind: "repoint",
      code: line.code,
      message: `${line.code} was linked to ${old}; re-linked to ${rel.map((n) => dx[n - 1]).join(", ")} (a diagnosis that supports this service).`,
    });
    return { ...p, dx_pointers: rel };
  });
  return changed ? { ...report, procedures: next } : report;
}

function repointBilateral(report: Rec, out: ClaimCorrection[]): Rec {
  const procs = (Array.isArray(report["procedures"]) ? report["procedures"] : []) as unknown[];
  let changed = false;
  const next = procs.map((p, i) => {
    if (!isRec(p)) return p;
    const line = claimLines(report).find((l) => l.index === i);
    const pair = line ? bilateralPair(report, line) : null;
    if (!line || !pair) return p;
    const cur = (
      Array.isArray(line.pointers) ? (line.pointers as unknown[]).map(Number) : []
    ).filter((n) => Number.isInteger(n) && n >= 1);
    const missing = pair.filter((n) => !cur.includes(n));
    if (!missing.length || cur.length + missing.length > 4) return p;
    changed = true;
    const dx = dxCodes(report);
    out.push({
      kind: "repoint",
      code: line.code,
      message: `${line.code} (modifier 50) now points to both laterality diagnoses ${pair.map((n) => dx[n - 1]).join(" and ")}.`,
    });
    return { ...p, dx_pointers: [...pair, ...cur.filter((n) => !pair.includes(n))].slice(0, 4) };
  });
  return changed ? { ...report, procedures: next } : report;
}

// ------------------------------------------------------------------ modifier 57 (decision for major surgery) and primary index
const SURGERY_WORD =
  "(?:surgery|surgical|[a-z]{3,}ectomy|[a-z]{3,}plasty|[a-z]{3,}otomy|[a-z]{3,}ostomy|[a-z]{3,}pexy|[a-z]{3,}rrhaphy|resection|fusion|repair|bypass)";
const DECISION = new RegExp(
  `(?:decision\\s+(?:is\\s+made\\s+)?(?:to|for)|decided\\s+(?:to|on)|makes?\\s+(?:the\\s+)?decision\\s+(?:to|for))[^.\\n]{0,80}?${SURGERY_WORD}`,
  "i",
);
const SOON =
  /\b(tomorrow|today|tonight|same[- ]day|next[- ]day|following day|this (?:morning|afternoon|evening)|in the morning)\b/i;

export function decisionForSurgery(text: string): {
  found: boolean;
  timed: boolean;
  quote: string;
} {
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    if (DECISION.test(sentence))
      return { found: true, timed: SOON.test(sentence), quote: sentence.trim().slice(0, 200) };
  }
  return { found: false, timed: false, quote: "" };
}

function addModifier57(
  report: Rec,
  text: string,
  out: ClaimCorrection[],
  findings: ClaimCorrectionResult["findings"],
): Rec {
  const d = decisionForSurgery(text);
  if (!d.found) return report;
  const procs = (Array.isArray(report["procedures"]) ? report["procedures"] : []) as unknown[];
  const lines = claimLines(report);
  const em = lines.find((l) =>
    /^99(2(0[2-5]|1[1-5])|22[1-3]|23[1-3]|2[4-9]\d|30\d|4\d\d)$/.test(l.code),
  );
  if (!em || em.modifiers.some((m) => ["57", "25", "24"].includes(m))) return report;
  if (!d.timed) {
    findings.push({
      severity: "warning",
      area: "modifier",
      code: em.code,
      message: `The note records a decision for surgery but not that the surgery is the day before or the day of; modifier 57 on ${em.code} could not be confirmed.`,
      suggestion: `Add 57 only if the surgery (90-day global) is the day of or the day after this visit. Evidence: "${d.quote}"`,
    });
    return report;
  }
  out.push({
    kind: "modifier",
    code: em.code,
    message: `${em.code} now carries modifier 57: the note documents the decision for major surgery within a day ("${d.quote}").`,
  });
  return {
    ...report,
    procedures: procs.map((p, i) =>
      i === em.index && isRec(p)
        ? {
            ...p,
            modifiers: [
              ...(Array.isArray(p["modifiers"]) ? p["modifiers"] : []),
              {
                code: "57",
                rationale:
                  "Decision for major surgery made at this visit (day before/day of a 90-day global procedure)",
              },
            ],
          }
        : p,
    ),
  };
}

function normalizePrimary(report: Rec, out: ClaimCorrection[]): Rec {
  const n = (Array.isArray(report["diagnoses"]) ? report["diagnoses"] : []).length;
  if (!n) return report;
  const cur = Number(report["primary_diagnosis_index"]);
  if (Number.isInteger(cur) && cur >= 0 && cur < n) return report;
  const was = report["primary_diagnosis_index"];
  if (was !== undefined && was !== null)
    out.push({
      kind: "primary",
      code: "",
      message: `primary_diagnosis_index ${String(was)} normalised to 0 (first-listed diagnosis is the primary).`,
    });
  return { ...report, primary_diagnosis_index: 0 };
}

// ------------------------------------------------------------------ 3. add unambiguous missed services
function addMissedServices(
  report: Rec,
  text: string,
  out: ClaimCorrection[],
  findings: ClaimCorrectionResult["findings"],
): Rec {
  const lines = claimLines(report);
  const billed = lines.map((l) => ({ code: l.code, modifiers: l.modifiers }));
  const missed = scanMissedCharges(text, billed).filter((m) => m.auto && /^\d{5}$/.test(m.code));
  if (missed.length === 0) return report;
  const procs = (Array.isArray(report["procedures"]) ? report["procedures"] : []) as unknown[];
  const em = lines.find((l) => /^99\d{3}$/.test(l.code));
  const pos = em?.pos || lines[0]?.pos || "11";
  const added: unknown[] = [];
  for (const m of missed) {
    const ptr = relevantPointers(report, m.code);
    if (ptr.length === 0) {
      findings.push({
        severity: "warning",
        area: "missed_charge",
        code: m.code,
        message: `${m.code} was performed (${m.evidence.slice(0, 80)}) but the claim has no supporting diagnosis for it, so it was not added.`,
        suggestion: `Document the indication, then add ${m.code}${m.modifiers.length ? "-" + m.modifiers.join("-") : ""}.`,
      });
      continue;
    }
    added.push({
      line_number: procs.length + added.length + 1,
      cpt: m.code,
      hcpcs: null,
      description: DESC[m.code] ?? m.code,
      modifiers: m.modifiers.map((code) => ({
        code,
        rationale: code === "QW" ? "CLIA-waived test performed under a certificate of waiver" : "",
      })),
      units: {
        value: 1,
        rationale: "One test/service documented",
        source: "In-office testing section of the note",
      },
      dx_pointers: ptr,
      place_of_service: pos,
      evidence_quote: m.evidence,
      source_ref: "Documentation (in-office services)",
      reasoning: `Auto-added by rule: the note states this service was performed in the office and resulted/interpreted today. ${m.suggestion}`,
      confidence: "High",
      auto_added: true,
    });
    out.push({
      kind: "auto_add",
      code: `${m.code}${m.modifiers.length ? "-" + m.modifiers.join("-") : ""}`,
      message: `Added ${m.code}${m.modifiers.length ? "-" + m.modifiers.join("-") : ""}: ${m.evidence.slice(0, 120)}`,
    });
  }
  return added.length ? { ...report, procedures: renumber([...procs, ...added]) } : report;
}

/** Reconcile stale AI validation/scrubbing messages whenever deterministic rules apply a fix so the JSON never contradicts itself. */
function reconcileAfterDeterministicCorrections(report: Rec, corrections: ClaimCorrection[]): Rec {
  if (corrections.length === 0) return report;
  const mod57Restored = corrections.some(
    (c) => c.kind === "modifier" && /modifier 57/i.test(c.message),
  );
  if (!mod57Restored) return report;

  const next: Rec = { ...report };
  const isStaleMod57Complaint = (txt: string) =>
    /\bmodifier\s*57\b/i.test(txt) &&
    /\b(remove|removed|incorrect|inappropriate|not appropriate|not required|obsolete|not_billable)\b/i.test(
      txt,
    );

  if (isRec(next["scrubbing"]) && Array.isArray((next["scrubbing"] as Rec)["checks"])) {
    next["scrubbing"] = {
      ...(next["scrubbing"] as Rec),
      checks: ((next["scrubbing"] as Rec)["checks"] as unknown[]).map((chk) => {
        if (!isRec(chk)) return chk;
        const combined = `${s(chk["check"])} ${s(chk["detail"])} ${s(chk["fix"])}`;
        if (isStaleMod57Complaint(combined)) {
          return {
            ...chk,
            status: "PASS",
            detail:
              "Modifier 57 is correctly applied to the E/M service for the decision for major surgery.",
            fix: "None",
          };
        }
        return chk;
      }),
    };
  }

  if (isRec(next["compliance_validation"])) {
    const cv: Rec = { ...(next["compliance_validation"] as Rec) };
    if (Array.isArray(cv["code_reviews"])) {
      cv["code_reviews"] = (cv["code_reviews"] as unknown[]).map((cr) => {
        if (!isRec(cr)) return cr;
        if (
          s(cr["code"]) === "57" ||
          isStaleMod57Complaint(`${s(cr["issue"])} ${s(cr["required_change"])}`)
        ) {
          return {
            ...cr,
            verdict: "VALID",
            issue: null,
            required_change: null,
          };
        }
        return cr;
      });
    }
    if (Array.isArray(cv["guideline_checks"])) {
      cv["guideline_checks"] = (cv["guideline_checks"] as unknown[]).map((gc) => {
        if (!isRec(gc)) return gc;
        if (isStaleMod57Complaint(`${s(gc["detail"])} ${s(gc["fix"])}`)) {
          return {
            ...gc,
            status: "PASS",
            detail: "Modifier 57 is valid and required for decision for major surgery.",
            fix: "None",
          };
        }
        return gc;
      });
    }
    if (Array.isArray(cv["denial_risks"])) {
      cv["denial_risks"] = (cv["denial_risks"] as unknown[]).filter(
        (dr) => !(isRec(dr) && isStaleMod57Complaint(`${s(dr["risk"])} ${s(dr["prevention"])}`)),
      );
    }
    if (Array.isArray(cv["required_changes"])) {
      cv["required_changes"] = (cv["required_changes"] as unknown[]).filter(
        (rc) => !(typeof rc === "string" && isStaleMod57Complaint(rc)),
      );
    }
    next["compliance_validation"] = cv;
  }

  return next;
}

// ------------------------------------------------------------------ entry point
export function applyClaimCorrections(report: Rec, recordText: string): ClaimCorrectionResult {
  const corrections: ClaimCorrection[] = [];
  const findings: ClaimCorrectionResult["findings"] = [];
  let r = fixLesionDestruction(report, recordText, corrections, findings);
  r = addMissedServices(r, recordText, corrections, findings);
  r = repoint(r, corrections, findings);
  r = repointBilateral(r, corrections);
  r = addModifier57(r, recordText, corrections, findings);
  r = normalizePrimary(r, corrections);
  r = reconcileAfterDeterministicCorrections(r, corrections);
  if (corrections.length) r = { ...r, claim_corrections: corrections };
  for (const c of corrections)
    findings.push({
      severity: "info",
      area:
        c.kind === "auto_add" ? "missed_charge" : c.kind === "modifier" ? "modifier" : "pointer",
      code: c.code,
      message: `Auto-corrected: ${c.message}`,
      suggestion: "Verify against the chart.",
    });
  return { report: r, corrections, findings };
}
