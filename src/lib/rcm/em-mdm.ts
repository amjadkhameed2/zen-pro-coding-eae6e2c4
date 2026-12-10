// Deterministic E/M leveling: AMA/CPT Medical Decision Making grid
// (office/outpatient 2021, hospital/ED/nursing/consult 2023) and total-time
// thresholds. The LLM only has to classify the documented facts into the
// enumerations below; the level itself is computed here, never guessed.
//
// MDM level = the level that at least 2 of the 3 elements meet or exceed
// (i.e. the median of Problems, Data and Risk).

export type MdmLevel = "straightforward" | "low" | "moderate" | "high";
const ORDER: MdmLevel[] = ["straightforward", "low", "moderate", "high"];
const rank = (l: MdmLevel) => ORDER.indexOf(l);

export type EmCategory =
  | "office_new" // 99202-99205
  | "office_established" // 99212-99215
  | "hospital_initial" // 99221-99223
  | "hospital_subsequent" // 99231-99233
  | "ed" // 99281-99285
  | "nursing_initial" // 99304-99306
  | "nursing_subsequent" // 99307-99310
  | "consult_office" // 99242-99245
  | "consult_inpatient"; // 99252-99255

// ---------------------------------------------------------------- problems
export type ProblemType =
  | "self_limited_minor"
  | "stable_chronic"
  | "stable_acute"
  | "acute_uncomplicated"
  | "acute_uncomplicated_hospital_level" // acute uncomplicated requiring inpatient/observation care
  | "chronic_exacerbation" // exacerbation, progression or treatment side effects
  | "undiagnosed_new_uncertain_prognosis"
  | "acute_systemic"
  | "acute_complicated_injury"
  | "chronic_severe_exacerbation"
  | "threat_to_life_or_bodily_function";

const PROBLEM_LEVEL: Record<ProblemType, MdmLevel> = {
  self_limited_minor: "straightforward",
  stable_chronic: "low",
  stable_acute: "low",
  acute_uncomplicated: "low",
  acute_uncomplicated_hospital_level: "low",
  chronic_exacerbation: "moderate",
  undiagnosed_new_uncertain_prognosis: "moderate",
  acute_systemic: "moderate",
  acute_complicated_injury: "moderate",
  chronic_severe_exacerbation: "high",
  threat_to_life_or_bodily_function: "high",
};

export type Problem = { type: ProblemType; label?: string };

export function problemsLevel(problems: Problem[]): { level: MdmLevel; why: string } {
  if (problems.length === 0) return { level: "straightforward", why: "No problem addressed" };
  const high = problems.find((p) => PROBLEM_LEVEL[p.type] === "high");
  if (high) return { level: "high", why: `High: ${labelProblem(high)}` };
  const mod = problems.find((p) => PROBLEM_LEVEL[p.type] === "moderate");
  if (mod) return { level: "moderate", why: `Moderate: ${labelProblem(mod)}` };
  const stableChronic = problems.filter((p) => p.type === "stable_chronic").length;
  if (stableChronic >= 2) return { level: "moderate", why: `Moderate: ${stableChronic} stable chronic illnesses` };
  const low = problems.find((p) => PROBLEM_LEVEL[p.type] === "low");
  if (low) return { level: "low", why: `Low: ${labelProblem(low)}` };
  const minor = problems.length;
  return minor >= 2
    ? { level: "low", why: `Low: ${minor} self-limited or minor problems` }
    : { level: "straightforward", why: "Minimal: 1 self-limited or minor problem" };
}
const labelProblem = (p: Problem) => `${p.label ? p.label + " - " : ""}${p.type.replace(/_/g, " ")}`;

// -------------------------------------------------------------------- data
export type DataInput = {
  /** Review of prior external note(s), counted once per unique source. */
  external_notes_sources?: number;
  /** Review of the result(s) of each unique test. */
  unique_tests_reviewed?: number;
  /** Ordering of each unique test (review of the result is included). */
  unique_tests_ordered?: number;
  /** Assessment requiring an independent historian. */
  independent_historian?: boolean;
  /** Independent interpretation of a test performed by another physician/QHP (not separately reported). */
  independent_interpretation?: boolean;
  /** Discussion of management/test interpretation with external physician/QHP/appropriate source. */
  external_discussion?: boolean;
};

