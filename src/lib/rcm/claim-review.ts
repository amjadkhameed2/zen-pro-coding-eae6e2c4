// Pure, deterministic claim-level review that runs AFTER the AI report exists.
import { scanMissedCharges, type Billed } from "./missed-charges";
import { computeReportEm, sanitizeMdmInputs } from "./rcm-checks";
import type { PhysicianQuery } from "./physician-query";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const s = (v: unknown) => (v == null ? "" : String(v).trim());

export type ReviewArea =
  | "modifier"
  | "em_level"
  | "pointer"
  | "g2211"
  | "clia"
  | "ecg"
  | "global"
  | "missed_charge"
  | "evidence"
  | "stale_text";
export type ReviewFinding = {
  severity: "error" | "warning" | "info";
  area: ReviewArea;
  code?: string;
  message: string;
  suggestion?: string;
};
export type ReviewVerdict = "READY_TO_BILL" | "FIX_FIRST";
export type ClaimReview = {
  verdict: ReviewVerdict;
  reasons: string[];
  findings: ReviewFinding[];
  queries: PhysicianQuery[];
};

export type ClaimLine = {
  index: number;
  code: string;
  modifiers: string[];
  units: number;
  pointers: unknown;
  pos: string;
};

const OFFICE_EM = /^992(0[2-5]|1[1-5])$/;
export const isOfficeEm = (c: string) => OFFICE_EM.test(c);
export const isAnyEm = (c: string) => /^99(2\d\d|[34]\d\d)$/.test(c);
const FACILITY_POS = new Set(["19", "21", "22", "23", "24", "31", "34", "51", "61"]);

export function claimLines(report: Rec): ClaimLine[] {
  const procs = (Array.isArray(report["procedures"]) ? report["procedures"] : []).filter(isRec);
  return procs
    .map((p, index) => ({
      index,
      code: s(p["cpt"] || p["hcpcs"]).toUpperCase(),
      modifiers: (Array.isArray(p["modifiers"]) ? p["modifiers"] : [])
        .map((m) => s(isRec(m) ? m["code"] : m).toUpperCase())
        .filter(Boolean),
      units: Number(isRec(p["units"]) ? (p["units"] as Rec)["value"] : p["units"]) || 1,
      pointers: p["dx_pointers"],
      pos: s(p["place_of_service"]).replace(/\D/g, ""),
    }))
    .filter((l) => l.code);
}

// ------------------------------------------------------------------ diagnosis pointers
export function checkPointers(report: Rec): ReviewFinding[] {
  const out: ReviewFinding[] = [];
  const dx = (Array.isArray(report["diagnoses"]) ? report["diagnoses"] : []).filter(isRec);
  const n = dx.length;
  const lines = claimLines(report);
  const primary = Math.min(
    Math.max(0, Number(report["primary_diagnosis_index"] ?? 0) || 0),
    Math.max(0, n - 1),
  );
  let zeroBased = 0;
  for (const l of lines) {
    const raw = l.pointers;
    if (!Array.isArray(raw) || raw.length === 0) {
      out.push({
        severity: "warning",
        area: "pointer",
        code: l.code,
        message: `Line ${l.index + 1} (${l.code}) has no diagnosis pointer.`,
        suggestion: "Link every line to 1-4 diagnoses that justify it.",
      });
      continue;
    }
    const nums = raw.map((x) => Number(x));
    if (nums.some((x) => !Number.isInteger(x))) {
      out.push({
        severity: "error",
        area: "pointer",
        code: l.code,
        message: `Line ${l.index + 1} (${l.code}) has a non-numeric diagnosis pointer.`,
        suggestion: "Use 1-based integers that index the final diagnosis list.",
      });
      continue;
    }
    if (nums.includes(0)) zeroBased++;
    if (nums.length > 4)
      out.push({
        severity: "error",
        area: "pointer",
        code: l.code,
        message: `Line ${l.index + 1} (${l.code}) has ${nums.length} diagnosis pointers; the claim form allows 4.`,
        suggestion: "Keep the 4 most relevant diagnoses.",
      });
    const bad = nums.filter((x) => x < 1 || x > n);
    if (bad.length)
      out.push({
        severity: "error",
        area: "pointer",
        code: l.code,
        message: `Line ${l.index + 1} (${l.code}) points to diagnosis ${bad.join(", ")} but the report lists ${n} diagnoses (pointers are 1-based).`,
        suggestion: "Re-link the line to existing diagnoses.",
      });
    if (new Set(nums).size !== nums.length)
      out.push({
        severity: "warning",
        area: "pointer",
        code: l.code,
        message: `Line ${l.index + 1} (${l.code}) repeats a diagnosis pointer.`,
      });
  }
  if (zeroBased > 0)
    out.push({
      severity: "error",
      area: "pointer",
      message: `${zeroBased} line(s) use pointer 0, which looks like 0-based indexing. Claim-form pointers start at 1.`,
      suggestion: "Shift the pointers by +1 against the final diagnosis list.",
    });
  const first = lines.find((l) => Array.isArray(l.pointers) && l.pointers.length);
  if (
    first &&
    n > 1 &&
    Array.isArray(first.pointers) &&
    Number(first.pointers[0]) !== primary + 1 &&
    (isAnyEm(first.code) || first.index === 0)
  ) {
    out.push({
      severity: "info",
      area: "pointer",
      code: first.code,
      message: `The first pointer of line ${first.index + 1} is diagnosis ${first.pointers[0]}, but the primary diagnosis is #${primary + 1}.`,
      suggestion: "Put the primary diagnosis first on the main service line.",
    });
  }
  return out;
}

