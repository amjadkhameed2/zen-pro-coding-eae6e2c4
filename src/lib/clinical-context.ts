// ConText / NegEx style clinical context tagging (assertion, experiencer,
// temporality) + the coding action that follows from it.
//
// Runs BEFORE vocabulary mapping so a negated, uncertain, family or historical
// mention is never turned into an active diagnosis (the most common upcoding /
// audit failure).
//
// `classifyClinicalContext` keeps its original return shape (used by older
// callers and tests); `classifyClinicalContextDetailed` adds the coding action,
// the matched trigger phrases and the Z-code family to use.

export type ClinicalContext = {
  assertion: "present" | "absent" | "uncertain" | "unknown";
  experiencer: "patient" | "family_member" | "unknown";
  temporality: "current" | "historical" | "resolved" | "planned" | "unknown";
};

export type CodingSetting = "outpatient" | "inpatient_facility";

export type CodingAction =
  | "code_as_diagnosis"
  | "do_not_code"
  | "code_symptoms_instead"
  | "history_code"
  | "family_history_code"
  | "unknown";

export type DetailedContext = ClinicalContext & {
  coding_action: CodingAction;
  /** ICD-10-CM category range to use instead of an active-disease code. */
  code_hint: string | null;
  triggers: string[];
  rationale: string;
};

// ---------------------------------------------------------------- triggers
// Pre-negation: negation word BEFORE the term.
const PRE_NEG = [
  "no evidence of",
  "no signs of",
  "no sign of",
  "no history of",
  "no complaints of",
  "no complaint of",
  "negative for",
  "free of",
  "absence of",
  "without evidence of",
  "not experiencing",
  "not complaining of",
  "fails to reveal",
  "failed to reveal",
  "denies any",
  "denied any",
  "denies",
  "denied",
  "deny",
  "without",
  "never had",
  "never",
  "not present",
  "not having",
  "declines",
  "no",
  "not",
  "nor",
  "ruled out for",
];
// Pseudo-negation: look like negation but are not (NegEx "pseudo" list).
const PSEUDO_NEG = [
  "no change",
  "no increase",
  "no decrease",
  "no further",
  "not only",
  "not certain if",
  "not sure if",
  "no significant change",
  "gram negative",
  "without difficulty",
  "not necessarily",
  "no suspicious change",
  "no new",
  "not rule out",
  "cannot rule out",
  "can not rule out",
  "not ruled out",
  "unable to rule out",
  "no longer",
];
// Post-negation: negation phrase AFTER the term.
const POST_NEG = [
  "was ruled out",
  "were ruled out",
  "is ruled out",
  "has been ruled out",
  "ruled out",
  "is negative",
  "was negative",
  "are negative",
  "not present",
  "is absent",
  "was absent",
  "unlikely",
  "is not seen",
  "not seen",
  "not identified",
  "not demonstrated",
  "free",
  "resolved completely",
];
// Uncertainty (outpatient rule-out / probable / suspected ...).
const UNCERTAIN = [
  "rule out",
  "r/o",
  "rule-out",
  "possible",
  "possibly",
  "probable",
  "probably",
  "suspected",
  "suspect",
  "likely",
  "questionable",
  "question of",
  "concern for",
  "concerning for",
  "cannot exclude",
  "can not exclude",
  "cannot rule out",
  "can not rule out",
  "not ruled out",
  "unable to rule out",
  "consistent with",
  "compatible with",
  "suggestive of",
  "indicative of",
  "appears to be",
  "appear to be",
  "working diagnosis",
  "differential includes",
  "differential diagnosis",
  "versus",
  " vs ",
  " vs. ",
  "?",
  "may have",
  "might have",
  "could be",
  "evaluate for",
  "evaluation for",
  "assess for",
  "to exclude",
  "to rule out",
];
const POST_UNCERTAIN = [
  "is suspected",
  "is possible",
  "is likely",
  "is probable",
  "versus",
  " vs ",
  "cannot be excluded",
  "can not be excluded",
  "not ruled out",
  "is questionable",
  "may be present",
  "may be",
];
const FAMILY = [
  "family history of",
  "family hx of",
  "fh:",
  "fhx",
  "mother",
  "father",
  "mom",
  "dad",
  "brother",
  "sister",
  "son",
  "daughter",
  "grandmother",
  "grandfather",
  "grandparent",
  "aunt",
  "uncle",
  "cousin",
  "maternal",
  "paternal",
  "sibling",
  "siblings",
  "parent",
  "parents",
  "relative",
  "relatives",
  "family member",
];
const HISTORICAL = [
  "history of",
  "hx of",
  "h/o",
  "past history of",
  "past medical history of",
  "previous",
  "prior",
  "remote",
  "formerly",
  "status post",
  "s/p",
  "in the past",
  "years ago",
  "as a child",
  "as a teenager",
  "previously diagnosed",
  "old",
  "healed",
  "personal history of",
  "pmh:",
];
const HISTORICAL_POST = [
  "in the past",
  "years ago",
  "year ago",
  "months ago",
  "as a child",
  "previously",
  "was treated",
  "had been",
];
const RESOLVED = [
  "resolved",
  "in remission",
  "no longer",
  "has resolved",
  "cleared",
  "healed",
  "has been cured",
  "cured",
  "now resolved",
  "since resolved",
  "remission",
];
const PLANNED = [
  "planned",
  "scheduled for",
  "scheduled",
  "will undergo",
  "plan to",
  "plan for",
  "considering",
  "to be done",
  "awaiting",
  "pending",
  "recommend",
  "recommended",
  "will need",
  "will have",
  "to undergo",
  "candidate for",
  "referred for",
];
// A positive trigger resets negation scope (NegEx "termination" terms).
const TERMINATORS = [
  "but",
  "however",
  "although",
  "except",
  "though",
  "yet",
  "aside from",
  "apart from",
  "still",
  "presents with",
  "present with",
  "reports",
  "complains of",
  "c/o",
  "positive for",
  "notable for",
  "shows",
  "demonstrates",
  "has",
  "had",
  "who",
  "which",
  "which is",
  "since",
  "because",
  "due to",
  "secondary to",
  "currently",
  "now has",
  "endorses",
  "admits to",
  "admits",
];