export function dataLevel(d: DataInput): { level: MdmLevel; why: string } {
  const cat1Items =
    (d.external_notes_sources ?? 0) +
    (d.unique_tests_reviewed ?? 0) +
    (d.unique_tests_ordered ?? 0) +
    (d.independent_historian ? 1 : 0);
  const cat1Moderate = cat1Items >= 3; // any combination of 3
  const cat1Limited =
    (d.external_notes_sources ?? 0) + (d.unique_tests_reviewed ?? 0) + (d.unique_tests_ordered ?? 0) >= 2;
  const cat2 = !!d.independent_interpretation;
  const cat3 = !!d.external_discussion;
  const metCategories = [cat1Moderate, cat2, cat3].filter(Boolean).length;

  if (metCategories >= 2) return { level: "high", why: `Extensive: ${metCategories} of 3 data categories met` };
  if (metCategories === 1) {
    const which = cat1Moderate ? `Category 1 (${cat1Items} items)` : cat2 ? "Category 2 (independent interpretation)" : "Category 3 (external discussion)";
    return { level: "moderate", why: `Moderate: ${which}` };
  }
  if (cat1Limited || d.independent_historian)
    return { level: "low", why: `Limited: ${d.independent_historian && !cat1Limited ? "independent historian" : "2 notes/tests reviewed or ordered"}` };
  return { level: "straightforward", why: "Minimal/none: no qualifying data" };
}

// -------------------------------------------------------------------- risk
export type RiskInput = {
  // moderate
  prescription_drug_management?: boolean;
  minor_surgery_with_risk_factors?: boolean;
  elective_major_surgery_no_risk_factors?: boolean;
  sdoh_limits_diagnosis_or_treatment?: boolean;
  // low
  otc_drugs_or_minor_procedure_low_risk?: boolean;
  // high
  drug_therapy_intensive_toxicity_monitoring?: boolean;
  elective_major_surgery_with_risk_factors?: boolean;
  emergency_major_surgery?: boolean;
  decision_hospitalization_or_escalation?: boolean;
  dnr_or_de_escalation_poor_prognosis?: boolean;
  parenteral_controlled_substances?: boolean;
};

export function riskLevel(r: RiskInput): { level: MdmLevel; why: string } {
  const high = (
    [
      ["drug_therapy_intensive_toxicity_monitoring", "drug therapy requiring intensive monitoring for toxicity"],
      ["elective_major_surgery_with_risk_factors", "elective major surgery with identified risk factors"],
      ["emergency_major_surgery", "decision for emergency major surgery"],
      ["decision_hospitalization_or_escalation", "decision regarding hospitalization / escalation of hospital-level care"],
      ["dnr_or_de_escalation_poor_prognosis", "DNR / de-escalation because of poor prognosis"],
      ["parenteral_controlled_substances", "parenteral controlled substances"],
    ] as const
  ).find(([k]) => r[k]);
  if (high) return { level: "high", why: `High: ${high[1]}` };
  const mod = (
    [
      ["prescription_drug_management", "prescription drug management"],
      ["minor_surgery_with_risk_factors", "decision for minor surgery with identified risk factors"],
      ["elective_major_surgery_no_risk_factors", "decision for elective major surgery without risk factors"],
      ["sdoh_limits_diagnosis_or_treatment", "social determinants of health limit diagnosis/treatment"],
    ] as const
  ).find(([k]) => r[k]);
  if (mod) return { level: "moderate", why: `Moderate: ${mod[1]}` };
  if (r.otc_drugs_or_minor_procedure_low_risk) return { level: "low", why: "Low: OTC drugs / low-risk minor procedure" };
  return { level: "straightforward", why: "Minimal risk" };
}