// ------------------------------------------------------------------ bilateral / laterality + orphan diagnoses
export function bilateralPair(report: Rec, line: ClaimLine): [number, number] | null {
  if (!line.modifiers.includes("50")) return null;
  const dx = (Array.isArray(report["diagnoses"]) ? report["diagnoses"] : []).filter(isRec);
  const side = (d: Rec) => {
    const t = `${s(d["icd10_description"])}`.toLowerCase();
    return /\bright\b/.test(t) && !/\bleft\b/.test(t)
      ? "R"
      : /\bleft\b/.test(t) && !/\bright\b/.test(t)
        ? "L"
        : "";
  };
  for (let i = 0; i < dx.length; i++) {
    for (let j = 0; j < dx.length; j++) {
      const a = s(dx[i]!["icd10_cm"]).toUpperCase();
      const b = s(dx[j]!["icd10_cm"]).toUpperCase();
      if (
        i !== j &&
        side(dx[i]!) === "R" &&
        side(dx[j]!) === "L" &&
        a.length === b.length &&
        a.length >= 6 &&
        a.slice(0, -1) === b.slice(0, -1)
      ) {
        return [i + 1, j + 1];
      }
    }
  }
  return null;
}

export function checkDxCoverage(report: Rec): ReviewFinding[] {
  const out: ReviewFinding[] = [];
  const dx = (Array.isArray(report["diagnoses"]) ? report["diagnoses"] : []).filter(isRec);
  const lines = claimLines(report);
  for (const l of lines) {
    const pair = bilateralPair(report, l);
    const ptr = Array.isArray(l.pointers) ? (l.pointers as unknown[]).map(Number) : [];
    if (pair) {
      const miss = pair.filter((n) => !ptr.includes(n));
      if (miss.length) {
        out.push({
          severity: "warning",
          area: "pointer",
          code: l.code,
          message: `${l.code} is billed with modifier 50 (bilateral) but its pointers do not include both laterality diagnoses (${pair.map((n) => s(dx[n - 1]?.["icd10_cm"])).join(" and ")}).`,
          suggestion: "Point the bilateral line at both the right and the left diagnosis.",
        });
      }
    } else if (l.modifiers.includes("50")) {
      out.push({
        severity: "info",
        area: "pointer",
        code: l.code,
        message: `${l.code} has modifier 50 but the report has no right/left diagnosis pair for it.`,
        suggestion:
          "Confirm both sides are documented and coded (or use a bilateral ICD-10 code where one exists).",
      });
    }
  }
  const primary = Math.min(
    Math.max(0, Number(report["primary_diagnosis_index"] ?? 0) || 0),
    Math.max(0, dx.length - 1),
  );
  const used = new Set<number>();
  for (const l of lines)
    if (Array.isArray(l.pointers)) for (const n of l.pointers as unknown[]) used.add(Number(n));
  if (lines.length) {
    dx.forEach((d, i) => {
      if (used.has(i + 1)) return;
      out.push({
        severity: i === primary ? "warning" : "info",
        area: "pointer",
        code: s(d["icd10_cm"]),
        message: `Diagnosis ${s(d["icd10_cm"])} (#${i + 1}) is not linked to any service line.`,
        suggestion:
          "Link it to the line it supports, or remove it if it is not reportable for this claim.",
      });
    });
  }
  return out;
}