const MAX_SCOPE_TOKENS = 8;

// ------------------------------------------------------------- utilities
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const phraseRe = (p: string) =>
  new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(p.trim()).replace(/\s+/g, "\\s+")}(?![a-z0-9])`, "i");

function findTrigger(list: string[], text: string): string | null {
  if (!text) return null;
  for (const p of [...list].sort((a, b) => b.length - a.length)) {
    if (p.endsWith(":") || p.startsWith(" ") || p === "?" || p.endsWith(" ")) {
      if (text.toLowerCase().includes(p)) return p.trim();
    } else if (phraseRe(p).test(text)) return p;
  }
  return null;
}

function sentenceStart(value: string): number {
  return (
    Math.max(
      value.lastIndexOf("."),
      value.lastIndexOf("!"),
      value.lastIndexOf("?"),
      value.lastIndexOf(";"),
      value.lastIndexOf("\n"),
      value.lastIndexOf(":"),
    ) + 1
  );
}

const anyTrigger = (seg: string): boolean =>
  !!(
    findTrigger(PRE_NEG, seg) ??
    findTrigger(UNCERTAIN, seg) ??
    findTrigger(HISTORICAL, seg) ??
    findTrigger(FAMILY, seg) ??
    findTrigger(PLANNED, seg) ??
    findTrigger(RESOLVED, seg) ??
    findTrigger(TERMINATORS, seg)
  );

function clauseScope(before: string): string {
  const seg = before.slice(sentenceStart(before));
  const pieces = seg.split(/,|\band\b|\bor\b|\/|&/i);
  const scope: string[] = [];
  for (let i = pieces.length - 1; i >= 0; i--) {
    scope.unshift(pieces[i] ?? "");
    if (anyTrigger(pieces[i] ?? "")) break;
  }
  const tokens = scope.join(" ").trim().split(/\s+/).filter(Boolean);
  return tokens.slice(-MAX_SCOPE_TOKENS * 2).join(" ");
}

function cutAtTerminator(clause: string): string {
  const lower = clause.toLowerCase();
  let cut = -1;
  for (const t of TERMINATORS) {
    const re = new RegExp(`(?:^|[^a-z0-9])(${escapeRegExp(t)})(?![a-z0-9])`, "gi");
    let m: RegExpExecArray | null;
    while ((m = re.exec(lower)) !== null) {
      const end = m.index + m[0].length;
      if (end > cut) cut = end;
    }
  }
  const seg = cut >= 0 ? clause.slice(cut) : clause;
  return seg.trim().split(/\s+/).filter(Boolean).slice(-MAX_SCOPE_TOKENS).join(" ");
}

function stripPseudo(text: string): string {
  let out = text;
  for (const p of PSEUDO_NEG) out = out.replace(phraseRe(p), " __pseudo__ ");
  return out;
}

const EMPTY: ClinicalContext = {
  assertion: "unknown",
  experiencer: "unknown",
  temporality: "unknown",
};

function analyse(problem: string, evidenceQuote: string) {
  const quote = typeof evidenceQuote === "string" ? evidenceQuote.trim() : "";
  const term = typeof problem === "string" ? problem.trim() : "";
  if (!quote || !term) return null;
  let mention: RegExpExecArray | null = null;
  try {
    const termPattern = new RegExp(escapeRegExp(term).replace(/\s+/g, "\\s+"), "i");
    mention = termPattern.exec(quote);
  } catch {
    return null;
  }
  if (!mention || mention.index === undefined) return null;

  const before = quote.slice(Math.max(0, mention.index - 160), mention.index);
  const afterAll = quote.slice(
    mention.index + mention[0].length,
    mention.index + mention[0].length + 90,
  );
  const after = afterAll.split(/[.;\n]/)[0] ?? afterAll;
  const clause = clauseScope(before);
  const prefix = cutAtTerminator(clause);
  return { quote, mention, before, after, prefix, clause };
}

export function classifyClinicalContext(problem: string, evidenceQuote: string): ClinicalContext {
  const d = classifyClinicalContextDetailed(problem, evidenceQuote);
  return { assertion: d.assertion, experiencer: d.experiencer, temporality: d.temporality };
}

export function classifyClinicalContextDetailed(
  problem: string,
  evidenceQuote: string,
  opts: { setting?: CodingSetting } = {},
): DetailedContext {
  const a = analyse(problem, evidenceQuote);
  if (!a) {
    return {
      ...EMPTY,
      coding_action: "unknown",
      code_hint: null,
      triggers: [],
      rationale: "Term not found in the evidence quote.",
    };
  }
  const { mention, after, prefix, clause } = a;
  const triggers: string[] = [];

  // ---- assertion ----
  let assertion: ClinicalContext["assertion"] = "present";
  const preNeg = findTrigger(PRE_NEG, stripPseudo(prefix));
  const postNeg = findTrigger(POST_NEG, after.slice(0, 50));
  const preUnc = findTrigger(UNCERTAIN, prefix);
  const postUnc = findTrigger(POST_UNCERTAIN, after.slice(0, 50));

  if (preUnc) {
    assertion = "uncertain";
    triggers.push(preUnc);
  } else if (postUnc && !postNeg) {
    assertion = "uncertain";
    triggers.push(postUnc);
  } else if (preNeg || postNeg) {
    assertion = "absent";
    triggers.push((preNeg ?? postNeg) as string);
  }

  // ---- experiencer ----
  const famTrig = findTrigger(FAMILY, clause);
  const experiencer: ClinicalContext["experiencer"] = famTrig ? "family_member" : "patient";
  if (famTrig) triggers.push(famTrig);

  // ---- temporality ----
  const local = `${clause} ${mention[0]} ${after.slice(0, 60)}`;
  let temporality: ClinicalContext["temporality"] = "current";
  const planned = findTrigger(PLANNED, local);
  const resolved = findTrigger(RESOLVED, local);
  const hist = findTrigger(HISTORICAL, clause) ?? findTrigger(HISTORICAL_POST, after.slice(0, 40));
  if (planned) {
    temporality = "planned";
    triggers.push(planned);
  } else if (resolved) {
    temporality = "resolved";
    triggers.push(resolved);
  } else if (hist) {
    temporality = "historical";
    triggers.push(hist);
  }

  // ---- coding action ----
  const setting = opts.setting ?? "outpatient";
  let coding_action: CodingAction;
  let code_hint: string | null = null;
  let rationale: string;

  if (experiencer === "family_member") {
    coding_action = assertion === "absent" ? "do_not_code" : "family_history_code";
    code_hint = assertion === "absent" ? null : "Z80-Z84 (family history)";
    rationale = "Condition belongs to a family member, not the patient.";
  } else if (assertion === "absent") {
    coding_action = "do_not_code";
    rationale = "Negated / denied - never coded as an active condition.";
  } else if (assertion === "uncertain") {
    if (setting === "inpatient_facility") {
      coding_action = "code_as_diagnosis";
      rationale =
        "Uncertain diagnosis at discharge may be coded as if established ONLY for inpatient facility (ICD-10-CM Guidelines Sec. II.H / III.C).";
    } else {
      coding_action = "code_symptoms_instead";
      rationale =
        "Outpatient/professional rule: probable / suspected / rule-out / consistent-with diagnoses are not coded (Sec. IV.H); code the documented signs, symptoms or findings.";
    }
  } else if (temporality === "planned") {
    coding_action = "do_not_code";
    rationale = "Planned / not yet performed or confirmed.";
  } else if (temporality === "resolved") {
    coding_action = "history_code";
    code_hint = "Z86-Z87 (personal history) if clinically relevant";
    rationale =
      "Resolved / in remission - not an active diagnosis; use a history code only when relevant to this encounter.";
  } else if (temporality === "historical") {
    coding_action = "history_code";
    code_hint = "Z85-Z87 (personal history), Z92 (history of therapy)";
    rationale =
      "Historical condition - use a personal-history Z code, not the active-disease code.";
  } else {
    coding_action = "code_as_diagnosis";
    rationale = "Documented as a present condition for the patient.";
  }

  return {
    assertion,
    experiencer,
    temporality,
    coding_action,
    code_hint,
    triggers: [...new Set(triggers)],
    rationale,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Facility inpatient claims use uncertain-dx coding; professional claims never do. */
export function resolveCodingSetting(args: {
  placeOfService?: string | null;
  claimType?: "professional" | "facility";
}): CodingSetting {
  const pos = (args.placeOfService ?? "").match(/\d{2}/)?.[0] ?? "";
  const inpatientPos = ["21", "51", "61"].includes(pos);
  return args.claimType === "facility" && inpatientPos ? "inpatient_facility" : "outpatient";
}

export function addClinicalContext(
  extracted: Record<string, unknown>,
  opts: { setting?: CodingSetting } = {},
): Record<string, unknown> {
  if (!isRecord(extracted)) return {};
  const assessment = extracted["assessment"];
  if (!Array.isArray(assessment)) return extracted;

  return {
    ...extracted,
    assessment: assessment.map((item) => {
      if (!isRecord(item)) return item;
      const problem = typeof item["problem"] === "string" ? item["problem"] : "";
      const evidenceQuote =
        typeof item["evidence_quote"] === "string" ? item["evidence_quote"] : "";
      const d = classifyClinicalContextDetailed(problem, evidenceQuote, opts);
      if (d.assertion === "unknown")
        return { ...item, ...classifyClinicalContext(problem, evidenceQuote) };
      return {
        ...item,
        assertion: d.assertion,
        experiencer: d.experiencer,
        temporality: d.temporality,
        coding_action: d.coding_action,
        code_hint: d.code_hint,
        context_triggers: d.triggers,
        context_rationale: d.rationale,
      };
    }),
  };
}

/** Normalise the free-text PMH / family-history lists so they can never be coded as current. */
export function tagHistoryLists(extracted: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(extracted)) return {};
  const history = extracted["history"];
  if (!isRecord(history)) return extracted;
  const tag = (list: unknown, kind: "personal" | "family") =>
    Array.isArray(list)
      ? list
          .filter((x): x is string => typeof x === "string")
          .map((text) => ({
            text,
            experiencer: kind === "family" ? "family_member" : "patient",
            temporality: kind === "family" ? "family_history" : "historical",
            coding_action: kind === "family" ? "family_history_code" : "history_code",
          }))
      : list;
  return {
    ...extracted,
    history_tagged: {
      pmh: tag(history["pmh"], "personal"),
      family_history: tag(history["family_history"], "family"),
    },
  };
}