// ------------------------------------------------------------------- codes
const CODES: Record<EmCategory, Record<MdmLevel, string>> = {
  office_new: { straightforward: "99202", low: "99203", moderate: "99204", high: "99205" },
  office_established: { straightforward: "99212", low: "99213", moderate: "99214", high: "99215" },
  hospital_initial: { straightforward: "99221", low: "99221", moderate: "99222", high: "99223" },
  hospital_subsequent: { straightforward: "99231", low: "99231", moderate: "99232", high: "99233" },
  ed: { straightforward: "99282", low: "99283", moderate: "99284", high: "99285" },
  nursing_initial: { straightforward: "99304", low: "99304", moderate: "99305", high: "99306" },
  nursing_subsequent: { straightforward: "99307", low: "99308", moderate: "99309", high: "99310" },
  consult_office: { straightforward: "99242", low: "99243", moderate: "99244", high: "99245" },
  consult_inpatient: { straightforward: "99252", low: "99253", moderate: "99254", high: "99255" },
};

/** Minimum total physician/QHP time (minutes on the date of the encounter) per code (CPT 2024 "meet or exceed"). */
const TIME: Record<string, number> = {
  "99202": 15, "99203": 30, "99204": 45, "99205": 60,
  "99212": 10, "99213": 20, "99214": 30, "99215": 40,
  "99221": 40, "99222": 55, "99223": 75,
  "99231": 25, "99232": 35, "99233": 50,
  "99304": 25, "99305": 35, "99306": 45,
  "99307": 10, "99308": 15, "99309": 30, "99310": 45,
  "99242": 20, "99243": 30, "99244": 40, "99245": 55,
  "99252": 35, "99253": 45, "99254": 60, "99255": 80,
};

export const E_M_CODES_BY_CATEGORY = CODES;
export const emCodeTimeMinutes = (code: string): number | null => TIME[code] ?? null;

export function categoryOfCode(code: string): EmCategory | null {
  for (const [cat, levels] of Object.entries(CODES) as Array<[EmCategory, Record<MdmLevel, string>]>)
    if (Object.values(levels).includes(code)) return cat;
  return null;
}

/** Highest level supported by total time alone. */
export function levelByTime(category: EmCategory, minutes: number): { code: string; level: MdmLevel } | null {
  if (category === "ed") return null; // ED codes are MDM-only
  const codes = CODES[category];
  let best: { code: string; level: MdmLevel } | null = null;
  for (const lvl of ORDER) {
    const code = codes[lvl];
    const need = TIME[code];
    if (need !== undefined && minutes >= need && (!best || TIME[code]! >= (TIME[best.code] ?? 0))) best = { code, level: lvl };
  }
  return best;
}

/** Prolonged services: 99417 (CPT) or G2212 (Medicare) for office; 99418 for inpatient. */
export function prolongedService(args: {
  code: string;
  totalMinutes: number;
  medicare?: boolean;
}): { code: string; units: number; note: string } | null {
  const { code, totalMinutes, medicare } = args;
  if (code === "99205" || code === "99215") {
    // CPT 99417: each 15 min beyond the minimum time of the highest level (99205: 75, 99215: 55).
    // Medicare G2212: starts 15 min beyond the MAXIMUM time of the range (99205: 89, 99215: 69).
    const threshold = medicare ? (code === "99205" ? 89 : 69) : code === "99205" ? 75 : 55;
    if (totalMinutes < threshold) return null;
    const units = Math.floor((totalMinutes - threshold) / 15) + 1;
    return { code: medicare ? "G2212" : "99417", units, note: `${medicare ? "Medicare" : "CPT"} prolonged service starts at ${threshold} min total time.` };
  }
  if (code === "99223" || code === "99233") {
    const threshold = code === "99223" ? 90 : 65;
    if (medicare) return null; // Medicare uses G0316 with its own thresholds - verify with the MAC
    if (totalMinutes < threshold) return null;
    return { code: "99418", units: Math.floor((totalMinutes - threshold) / 15) + 1, note: `99418 starts at ${threshold} min total time.` };
  }
  return null;
}

export type MdmInput = {
  category: EmCategory;
  problems: Problem[];
  data: DataInput;
  risk: RiskInput;
  total_time_minutes?: number | null;
  /** Minutes inside the documented total that belong to separately reported services (procedures, ECG read, etc.). CPT: that time cannot count toward E/M time. */
  separately_reported_minutes?: number | null;
  medicare?: boolean;
};

