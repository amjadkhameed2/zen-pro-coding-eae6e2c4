// src/lib/rcm/rcm-checks.ts
// Pure deterministic RCM checks that run on a finished coding report:
// Excludes1, add-on dependency, E/M level audit (MDM / time), clinical-context conflicts.
import { findExcludes1Conflicts, type Excludes1Rule, BUILTIN_EXCLUDES1 } from "./icd10-excludes";
import { checkDxGuards } from "./dx-guards";
import { checkAddOnCodes, type AddOnRule } from "./addon-codes";
import {
  computeEmLevel,
  auditReportedEm,
  categoryOfCode,
  E_M_CODES_BY_CATEGORY,
  type EmResult,
  type EmCategory,
  type MdmLevel,
  type Problem,
  type DataInput,
  type RiskInput,
} from "./em-mdm";

export type RcmFinding = {
  severity: "error" | "warning" | "info";
  area: "excludes1" | "addon" | "em_level" | "context" | "dx_guard";
  line?: number | null;
  code?: string;
  message: string;
  suggestion?: string;
};

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const s = (v: unknown) => (v == null ? "" : String(v).trim());

export type MdmInputs = {
  em_category?: EmCategory | null;
  problems?: Problem[];
  data?: DataInput;
  risk?: RiskInput;
  total_time_minutes?: number | null;
  separately_reported_minutes?: number | null;
  documented_level?: MdmLevel | null;
};

const tokens = (t: string) =>
  new Set(
    t
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3),
  );

const RANK: Record<string, number> = { straightforward: 0, low: 1, moderate: 2, high: 3 };

function heldByStatement(code: string, stated: string): boolean {
  const lvl = /^992[23][1-3]$/.test(code)
    ? ["low", "moderate", "high"][Number(code[4]) - 1]
    : /^992(0|1)[2-5]$/.test(code)
      ? ["straightforward", "low", "moderate", "high"][Number(code[4]) - 2]
      : null;
  return !!lvl && RANK[stated]! >= RANK[lvl]!;
}

/** Extracts explicit MDM complexity keyword ("straightforward" | "low" | "moderate" | "high") from clinical text. */
export function extractExplicitMdmKeyword(recordText: string): MdmLevel | null {
  const norm = recordText.toLowerCase().replace(/\s+/g, " ");
  const m =
    /(?:medical\s+decision[- ]making|\bmdm\b)[^.]{0,60}?\b(straightforward|low|moderate|high)(?:\s+complexity)?\b/i.exec(
      norm,
    ) ?? /\b(straightforward|low|moderate|high)\s+complexity(?:\s+mdm)?\b/i.exec(norm);
  return m ? (m[1]!.toLowerCase() as MdmLevel) : null;
}

/** First-pass E/M resolver: maps explicit MDM keyword + category/POS directly to the target CPT code. */
export function resolveFirstPassEmFromText(args: {
  recordText: string;
  extracted?: unknown;
  fallbackCode?: string;
  placeOfService?: string;
}): { code: string; category: EmCategory; mdm: MdmLevel } | null {
  const explicitMdm = extractExplicitMdmKeyword(args.recordText);
  if (!explicitMdm) return null;

  let category = inferEmCategoryFromText(args.recordText, args.extracted, args.fallbackCode);
  if (!category) {
    const pos = s(args.placeOfService).replace(/\D/g, "");
    if (pos === "21") category = "hospital_initial";
    else if (pos === "23") category = "ed";
    else category = "office_established";
  }

  // Single source of truth for E/M codes (includes consult_office + nursing facility categories).
  const mapByCategory: Record<EmCategory, Record<MdmLevel, string>> = E_M_CODES_BY_CATEGORY;

  const table = mapByCategory[category];
  if (!table) return null;
  return { code: table[explicitMdm], category, mdm: explicitMdm };
}