// ------------------------------------------------------------------ Law 4: Verbatim & Context-Complete Evidence Verifier
function normWs(str: string): string {
  return str
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function verifyEvidenceQuotes(report: Rec, recordText: string): ReviewFinding[] {
  const out: ReviewFinding[] = [];
  if (!recordText) return out;
  const normSource = normWs(recordText);

  const checkItem = (kind: "Procedure" | "Diagnosis", code: string, item: Rec) => {
    const rawQuote = s(item["evidence_quote"]);
    if (!rawQuote) {
      item["evidence_verified"] = false;
      out.push({
        severity: "error",
        area: "evidence",
        code,
        message: `${kind} ${code} has no verbatim evidence quote.`,
      });
      return;
    }
    if (/(\.{3}|…)/.test(rawQuote)) {
      item["evidence_verified"] = false;
      out.push({
        severity: "error",
        area: "evidence",
        code,
        message: `${kind} ${code} evidence quote contains ellipsis truncation ("..."), which is prohibited.`,
      });
      return;
    }
    const normQuote = normWs(rawQuote);
    const pos = normSource.indexOf(normQuote);
    if (pos === -1) {
      item["evidence_verified"] = false;
      out.push({
        severity: "error",
        area: "evidence",
        code,
        message: `${kind} ${code} evidence quote is not a verbatim substring of the source record.`,
      });
      return;
    }
    const trailing = normSource.slice(pos + normQuote.length, pos + normQuote.length + 120);
    if (
      /^\s*[,;.]?\s*(however|but|without|no evidence of|ruled out|deferred|cancelled)\b/i.test(
        trailing,
      )
    ) {
      item["evidence_verified"] = false;
      out.push({
        severity: "warning",
        area: "evidence",
        code,
        message: `${kind} ${code} evidence quote stops right before a qualifying/contradicting clause ("${trailing.slice(0, 60).trim()}").`,
      });
      return;
    }
    item["evidence_verified"] = true;
  };

  for (const p of (Array.isArray(report["procedures"]) ? report["procedures"] : []).filter(isRec)) {
    const code = s(p["cpt"] || p["hcpcs"]).toUpperCase();
    checkItem("Procedure", code || "uncoded", p);
  }
  for (const d of (Array.isArray(report["diagnoses"]) ? report["diagnoses"] : []).filter(isRec)) {
    const code = s(d["icd10_cm"]).toUpperCase();
    if (code) checkItem("Diagnosis", code, d);
  }
  return out;
}
// Paste right below verifyEvidenceQuotes():
export function checkStaleReasoningCodes(report: Rec): ReviewFinding[] {
  const out: ReviewFinding[] = [];
  const procs = (Array.isArray(report["procedures"]) ? report["procedures"] : []).filter(isRec);
  const emittedSet = new Set(
    procs.map((p) => s(p["cpt"] || p["hcpcs"]).toUpperCase()).filter(Boolean),
  );
  for (let i = 0; i < procs.length; i++) {
    const p = procs[i]!;
    const emitted = s(p["cpt"] || p["hcpcs"]).toUpperCase();
    if (!emitted) continue;
    const mentioned = s(p["reasoning"]).match(/\b\d{5}\b/g) ?? [];
    for (const found of mentioned) {
      if (found !== emitted && !emittedSet.has(found)) {
        out.push({
          severity: "error",
          area: "stale_text",
          code: emitted,
          message: `Line ${i + 1} (${emitted}) reasoning contains stale CPT reference ${found}.`,
          suggestion: `Regenerate line ${i + 1} reasoning so it matches emitted code ${emitted}.`,
        });
      }
    }
  }
  return out;
}
// ------------------------------------------------------------------ G2211 / Medicare visit complexity add-on
const PREVENTIVE_OTHER =
  /^(G0438|G0439|G0402|G0008|G0009|G0010|9047[1-4]|9046[01]|9039\d|9065\d|9066\d|9067\d|9068\d|9069\d|99381|99382|99383|99384|99385|99386|99387|99391|99392|99393|99394|99395|99396|99397)$/;

export function isTraditionalMedicare(
  payer: string | null | undefined,
  recordText: string,
): boolean {
  const p = payer ?? "";
  if (/advantage|part c|replacement|\bMA\b|\bHMO\b|managed/i.test(p)) return false;
  if (/medicare/i.test(p)) return true;
  if (p) return false;
  return /medicare part b/i.test(recordText) && !/advantage|part c/i.test(recordText);
}

export function checkG2211(
  report: Rec,
  payer: string | null | undefined,
  recordText: string,
  extracted: unknown,
): ReviewFinding[] {
  const out: ReviewFinding[] = [];
  const lines = claimLines(report);
  const g = lines.find((l) => l.code === "G2211");
  const em = lines.find((l) => isOfficeEm(l.code));
  const mdm =
    isRec(extracted) && isRec(extracted["mdm_inputs"]) ? (extracted["mdm_inputs"] as Rec) : null;
  const chronic =
    Array.isArray(mdm?.["problems"]) &&
    (mdm!["problems"] as unknown[]).some((p) => isRec(p) && /chronic/.test(s(p["type"])));
  const preventiveOther = lines.some((l) => PREVENTIVE_OTHER.test(l.code));
  if (g && !em)
    out.push({
      severity: "error",
      area: "g2211",
      code: "G2211",
      message:
        "G2211 is an add-on to an office/outpatient E/M (99202-99215) and no such E/M is on the claim.",
      suggestion: "Remove G2211 or add the E/M it belongs to.",
    });
  if (g && em && em.modifiers.includes("25") && !preventiveOther) {
    out.push({
      severity: "warning",
      area: "g2211",
      code: "G2211",
      message:
        "G2211 is on an E/M that carries modifier 25. Medicare pays G2211 with modifier 25 only when the other service is a preventive service, annual wellness visit or vaccine administration.",
      suggestion: "Remove G2211 here, or confirm the current-year CMS exception applies.",
    });
  }
  if (!g && em && isTraditionalMedicare(payer, recordText)) {
    if (em.modifiers.includes("25") && !preventiveOther)
      out.push({
        severity: "info",
        area: "g2211",
        code: "G2211",
        message:
          "G2211 was not suggested because the E/M carries modifier 25 with a non-preventive procedure.",
      });
    else if (chronic)
      out.push({
        severity: "info",
        area: "g2211",
        code: "G2211",
        message:
          "Medicare office E/M with a chronic condition managed: G2211 (visit complexity add-on) may be reportable when the practice is the continuing focal point of care.",
        suggestion:
          "Add G2211 only if the documentation supports an ongoing longitudinal relationship.",
      });
  }
  return out;
}

// ------------------------------------------------------------------ CLIA-waived tests / QW
export const QW_REQUIRED = new Set([
  "81002",
  "81003",
  "82270",
  "82274",
  "82947",
  "83036",
  "85018",
  "86308",
  "87426",
  "87428",
  "87804",
  "87807",
  "87880",
]);

export function checkClia(report: Rec, recordText: string): ReviewFinding[] {
  const out: ReviewFinding[] = [];
  const waivedMention =
    /clia[- ]waived|certificate of waiver|point[- ]of[- ]care|\bPOC\b|in[- ]office (test|analy)/i.test(
      recordText,
    );
  for (const l of claimLines(report)) {
    if (!QW_REQUIRED.has(l.code)) continue;
    const hasQw = l.modifiers.includes("QW");
    if (!hasQw && waivedMention)
      out.push({
        severity: "warning",
        area: "clia",
        code: l.code,
        message: `${l.code} is a CLIA-waived test and the note describes point-of-care / waived testing, but modifier QW is missing.`,
        suggestion: "Append QW if the practice holds a CLIA certificate of waiver.",
      });
    if (hasQw && !waivedMention)
      out.push({
        severity: "info",
        area: "clia",
        code: l.code,
        message: `${l.code} carries QW but the note does not mention waived/point-of-care testing.`,
        suggestion: "Confirm the test was run in-house under a certificate of waiver.",
      });
  }
  return out;
}

// ------------------------------------------------------------------ ECG component billing
export function checkEcg(report: Rec, recordText: string): ReviewFinding[] {
  const out: ReviewFinding[] = [];
  for (const l of claimLines(report)) {
    if (l.code === "93000" && FACILITY_POS.has(l.pos)) {
      out.push({
        severity: "warning",
        area: "ecg",
        code: l.code,
        message: `93000 (global ECG) is billed with a facility place of service (${l.pos}).`,
        suggestion:
          "In a facility the practice normally bills only the professional component 93010.",
      });
    }
    if (
      l.code === "93010" &&
      l.pos === "11" &&
      /tracing (was )?(obtained|performed|done)[^.\n]*(office|clinic)|(office|in-office) (ecg|ekg)/i.test(
        recordText,
      )
    ) {
      out.push({
        severity: "info",
        area: "ecg",
        code: l.code,
        message:
          "93010 (interpretation only) is billed in the office while the note says the tracing was obtained in the office.",
        suggestion:
          "If the practice also performed the tracing, 93000 (global) is the correct code.",
      });
    }
  }
  return out;
}

// ------------------------------------------------------------------ E/M + procedure with a global period
export function checkEmWithProcedure(
  lines: Array<{ code: string; modifiers: string[]; line?: number | null }>,
  globByCode: Map<string, string>,
): ReviewFinding[] {
  const out: ReviewFinding[] = [];
  const procs = lines.filter(
    (l) => !isAnyEm(l.code) && ["000", "010", "090"].includes(globByCode.get(l.code) ?? ""),
  );
  if (procs.length === 0) return out;
  const major = procs.find((l) => globByCode.get(l.code) === "090");
  for (const e of lines.filter((l) => isAnyEm(l.code))) {
    const m = e.modifiers;
    if (major && !m.some((x) => ["25", "57", "24"].includes(x))) {
      out.push({
        severity: "warning",
        area: "global",
        code: e.code,
        message: `${e.code} is billed with ${major.code} (90-day global) without modifier 57 (decision for surgery) or 25.`,
        suggestion:
          "Use 57 when the visit decided on the major procedure, 25 for a separate problem, 24 for an unrelated post-op visit.",
      });
    } else if (!major && !m.some((x) => ["25", "57", "24"].includes(x))) {
      out.push({
        severity: "warning",
        area: "global",
        code: e.code,
        message: `${e.code} is billed with ${procs[0]!.code} (${globByCode.get(procs[0]!.code)}-day global) without modifier 25.`,
        suggestion: "Append 25 only when the E/M is significant and separately identifiable.",
      });
    }
  }
  return out;
}

// ------------------------------------------------------------------ documentation quality + medication drift
type Q = PhysicianQuery;
const DIABETES = /^E(08|09|10|11|13)\./;
const NEG_HYPO =
  /\b(no|denies|without|negative for|no history of|no episodes? of|prevent\w*|recogni\w*|educat\w*|counsel\w*|reviewed|discussed)\b[^.\n]{0,40}hypoglyc/i;

function drugTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z ]/g, " ")
    .split(/\s+/)
    .filter(
      (t) => t.length >= 3 && !["insulin", "tablet", "capsule", "the", "and", "oral"].includes(t),
    );
}