export type EmResult = {
  category: EmCategory;
  mdm: {
    problems: { level: MdmLevel; why: string };
    data: { level: MdmLevel; why: string };
    risk: { level: MdmLevel; why: string };
    level: MdmLevel;
    code: string;
  };
  time: { minutes: number; code: string; level: MdmLevel } | null;
  recommended: { code: string; basis: "MDM" | "time" };
  prolonged: { code: string; units: number; note: string } | null;
  rationale: string[];
};

export function computeEmLevel(input: MdmInput): EmResult {
  const p = problemsLevel(input.problems);
  const d = dataLevel(input.data);
  const r = riskLevel(input.risk);
  const sorted = [p.level, d.level, r.level].sort((a, b) => rank(a) - rank(b));
  const level = sorted[1]!; // median == "2 of 3 elements meet or exceed"
  const mdmCode = CODES[input.category][level];

  const rawMinutes = input.total_time_minutes ?? null;
  const carve = Math.max(0, input.separately_reported_minutes ?? 0);
  const minutes = rawMinutes !== null && rawMinutes > 0 ? Math.max(0, rawMinutes - carve) : rawMinutes;
  const byTime = minutes && minutes > 0 ? levelByTime(input.category, minutes) : null;
  const time = byTime && minutes ? { minutes, code: byTime.code, level: byTime.level } : null;

  // AMA allows either MDM or time - the higher supported level is selected.
  const useTime = !!time && (TIME[time.code] ?? 0) > (TIME[mdmCode] ?? -1) && rank(time.level) > rank(level);
  const recommended = useTime
    ? { code: time!.code, basis: "time" as const }
    : { code: mdmCode, basis: "MDM" as const };

  const prolonged =
    minutes && minutes > 0
      ? prolongedService({ code: recommended.code, totalMinutes: minutes, ...(input.medicare ? { medicare: true } : {}) })
      : null;

  const rationale = [
    `Problems -> ${p.level} (${p.why})`,
    `Data -> ${d.level} (${d.why})`,
    `Risk -> ${r.level} (${r.why})`,
    `MDM = ${level} (2 of 3 elements) -> ${mdmCode}`,
  ];
  if (carve > 0 && rawMinutes) rationale.push(`Documented total ${rawMinutes} min minus ${carve} min for separately reported services = ${minutes} min countable E/M time`);
  if (time) rationale.push(`Total time ${time.minutes} min supports ${time.code}`);
  rationale.push(`Selected ${recommended.code} by ${recommended.basis}`);
  if (prolonged) rationale.push(`Add ${prolonged.code} x${prolonged.units} (${prolonged.note})`);

  return {
    category: input.category,
    mdm: { problems: p, data: d, risk: r, level, code: mdmCode },
    time,
    recommended,
    prolonged,
    rationale,
  };
}

const levelRankOf = (cat: EmCategory, code: string): number => {
  let r = -1;
  ORDER.forEach((l, i) => {
    if (CODES[cat][l] === code) r = i;
  });
  return r;
};

/** Compare a reported E/M code with the deterministic result. */
export function auditReportedEm(
  reported: string,
  result: EmResult,
): { status: "match" | "upcoded" | "undercoded" | "category_mismatch"; message: string } {
  const cat = categoryOfCode(reported);
  if (!cat || cat !== result.category)
    return { status: "category_mismatch", message: `${reported} is not in the ${result.category} family.` };
  if (reported === result.recommended.code)
    return { status: "match", message: `${reported} matches ${result.recommended.basis}.` };
  const rep = levelRankOf(cat, reported);
  const sup = Math.max(levelRankOf(cat, result.recommended.code), levelRankOf(cat, result.mdm.code));
  if (rep > sup)
    return {
      status: "upcoded",
      message: `${reported} is higher than the documentation supports: MDM -> ${result.mdm.code}${result.time ? `, time -> ${result.time.code}` : ""}.`,
    };
  return { status: "undercoded", message: `Documentation supports ${result.recommended.code} (${result.recommended.basis}); ${reported} is lower.` };
}