/** Minutes inside the documented total time that belong to separately billed services ("42 minutes, including 8 minutes for cryotherapy"). */
export function carveMinutesFromProcedures(procs: Rec[]): number | null {
  for (const p of procs) {
    const m = /\bincluding\s+(\d{1,3})\s*min(?:ute)?s?\s+(?:for|of|spent|on)\b/i.exec(
      `${s(p["evidence_quote"])} ${s(p["reasoning"])}`,
    );
    if (m) return Number(m[1]);
  }
  return null;
}

/** Persistent E/M category detector from clinical text & extracted metadata so New vs Established never regresses. */
export function inferEmCategoryFromText(
  recordText: string,
  extracted: unknown,
  fallbackCode?: string,
): EmCategory | null {
  const norm = recordText.toLowerCase().replace(/\s+/g, " ");
  const mdm =
    isRec(extracted) && isRec(extracted["mdm_inputs"])
      ? (extracted["mdm_inputs"] as MdmInputs)
      : null;

  if (/\b(emergency\s+department|ed\s+visit|er\s+visit)\b/.test(norm)) return "ed";
  if (/\b(initial\s+hospital|admitted\s+to\s+inpatient|inpatient\s+admission)\b/.test(norm))
    return "hospital_initial";
  if (/\b(subsequent\s+hospital|hospital\s+progress\s+note)\b/.test(norm))
    return "hospital_subsequent";
  if (/\b(new\s+patient|new\s+to\s+this\s+(?:practice|clinic|urgent\s+care|office))\b/.test(norm))
    return "office_new";
  if (/\b(established\s+patient|follow[- ]up\s+visit|return\s+visit)\b/.test(norm))
    return "office_established";

  if (mdm?.em_category) return mdm.em_category;
  return fallbackCode ? categoryOfCode(fallbackCode) : null;
}

const EXACERBATION_EVIDENCE_RE =
  /\b(exacerbat\w*|flare[- ]?up|acute\s+worsening|decompensat\w*)\b/i;
const UNCERTAIN_PROGNOSIS_RE =
  /\b(uncertain\s+prognosis|prognosis\s+(?:is\s+)?uncertain|differential\s+diagnosis\s+includes\s+(?:malignancy|cancer|sepsis)|high\s+risk\s+of\s+morbidity)\b/i;
const ACTIVE_RX_MANAGEMENT_RE =
  /\b(?:(?:start(?:ed|ing)?|initiat\w*|prescrib\w*|increas\w*|decreas\w*|titrat\w*|adjust\w*|chang\w*|switch\w*|discontinu\w*|stop(?:ped|ping)?|hold(?:ing)?|taper\w*)\s+(?:the\s+)?(?:dose|dosage|med(?:ication)?s?|rx|prescription|insulin|metformin|statin|drug|therapy|[a-z]+\s+\d+\s*(?:mg|mcg|units?|ml))|(?:dose|dosage|med(?:ication)?s?|rx|prescription)\s+(?:was\s+)?(?:start(?:ed)?|initiat\w*|increas\w*|decreas\w*|titrat\w*|adjust\w*|chang\w*|switch\w*|discontinu\w*|stopped|held|taper\w*)|new\s+rx|sent\s+(?:rx|prescription))\b/i;