export function scanDocQuality(recordText: string, dxCodes: string[]): Q[] {
  const out: Q[] = [];
  const lines = recordText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const add = (q: Q) => {
    if (!seen.has(q.topic)) {
      seen.add(q.topic);
      out.push(q);
    }
  };

  if (
    dxCodes.some((c) => DIABETES.test(c)) &&
    !dxCodes.some((c) => /^E1[0-3]\.64|^E16\./.test(c))
  ) {
    const l = lines.find((x) => /hypoglyc/i.test(x) && !NEG_HYPO.test(x));
    if (l)
      add({
        topic: "Hypoglycemia documented, not coded",
        question: `The note documents hypoglycemia ("${l.slice(0, 120)}"). Was this episode evaluated or managed at this encounter, or is it historical only?`,
        options: [
          "Addressed at this visit",
          "Historical only, not addressed today",
          "Other (please specify)",
          "Unable to determine",
        ],
        evidence: l,
      });
  }

  if (
    dxCodes.some((c) => /^M23\.2\d*$/i.test(c)) &&
    !/\b(old\s+tear|chronic\s+(?:menisc\w*\s+)?tear|degenerative\s+(?:menisc\w*\s+)?tear|derangement)\b/i.test(
      recordText,
    )
  ) {
    const meniscusLine = lines.find((x) => /menisc/i.test(x)) ?? "";
    add({
      topic: "Meniscal tear acuity/etiology clarification",
      question:
        "The record documents a meniscal tear without explicitly stating whether it is a current traumatic tear (S83.23-) or an old/degenerative tear (M23.2-). Please clarify the clinical characterization.",
      options: [
        "Current traumatic meniscal tear (active treatment)",
        "Old or degenerative meniscal tear",
        "Unable to determine",
      ],
      evidence: meniscusLine,
    });
  }

  if (
    /\bhospital\s+outpatient(?:\s+department)?\b/i.test(recordText) &&
    !/\b(on[- ]campus|off[- ]campus)\b/i.test(recordText)
  ) {
    const hospLine = lines.find((x) => /hospital\s+outpatient/i.test(x)) ?? "";
    add({
      topic: "Hospital outpatient campus status (POS 19 vs POS 22)",
      question:
        "The note states hospital outpatient department but does not specify on-campus (POS 22) vs off-campus (POS 19). Please confirm the service location.",
      options: [
        "On-campus hospital outpatient (POS 22)",
        "Off-campus hospital outpatient (POS 19)",
      ],
      evidence: hospLine,
    });
  }

  for (const l of lines) {
    if (/(\.{3}|…)/.test(l) && !/\b(etc|e\.g)\.{3}/i.test(l) && l.length < 400) {
      add({
        topic: `Unclear statement: ${l.replace(/\s+/g, " ").slice(0, 50)}`,
        question: `This line looks incomplete or contradictory: "${l.slice(0, 160)}". Please clarify what was ordered, prescribed or decided.`,
        options: [],
        evidence: l,
      });
    } else if (
      /\b(add|start|initiate|begin|prescribe|order)\b[^.\n]{0,40}\bdeferred\b|\bdeferred\b[^.\n]{0,20}\b(prior authorization|PA)\b/i.test(
        l,
      )
    ) {
      add({
        topic: `Order status unclear: ${l.replace(/\s+/g, " ").slice(0, 50)}`,
        question: `"${l.slice(0, 160)}" Was this medication/service ordered today or deferred to a later visit?`,
        options: ["Ordered today", "Deferred to a later visit", "Other (please specify)"],
        evidence: l,
      });
    }
  }

  const medStart = lines.findIndex((l) => /^medications?\b/i.test(l));
  if (medStart >= 0) {
    const meds: Array<{ line: string; tokens: string[] }> = [];
    for (let i = medStart + 1; i < lines.length; i++) {
      const l = lines[i]!;
      if (/^[A-Z][A-Z &/,\-()]{3,}$/.test(l)) break;
      const m =
        /^[-•*]?\s*([A-Za-z][A-Za-z\- ]{2,40}?)\s+\d+(?:\.\d+)?\s*(mg|mcg|g|units?|ml|%)\b/i.exec(
          l,
        );
      if (m) meds.push({ line: l, tokens: drugTokens(m[1]!) });
    }
    const findMed = (phrase: string) =>
      meds.find((m) => drugTokens(phrase).some((t) => m.tokens.includes(t)));
    const planLines = lines.slice(medStart);
    let n = 0;
    const flag = (topic: string, line: string, medLine: string, what: string) => {
      if (n >= 6) return;
      n++;
      add({
        topic,
        question: `The plan says "${line.slice(0, 140)}" but the medication list still shows "${medLine.slice(0, 100)}". ${what}`,
        options: [],
        evidence: line,
      });
    };
    for (const l of planLines) {
      let m =
        /\b(discontinue[d]?|stop(?:ped)?|d\/c)\s+(?:the\s+)?([A-Za-z][A-Za-z\- ]{2,30}?)(?=[.,;]|\s+(?:and|due|because|given)\b|$)/i.exec(
          l,
        );
      if (m) {
        const med = findMed(m[2]!);
        if (med && !/discontinu|stopp|stopped|self[- ]discontinued|held/i.test(med.line))
          flag(
            `Medication list: ${m[2]!.trim()} discontinued`,
            l,
            med.line,
            "Please update the medication list.",
          );
        continue;
      }
      m =
        /\b(increase|decrease|reduce|titrate|change)\s+([A-Za-z][A-Za-z\- ]{2,30}?)\s+(?:dose\s+)?from\s+(\d+(?:\.\d+)?)\s*(?:mg|mcg|units?|g|ml)?\s*(?:[a-z ]{0,14})?to\s+(\d+(?:\.\d+)?)/i.exec(
          l,
        );
      if (m) {
        const med = findMed(m[2]!);
        if (
          med &&
          new RegExp(`\\b${m[3]}\\b`).test(med.line) &&
          !new RegExp(`\\b${m[4]}\\b`).test(med.line)
        )
          flag(
            `Medication list: ${m[2]!.trim()} dose changed`,
            l,
            med.line,
            `Please update the list to the new dose (${m[4]}).`,
          );
        continue;
      }
      m =
        /\b(?:continue|reduce|decrease)\s+([A-Za-z][A-Za-z-]{3,})\b[^.\n]*?\breduce\s+to\s+(\d+(?:\.\d+)?)\s*(?:mg|mcg|units?|g)\b[^.\n]*?\b(once|twice|daily|bid|qd)\b/i.exec(
          l,
        );
      if (m) {
        const med = findMed(m[1]!);
        const newFreq = /once|daily|qd/i.test(m[3]!) ? "once" : "twice";
        const oldFreq = med
          ? /twice|bid|two times/i.test(med.line)
            ? "twice"
            : /once|daily|qd/i.test(med.line)
              ? "once"
              : ""
          : "";
        if (med && oldFreq && oldFreq !== newFreq)
          flag(
            `Medication list: ${m[1]} frequency changed`,
            l,
            med.line,
            "Please update the list to the new frequency.",
          );
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ top-level review
export type ReviewInput = {
  report: Rec;
  recordText: string;
  payer?: string | null;
  extracted?: unknown;
  priorFindings?: Array<{ severity: string; area?: string; message: string }>;
  extraFindings?: ReviewFinding[];
};

const BLOCKING_AREAS = new Set([
  "dx_guard",
  "modifier",
  "pointer",
  "clia",
  "g2211",
  "ecg",
  "global",
  "missed_charge",
  "em_level",
  "excludes1",
  "context",
  "addon",
  "evidence",
]);

function emHoldEvaluation(
  a: ReviewInput,
): { finding: ReviewFinding; query: PhysicianQuery } | null {
  const h = emHeldByProviderStatement(
    a.report,
    a.extracted,
    a.recordText,
    isTraditionalMedicare(a.payer, a.recordText),
  );
  if (!h) return null;
  const msg = `${h.code} was preserved (physician documentation wins): provider explicitly documented "${h.stated}" complexity MDM, while structured grid elements reached ${h.computed}.`;
  return {
    finding: {
      severity: "warning",
      area: "em_level",
      code: h.code,
      message: msg,
      suggestion:
        "Confirm documented complexity elements or respond to the physician query before final billing.",
    },
    query: {
      topic: `E/M Complexity Clarification (${h.code})`,
      question: `Physician note documents "${h.stated}" complexity MDM supporting ${h.code}, whereas extracted problem/data/risk elements computed to ${h.computed}. Please confirm the clinical rationale for ${h.stated} complexity MDM or select the appropriate E/M level.`,
      options: [
        `Confirm ${h.code} (${h.stated} complexity MDM supported by clinical judgment/risk)`,
        `Downcode to computed ${h.computed} MDM level`,
        "Unable to determine",
      ],
      evidence: `Documented MDM: ${h.stated}; Computed MDM: ${h.computed}`,
    },
  };
}

export function reviewClaim(a: ReviewInput): ClaimReview {
  const dx = (Array.isArray(a.report["diagnoses"]) ? a.report["diagnoses"] : [])
    .filter(isRec)
    .map((d) => s(d["icd10_cm"]).toUpperCase())
    .filter(Boolean);
  const lines = claimLines(a.report);
  const billed: Billed[] = lines.map((l) => ({ code: l.code, modifiers: l.modifiers }));
  const emHold = emHoldEvaluation(a);
  const rawMdm =
    isRec(a.extracted) && isRec(a.extracted["mdm_inputs"])
      ? (a.extracted["mdm_inputs"] as Parameters<typeof sanitizeMdmInputs>[0])
      : null;
  const mdmWarnings: ReviewFinding[] = a.recordText
    ? sanitizeMdmInputs(rawMdm, a.recordText).warnings.map((w) => ({
        severity: w.severity,
        area: "em_level",
        message: w.message,
        ...(w.suggestion ? { suggestion: w.suggestion } : {}),
      }))
    : [];

  const findings: ReviewFinding[] = [
    ...checkPointers(a.report),
    ...checkDxCoverage(a.report),
    ...verifyEvidenceQuotes(a.report, a.recordText),
    ...checkStaleReasoningCodes(a.report),
    ...(emHold ? [emHold.finding] : []),
    ...mdmWarnings,
    ...checkG2211(a.report, a.payer, a.recordText, a.extracted),
    ...checkClia(a.report, a.recordText),
    ...checkEcg(a.report, a.recordText),
    ...(a.extraFindings ?? []),
  ];
  const missed = scanMissedCharges(a.recordText, billed);
  for (const m of missed)
    findings.push({
      severity: "warning",
      area: "missed_charge",
      code: m.code,
      message: m.message,
      suggestion: m.suggestion,
    });
  const queries: Q[] = [
    ...(emHold ? [emHold.query] : []),
    ...missed.map((m) => ({
      topic: `Possible missed charge ${m.code}`,
      question: `${m.message} ${m.suggestion}`,
      options: [] as string[],
    })),
    ...scanDocQuality(a.recordText, dx),
  ];

  const prior = a.priorFindings ?? [];
  const reasons: string[] = [];
  for (const f of prior)
    if (f.severity === "error") reasons.push(`Error: ${f.message}`.slice(0, 220));
  for (const f of prior)
    if (f.severity === "warning" && f.area && BLOCKING_AREAS.has(f.area))
      reasons.push(`Check: ${f.message}`.slice(0, 220));
  for (const f of findings)
    if (f.severity === "error" || (f.severity === "warning" && BLOCKING_AREAS.has(f.area)))
      reasons.push(`${f.severity === "error" ? "Error" : "Check"}: ${f.message}`.slice(0, 220));
  const unique = [...new Set(reasons)];
  return {
    verdict: unique.length ? "FIX_FIRST" : "READY_TO_BILL",
    reasons: unique.slice(0, 25),
    findings,
    queries,
  };
}

// ------------------------------------------------------------------ Law 3: Physician Documentation Wins (Never Silent Downcode)
const LEVEL_RANK: Record<string, number> = { straightforward: 0, low: 1, moderate: 2, high: 3 };
export function statedMdmLevel(text: string): string | null {
  const m =
    /(?:medical\s+decision[- ]making|\bMDM\b)[^.]{0,60}?\b(straightforward|low|moderate|high)(?:\s+complexity)?\b/i.exec(
      text,
    );
  return m ? m[1]!.toLowerCase() : null;
}
export function stampDocumentedMdm<T>(extracted: T, recordText: string): T {
  const lvl = statedMdmLevel(recordText);
  if (!lvl || !isRec(extracted)) return extracted;
  const m = isRec(extracted["mdm_inputs"]) ? (extracted["mdm_inputs"] as Rec) : {};
  return { ...extracted, mdm_inputs: { ...m, documented_level: lvl } } as T;
}
function codeLevel(code: string): string | null {
  if (/^9922[1-3]$/.test(code)) return ["low", "moderate", "high"][Number(code[4]) - 1]!;
  if (/^9923[1-3]$/.test(code)) return ["low", "moderate", "high"][Number(code[4]) - 1]!;
  const o = /^992(0|1)([2-5])$/.exec(code);
  return o ? ["straightforward", "low", "moderate", "high"][Number(o[2]) - 2]! : null;
}
export function emHeldByProviderStatement(
  report: Rec,
  extracted: unknown,
  recordText: string,
  medicare?: boolean,
): { code: string; stated: string; computed: string } | null {
  // Elements-only: a provider-stated level must not lift the computed level, or the hold could never trigger.
  const r = computeReportEm(report, extracted, medicare, "", { elementsOnly: true });
  if (!r || r.audit.status !== "upcoded") return null;
  const mi =
    isRec(extracted) && isRec(extracted["mdm_inputs"]) ? (extracted["mdm_inputs"] as Rec) : {};
  const stated =
    statedMdmLevel(recordText) ??
    (typeof mi["documented_level"] === "string" ? (mi["documented_level"] as string) : null);
  const lvl = codeLevel(r.reportedCode);
  if (!stated || !lvl || LEVEL_RANK[stated]! < LEVEL_RANK[lvl]!) return null;
  return { code: r.reportedCode, stated, computed: r.em.recommended.code };
}

function rewriteReasoningForCode(
  reasoning: string,
  oldCode: string,
  newCode: string,
  reasonText: string,
): string {
  const raw = String(reasoning || "").trim();
  if (!raw) return reasonText;
  let cleaned = raw
    .replace(new RegExp(`\\b${oldCode}(?:-\\d{2})?\\b`, "g"), newCode)
    .replace(/\b99(2(0[2-5]|1[1-5]|2[1-3]|3[1-3]|8[1-5]))\b/g, newCode);
  if (/^9920[2-5]$/.test(newCode)) {
    cleaned = cleaned.replace(/\bestablished\s+patient\b/gi, "new patient");
  } else if (/^9921[2-5]$/.test(newCode)) {
    cleaned = cleaned.replace(/\bnew\s+patient\b/gi, "established patient");
  }
  return `${cleaned} ${reasonText}`.trim();
}

export function autoCorrectEm(
  report: Rec,
  extracted: unknown,
  medicare?: boolean,
  recordText = "",
): { report: Rec; change: { from: string; to: string; reason: string } | null } {
  if (recordText && emHeldByProviderStatement(report, extracted, recordText, medicare)) {
    return { report, change: null };
  }
  const r = computeReportEm(report, extracted, medicare, recordText);
  if (!r) return { report, change: null };

  const mi =
    isRec(extracted) && isRec(extracted["mdm_inputs"]) ? (extracted["mdm_inputs"] as Rec) : {};
  const stated =
    statedMdmLevel(recordText) ??
    (typeof mi["documented_level"] === "string" ? (mi["documented_level"] as string) : null);
  const shouldAlignUp = r.audit.status === "undercoded" && !!stated;
  const isCategoryMismatch = r.audit.status === "category_mismatch";

  if (r.audit.status !== "upcoded" && !shouldAlignUp && !isCategoryMismatch)
    return { report, change: null };
  const to = r.em.recommended.code;
  if (to === r.reportedCode) return { report, change: null };

  const procs = (Array.isArray(report["procedures"]) ? report["procedures"] : []) as unknown[];
  const reasonText = isCategoryMismatch
    ? `Aligned E/M category from ${r.reportedCode} to ${to} (${r.em.category} documented in record).`
    : shouldAlignUp
      ? `Aligned from ${r.reportedCode} to ${to} to match explicit provider-documented ${stated} complexity MDM.`
      : `Auto-corrected from ${r.reportedCode} to ${to}: ${r.audit.message}`;

  const next = procs.map((p, i) => {
    if (i !== r.lineIndex || !isRec(p)) return p;
    const field = s(p["cpt"]) ? "cpt" : "hcpcs";
    return {
      ...p,
      [field]: to,
      description: undefined,
      reasoning: rewriteReasoningForCode(s(p["reasoning"]), r.reportedCode, to, reasonText),
      auto_corrected_from: r.reportedCode,
    };
  });
  return {
    report: { ...report, procedures: next },
    change: { from: r.reportedCode, to, reason: reasonText },
  };
}

// ------------------------------------------------------------------ clean the AI validation block
const CPT_IN_TEXT = /\b(\d{4}[0-9FTU]|[A-V]\d{4})\b/g;
const ICD_IN_TEXT = /\b([A-TV-Z]\d{2}(?:\.[A-Z0-9]{1,4})?)\b/g;

const VALID_POS = new Set([
  "02",
  "03",
  "04",
  "05",
  "06",
  "07",
  "08",
  "09",
  "10",
  "11",
  "12",
  "13",
  "14",
  "15",
  "16",
  "17",
  "18",
  "19",
  "20",
  "21",
  "22",
  "23",
  "24",
  "25",
  "26",
  "27",
  "31",
  "32",
  "33",
  "34",
  "41",
  "42",
  "49",
  "50",
  "51",
  "52",
  "53",
  "54",
  "55",
  "56",
  "57",
  "58",
  "60",
  "61",
  "62",
  "65",
  "71",
  "72",
  "81",
  "99",
]);
const POS_TEXT = /place of service|\bPOS\b/i;
const PHANTOM_PRIMARY_RE = /primary(?:\s+diagnosis)?\s+is\s+#(\d+)/i;

export function posIsConsistent(report: Rec, recordText: string): boolean {
  const lines = claimLines(report);
  if (!lines.length || !recordText) return false;
  return lines.every(
    (l) =>
      l.pos &&
      VALID_POS.has(l.pos.padStart(2, "0")) &&
      new RegExp(`(place of service|\\bPOS\\b)[^\\n]{0,40}?\\b0?${Number(l.pos)}\\b`, "i").test(
        recordText,
      ),
  );
}

export function sanitizeValidation(
  validation: unknown,
  report: Rec,
  recordText = "",
): { validation: Rec; removed: number } {
  if (!isRec(validation)) return { validation: {}, removed: 0 };
  const present = new Set<string>();
  const dxPresent = new Set<string>();
  const dxList = (Array.isArray(report["diagnoses"]) ? report["diagnoses"] : []).filter(isRec);
  const primaryOneBased =
    Math.min(
      Math.max(0, Number(report["primary_diagnosis_index"] ?? 0) || 0),
      Math.max(0, dxList.length - 1),
    ) + 1;

  for (const l of claimLines(report)) {
    present.add(l.code);
    l.modifiers.forEach((m) => present.add(m));
  }
  for (const d of dxList) dxPresent.add(s(d["icd10_cm"]).toUpperCase());

  const absentIn = (t: string) => {
    const missingCpt = [...t.matchAll(CPT_IN_TEXT)]
      .map((m) => m[1]!.toUpperCase())
      .some((c) => !present.has(c));
    const missingIcd = [...t.matchAll(ICD_IN_TEXT)]
      .map((m) => m[1]!.toUpperCase())
      .some((c) => !dxPresent.has(c));
    return missingCpt || missingIcd;
  };
  const isPhantomPrimary = (t: string) => {
    const m = PHANTOM_PRIMARY_RE.exec(t);
    if (!m) return false;
    const claimed = Number(m[1]);
    return claimed > dxList.length || claimed !== primaryOneBased;
  };

  let removed = 0;
  const v: Rec = { ...validation };
  const posOk = posIsConsistent(report, recordText);
  const posGeneric = (txt: string) => POS_TEXT.test(txt) && /verify|confirm|appropriate/i.test(txt);

  if (Array.isArray(v["code_reviews"])) {
    v["code_reviews"] = (v["code_reviews"] as unknown[]).filter((c) => {
      if (!isRec(c)) return true;
      const code = s(c["code"]).toUpperCase();
      const type = s(c["code_type"]).toUpperCase();
      const gone =
        type === "ICD10"
          ? !dxPresent.has(code)
          : /^(CPT|HCPCS|MODIFIER)$/.test(type)
            ? !present.has(code)
            : false;
      if (gone) removed++;
      return !gone;
    });
  }
  if (Array.isArray(v["guideline_checks"])) {
    v["guideline_checks"] = (v["guideline_checks"] as unknown[]).map((g) => {
      if (!isRec(g)) return g;
      const blob = `${s(g["detail"])} ${s(g["fix"])}`;
      if (isPhantomPrimary(blob)) {
        removed++;
        return {
          ...g,
          status: "PASS",
          detail: `Primary diagnosis is #${primaryOneBased} (verified within bounds).`,
        };
      }
      if (posOk && s(g["status"]).toUpperCase() === "FAIL" && posGeneric(JSON.stringify(g))) {
        removed++;
        return {
          ...g,
          status: "PASS",
          detail: `${s(g["detail"])} (POS is a valid CMS code and matches the record)`,
        };
      }
      if (s(g["status"]).toUpperCase() === "FAIL" && absentIn(blob)) {
        removed++;
        return {
          ...g,
          status: "FIXED",
          detail: `${s(g["detail"])} (already corrected in the final report)`,
        };
      }
      return g;
    });
  }
  if (Array.isArray(v["denial_risks"])) {
    v["denial_risks"] = (v["denial_risks"] as unknown[]).filter((d) => {
      const blob = isRec(d) ? `${s(d["risk"])} ${s(d["prevention"])}` : "";
      const gone = isRec(d) && (absentIn(blob) || isPhantomPrimary(blob));
      if (gone) removed++;
      return !gone;
    });
  }
  if (Array.isArray(v["required_changes"])) {
    v["required_changes"] = (v["required_changes"] as unknown[]).filter((t) => {
      const gone =
        typeof t === "string" && (absentIn(t) || isPhantomPrimary(t) || (posOk && posGeneric(t)));
      if (gone) removed++;
      return !gone;
    });
  }

  const stillBad =
    (Array.isArray(v["code_reviews"]) &&
      (v["code_reviews"] as unknown[]).some(
        (c) => isRec(c) && /NOT_BILLABLE|INVALID|REJECT/i.test(s(c["verdict"])),
      )) ||
    (Array.isArray(v["guideline_checks"]) &&
      (v["guideline_checks"] as unknown[]).some(
        (g) => isRec(g) && s(g["status"]).toUpperCase() === "FAIL",
      ));
  v["overall"] = stillBad ? "FIX_REQUIRED" : "VALIDATED";
  return { validation: v, removed };
}

// ------------------------------------------------------------------ write the review back into the stored report
export const EM_GAP =
  /(lacks?|missing|no)\b[^.]{0,40}\b(E\/?M|evaluation and management)|E\/?M (documentation|visit|service)[^.]{0,30}(missing|absent|not documented)/i;

export function finalizeReport(
  report: Rec,
  validation: unknown,
  review: Pick<ClaimReview, "verdict" | "reasons">,
  recordText = "",
): Rec {
  const san = sanitizeValidation(validation, report, recordText);
  const hasEm = claimLines(report).some((l) => isAnyEm(l.code));
  let gapsDropped = 0;
  if (!hasEm && Array.isArray(report["documentation_gaps"])) {
    const keep = (report["documentation_gaps"] as unknown[]).filter(
      (g) => !(isRec(g) && EM_GAP.test(`${s(g["area"])} ${s(g["description"])}`)),
    );
    gapsDropped = (report["documentation_gaps"] as unknown[]).length - keep.length;
    report = { ...report, documentation_gaps: keep };
  }
  san.removed += gapsDropped;
  const fr = isRec(report["final_recommendation"]) ? (report["final_recommendation"] as Rec) : {};
  const aiStatement = s(fr["statement"]);
  const aiMissing = Array.isArray(fr["missing_items"])
    ? (fr["missing_items"] as unknown[]).map(s)
    : [];
  const verdict = review.verdict;
  const aiChecks =
    isRec(report["scrubbing"]) && Array.isArray((report["scrubbing"] as Rec)["checks"])
      ? ((report["scrubbing"] as Rec)["checks"] as unknown[])
      : [];
  const detChecks = review.reasons.map((r) => ({
    check: "Deterministic claim review",
    category: "Claim Scrubbing",
    status: r.startsWith("Error") ? "ERROR" : "WARNING",
    detail: r.replace(/^(Error|Check): /, ""),
    fix: "See the physician queries and the claim review block.",
  }));
  const scrubbing = {
    ...(isRec(report["scrubbing"]) ? (report["scrubbing"] as Rec) : {}),
    checks: [
      ...detChecks,
      ...aiChecks.filter((c) => !(isRec(c) && s(c["check"]) === "Deterministic claim review")),
    ],
  };
  return {
    ...report,
    scrubbing,
    compliance_validation: {
      ...san.validation,
      ...(verdict === "FIX_FIRST" ? { overall: "FIX_REQUIRED" } : {}),
      ...(san.removed ? { stale_items_removed: san.removed } : {}),
    },
    final_recommendation: {
      ...fr,
      verdict:
        verdict === "READY_TO_BILL" && s(fr["verdict"]) === "CANNOT_CODE_SAFELY"
          ? "CANNOT_CODE_SAFELY"
          : verdict,
      statement:
        verdict === "READY_TO_BILL"
          ? aiStatement
          : `Review needed before billing (${review.reasons.length} item${review.reasons.length === 1 ? "" : "s"} found by the deterministic checks). ${aiStatement}`.trim(),
      missing_items: [...new Set([...aiMissing, ...review.reasons])].slice(0, 30),
      ai_verdict: s(fr["verdict"]) || null,
    },
  };
}
