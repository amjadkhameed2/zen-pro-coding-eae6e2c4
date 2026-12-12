type Rec = Record<string, unknown>;

export type RcmSummary = {
  scores: {
    coding_accuracy: { score: number; basis: string };
    medical_necessity: { score: number; basis: string; verified: boolean };
    documentation: { score: number; basis: string };
    overall: number;
    label: string;
  };
  evidence: Array<{ code: string; quote: string; line: number | null; verified: boolean }>;
  physician_queries: Array<{
    topic: string;
    question: string;
    options: string[];
    evidence?: string;
  }>;
  rvu: {
    items: Array<{ code: string; rvu: number | null; allowed: number | null; note?: string }>;
    total: number;
    conversionFactor: number;
  } | null;
  memory: "trusted" | "cautionary" | "unknown";
  em: { recommended: { code: string; basis: string } | null; rationale: string[] } | null;
  em_audit: { status: string; message: string } | null;
  privacy?: { vault_persisted: boolean; warnings: string[]; stats: Record<string, number> };
  ocr_flags_open: number;
  review?: {
    verdict: string;
    reasons: string[];
    findings: Array<{
      severity: string;
      area: string;
      code?: string;
      message: string;
      suggestion?: string;
    }>;
  };
  em_auto_corrected?: { from: string; to: string; reason: string } | null;
  corrections?: Array<{ kind: string; code: string; message: string }>;
};

const isRec = (value: unknown): value is Rec =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";
const number = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

function parseScore(value: unknown) {
  if (!isRec(value)) return null;
  const score = number(value["score"]);
  if (score === null) return null;
  return { score, basis: text(value["basis"]) };
}

export function parseRcmSummary(value: unknown): RcmSummary | null {
  if (!isRec(value) || !isRec(value["scores"])) return null;
  const scores = value["scores"];
  const codingAccuracy = parseScore(scores["coding_accuracy"]);
  const medicalNecessityScore = parseScore(scores["medical_necessity"]);
  const documentation = parseScore(scores["documentation"]);
  const overall = number(scores["overall"]);
  if (!codingAccuracy || !medicalNecessityScore || !documentation || overall === null) return null;

  const medicalNecessity = {
    ...medicalNecessityScore,
    verified:
      isRec(scores["medical_necessity"]) && scores["medical_necessity"]["verified"] === true,
  };
  const evidence = (Array.isArray(value["evidence"]) ? value["evidence"] : [])
    .filter(isRec)
    .map((item) => ({
      code: text(item["code"]),
      quote: text(item["quote"]),
      line: number(item["line"]),
      verified: item["verified"] === true,
    }));
  const physicianQueries = (
    Array.isArray(value["physician_queries"]) ? value["physician_queries"] : []
  )
    .filter(isRec)
    .map((item) => ({
      topic: text(item["topic"]),
      question: text(item["question"]),
      options: Array.isArray(item["options"])
        ? item["options"].filter((option): option is string => typeof option === "string")
        : [],
      ...(typeof item["evidence"] === "string" && { evidence: item["evidence"] }),
    }));
  const rvu =
    isRec(value["rvu"]) && Array.isArray(value["rvu"]["items"])
      ? {
          items: value["rvu"]["items"].filter(isRec).map((item) => ({
            code: text(item["code"]),
            rvu: number(item["rvu"]),
            allowed: number(item["allowed"]),
            ...(typeof item["note"] === "string" && { note: item["note"] }),
          })),
          total: number(value["rvu"]["total"]) ?? 0,
          conversionFactor: number(value["rvu"]["conversionFactor"]) ?? 0,
        }
      : null;
  const review = isRec(value["review"])
    ? {
        verdict: text(value["review"]["verdict"]),
        reasons: Array.isArray(value["review"]["reasons"])
          ? value["review"]["reasons"].filter(
              (reason): reason is string => typeof reason === "string",
            )
          : [],
        findings: (Array.isArray(value["review"]["findings"]) ? value["review"]["findings"] : [])
          .filter(isRec)
          .map((finding) => ({
            severity: text(finding["severity"]),
            area: text(finding["area"]),
            ...(typeof finding["code"] === "string" && { code: finding["code"] }),
            message: text(finding["message"]),
            ...(typeof finding["suggestion"] === "string" && { suggestion: finding["suggestion"] }),
          })),
      }
    : undefined;
  const emValue = isRec(value["em"]) ? value["em"] : null;

  return {
    scores: {
      coding_accuracy: codingAccuracy,
      medical_necessity: medicalNecessity,
      documentation,
      overall,
      label: text(scores["label"]) || "Review required",
    },
    evidence,
    physician_queries: physicianQueries,
    rvu,
    memory:
      value["memory"] === "trusted" || value["memory"] === "cautionary"
        ? value["memory"]
        : "unknown",
    em: emValue
      ? {
          recommended: isRec(emValue["recommended"])
            ? {
                code: text(emValue["recommended"]["code"]),
                basis: text(emValue["recommended"]["basis"]),
              }
            : null,
          rationale: Array.isArray(emValue["rationale"])
            ? emValue["rationale"].filter((item): item is string => typeof item === "string")
            : [],
        }
      : null,
    em_audit: isRec(value["em_audit"])
      ? { status: text(value["em_audit"]["status"]), message: text(value["em_audit"]["message"]) }
      : null,
    ...(isRec(value["privacy"]) && {
      privacy: {
        vault_persisted: value["privacy"]["vault_persisted"] === true,
        warnings: Array.isArray(value["privacy"]["warnings"])
          ? value["privacy"]["warnings"].filter(
              (warning): warning is string => typeof warning === "string",
            )
          : [],
        stats: isRec(value["privacy"]["stats"])
          ? Object.fromEntries(
              Object.entries(value["privacy"]["stats"]).filter(
                (entry): entry is [string, number] => typeof entry[1] === "number",
              ),
            )
          : {},
      },
    }),
    ocr_flags_open: number(value["ocr_flags_open"]) ?? 0,
    ...(review && { review }),
    ...(isRec(value["em_auto_corrected"]) && {
      em_auto_corrected: {
        from: text(value["em_auto_corrected"]["from"]),
        to: text(value["em_auto_corrected"]["to"]),
        reason: text(value["em_auto_corrected"]["reason"]),
      },
    }),
    corrections: (Array.isArray(value["corrections"]) ? value["corrections"] : [])
      .filter(isRec)
      .map((correction) => ({
        kind: text(correction["kind"]),
        code: text(correction["code"]),
        message: text(correction["message"]),
      })),
  };
}