export function sanitizeMdmInputs(
  mdm: MdmInputs | null,
  recordText: string,
): { mdm: MdmInputs | null; warnings: RcmFinding[] } {
  if (!mdm || !recordText.trim()) return { mdm, warnings: [] };
  const warnings: RcmFinding[] = [];
  const norm = recordText.toLowerCase().replace(/\s+/g, " ");

  const problems = Array.isArray(mdm.problems)
    ? mdm.problems.map((p) => {
        if (
          (p.type === "chronic_exacerbation" || p.type === "chronic_severe_exacerbation") &&
          !EXACERBATION_EVIDENCE_RE.test(norm)
        ) {
          warnings.push({
            severity: "warning",
            area: "em_level",
            message: `MDM problem "${p.label || p.type}" was tagged as chronic exacerbation, but the record does not document an exacerbation/flare.`,
            suggestion:
              "Use stable chronic or documented problem status only; do not invent an exacerbation.",
          });
          return { ...p, type: "stable_chronic" as const };
        }
        if (
          p.type === "undiagnosed_new_uncertain_prognosis" &&
          !UNCERTAIN_PROGNOSIS_RE.test(norm)
        ) {
          warnings.push({
            severity: "warning",
            area: "em_level",
            message: `MDM problem "${p.label || p.type}" was tagged as undiagnosed new problem with uncertain prognosis, which is not supported by the record.`,
            suggestion: "Classify the symptom/problem strictly from documented severity.",
          });
          return { ...p, type: "acute_uncomplicated" as const };
        }
        return p;
      })
    : [];

  const risk = mdm.risk ? { ...mdm.risk } : {};
  if (risk.prescription_drug_management && !ACTIVE_RX_MANAGEMENT_RE.test(norm)) {
    risk.prescription_drug_management = false;
    warnings.push({
      severity: "warning",
      area: "em_level",
      message:
        "Prescription drug management risk was flagged without a documented prescription management decision (start, stop, or dose adjustment).",
      suggestion:
        "Confirm active medication management decision rather than passive medication listing.",
    });
  }

  return { mdm: { ...mdm, problems, risk }, warnings };
}

/** Deterministic E/M level for a finished report (honors explicit documented MDM complexity on first pass). */
export function computeReportEm(
  report: Rec,
  extracted: unknown,
  medicare?: boolean,
  recordText = "",
  opts: { elementsOnly?: boolean } = {},
): {
  em: EmResult;
  audit: ReturnType<typeof auditReportedEm>;
  reportedCode: string;
  lineIndex: number;
} | null {
  const procs = (Array.isArray(report["procedures"]) ? report["procedures"] : []).filter(isRec);
  const rawMdm =
    isRec(extracted) && isRec(extracted["mdm_inputs"])
      ? (extracted["mdm_inputs"] as MdmInputs)
      : null;
  const mdm = recordText ? sanitizeMdmInputs(rawMdm, recordText).mdm : rawMdm;
  const lineIndex = procs.findIndex((p) => categoryOfCode(s(p["cpt"] || p["hcpcs"]).toUpperCase()));
  if (lineIndex < 0) return null;

  const reportedCode = s(procs[lineIndex]!["cpt"] || procs[lineIndex]!["hcpcs"]).toUpperCase();
  const explicitKeyword = recordText ? extractExplicitMdmKeyword(recordText) : null;
  // elementsOnly: count the MDM elements WITHOUT letting a provider-stated level lift the result,
  // so callers can tell when the documented level is higher than what the elements support.
  const effectiveDocLevel = opts.elementsOnly
    ? null
    : (explicitKeyword ?? mdm?.documented_level ?? null);

  if (!mdm && !effectiveDocLevel) return null;

  const category = recordText
    ? inferEmCategoryFromText(recordText, extracted, reportedCode)
    : ((mdm?.em_category as EmCategory | null) ?? categoryOfCode(reportedCode));
  if (!category) return null;

  const em = computeEmLevel({
    category,
    problems: mdm?.problems ?? [],
    data: mdm?.data ?? {},
    risk: mdm?.risk ?? {},
    total_time_minutes: mdm?.total_time_minutes ?? null,
    separately_reported_minutes:
      mdm?.separately_reported_minutes ?? carveMinutesFromProcedures(procs),
    documented_mdm_level: effectiveDocLevel,
    ...(medicare ? { medicare: true } : {}),
  });

  // If explicit documented MDM keyword is stated (e.g. "moderate complexity"), enforce it as the recommended level
  if (effectiveDocLevel) {
    const direct = resolveFirstPassEmFromText({
      recordText: recordText || `${effectiveDocLevel} complexity`,
      extracted,
      fallbackCode: reportedCode,
      placeOfService: s(procs[lineIndex]!["place_of_service"]),
    });
    if (direct && RANK[effectiveDocLevel]! > RANK[em.mdm.level]!) {
      em.mdm.level = effectiveDocLevel;
      em.mdm.code = direct.code;
      em.recommended.code = direct.code;
      em.recommended.basis = "MDM";
    }
  }

  return { em, audit: auditReportedEm(reportedCode, em), reportedCode, lineIndex };
}

export function runRcmRules(args: {
  report: Rec;
  extracted?: unknown;
  excludes1?: Excludes1Rule[];
  addons?: AddOnRule[];
  medicare?: boolean;
  recordText?: string;
}): {
  findings: RcmFinding[];
  em: EmResult | null;
  emAudit: ReturnType<typeof auditReportedEm> | null;
} {
  const findings: RcmFinding[] = [];
  const report = args.report;
  const dx = (Array.isArray(report["diagnoses"]) ? report["diagnoses"] : []).filter(isRec);
  const procs = (Array.isArray(report["procedures"]) ? report["procedures"] : []).filter(isRec);

  // 1. Excludes1
  for (const c of findExcludes1Conflicts(
    dx.map((d) => s(d["icd10_cm"])).filter(Boolean),
    args.excludes1 ?? BUILTIN_EXCLUDES1,
  ))
    findings.push({
      severity: "error",
      area: "excludes1",
      code: `${c.a} / ${c.b}`,
      message: c.message,
      suggestion:
        "Query the provider whether the conditions are unrelated, otherwise report only the supported one.",
    });

  // 1b. Known high-frequency ICD-10 mistakes
  const billingContext = isRec(report["billing_context"]) ? report["billing_context"] : {};
  const inpatient =
    billingContext["billing_entity_type"] === "hospital_inpatient_facility" ||
    procs.some((p) => /^21$/.test(s(p["place_of_service"]).replace(/\D/g, ""))) ||
    /\b(?:acute[- ]care\s+)?inpatient\s+(?:hospital|facility|claim|admission|setting)\b|\bhospitalized\b|\badmitted (?:to (?:the )?hospital|as an inpatient)\b/i.test(
      args.recordText ?? "",
    );
  for (const g of checkDxGuards(
    dx
      .map((d) => ({
        code: s(d["icd10_cm"]),
        quote: s(d["evidence_quote"]),
        text: `${s(d["evidence_quote"])} ${s(d["reasoning"])}`,
      }))
      .filter((d) => d.code),
    { inpatient, recordText: args.recordText ?? "" },
  ))
    findings.push({
      severity: g.severity,
      area: "dx_guard",
      code: g.code,
      message: g.message,
      suggestion: g.suggestion,
    });

  // 2. Add-on dependency
  const lines = procs
    .map((p) => ({
      line: typeof p["line_number"] === "number" ? (p["line_number"] as number) : null,
      code: s(p["cpt"] || p["hcpcs"]).toUpperCase(),
      description: s(p["description"]),
      modifiers: (Array.isArray(p["modifiers"]) ? p["modifiers"] : [])
        .map((m) => s(isRec(m) ? m["code"] : m).toUpperCase())
        .filter(Boolean),
    }))
    .filter((l) => l.code);
  for (const f of checkAddOnCodes(lines, args.addons ?? []))
    findings.push({
      severity: f.severity,
      area: "addon",
      line: f.line ?? null,
      code: f.code,
      message: f.message,
      ...(f.primaries
        ? { suggestion: `Add one of ${f.primaries.join(", ")} or remove ${f.code}.` }
        : {}),
    });

  // 3. E/M level audit from structured MDM inputs + explicit documented MDM level
  let em: EmResult | null = null;
  let emAudit: ReturnType<typeof auditReportedEm> | null = null;
  const rawMdm =
    isRec(args.extracted) && isRec(args.extracted["mdm_inputs"])
      ? (args.extracted["mdm_inputs"] as MdmInputs)
      : null;
  const sanitizedMdm = args.recordText
    ? sanitizeMdmInputs(rawMdm, args.recordText)
    : { mdm: rawMdm, warnings: [] };
  const mdm = sanitizedMdm.mdm;
  for (const w of sanitizedMdm.warnings) findings.push(w);
  const reportedEm = lines.find((l) => categoryOfCode(l.code));
  const explicitKeyword = args.recordText ? extractExplicitMdmKeyword(args.recordText) : null;
  const effectiveDocLevel = explicitKeyword ?? mdm?.documented_level ?? null;

  if ((mdm || effectiveDocLevel) && reportedEm) {
    const computed = computeReportEm(report, args.extracted, args.medicare, args.recordText ?? "");
    if (computed) {
      em = computed.em;
      emAudit = computed.audit;
      const docLevel = effectiveDocLevel ?? "";
      // Compare against the elements-only result: the documented level must not be able to hide its own mismatch.
      const elementsOnly = docLevel
        ? computeReportEm(report, args.extracted, args.medicare, args.recordText ?? "", {
            elementsOnly: true,
          })
        : null;
      const held =
        !!elementsOnly &&
        elementsOnly.audit.status === "upcoded" &&
        /^(moderate|high)$/.test(docLevel) &&
        heldByStatement(reportedEm.code, docLevel);
      if (held)
        findings.push({
          severity: "warning",
          area: "em_level",
          line: reportedEm.line,
          code: reportedEm.code,
          message: `${reportedEm.code}: the provider documents ${docLevel} MDM, but the element count reaches only ${elementsOnly!.em.recommended.code}. Level kept; verify the problem/risk rating.`,
          suggestion:
            "Confirm the problem addressed (threat to life or bodily function?) and the risk, or lower the level.",
        });
      else if (emAudit.status === "upcoded")
        findings.push({
          severity: "error",
          area: "em_level",
          line: reportedEm.line,
          code: reportedEm.code,
          message: emAudit.message,
          suggestion: `Report ${em.recommended.code} unless documentation is amended.`,
        });
      else if (emAudit.status === "undercoded")
        findings.push({
          severity: "warning",
          area: "em_level",
          line: reportedEm.line,
          code: reportedEm.code,
          message: emAudit.message,
          suggestion: `Consider ${em.recommended.code}.`,
        });
      else if (emAudit.status === "category_mismatch")
        findings.push({
          severity: "warning",
          area: "em_level",
          line: reportedEm.line,
          code: reportedEm.code,
          message: emAudit.message,
        });
      if (em.prolonged && !lines.some((l) => l.code === em!.prolonged!.code))
        findings.push({
          severity: "info",
          area: "em_level",
          code: em.prolonged.code,
          message: `Documented time also supports ${em.prolonged.code} x${em.prolonged.units} (${em.prolonged.note}).`,
        });
    }
  } else if (reportedEm && !mdm && !effectiveDocLevel) {
    findings.push({
      severity: "info",
      area: "em_level",
      code: reportedEm.code,
      message:
        "E/M level could not be audited deterministically: no structured MDM inputs were extracted.",
    });
  }

  // 4. Clinical-context conflicts
  const assessment =
    isRec(args.extracted) && Array.isArray(args.extracted["assessment"])
      ? (args.extracted["assessment"] as unknown[]).filter(isRec)
      : [];
  for (const a of assessment) {
    const action = s(a["coding_action"]);
    if (action !== "do_not_code" && action !== "code_symptoms_instead") continue;
    const pt = tokens(s(a["problem"]));
    if (pt.size === 0) continue;
    for (const d of dx) {
      const dt = tokens(`${s(d["icd10_description"])} ${s(d["evidence_quote"])}`);
      const overlap = [...pt].filter((w) => dt.has(w)).length / pt.size;
      if (overlap >= 0.6) {
        findings.push({
          severity: "error",
          area: "context",
          code: s(d["icd10_cm"]),
          message: `"${s(a["problem"])}" is tagged ${action.replace(/_/g, " ")} (${s(a["context_rationale"]) || "negated / uncertain / family / resolved context"}) but ${s(d["icd10_cm"])} is coded as an active diagnosis.`,
          suggestion:
            action === "code_symptoms_instead"
              ? "Outpatient: code the documented signs/symptoms instead of the uncertain diagnosis."
              : "Remove this code or query the provider.",
        });
        break;
      }
    }
  }
  return { findings, em, emAudit };
}
