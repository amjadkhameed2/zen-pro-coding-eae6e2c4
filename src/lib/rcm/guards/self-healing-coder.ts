// src/lib/rcm/guards/self-healing-coder.ts
import { runFinalClaimGate } from "./claim-gate.validator";

export interface CandidateCode {
  code: string;
  description: string;
}

/**
 * Step 1: Retrieve real valid codes from your DB/JSON before LLM picks anything.
 * Prevents hallucinated codes like K42.10 and shows exact specificity options.
 */
export async function getGroundedCandidates(
  noteText: string,
  lookupDbFn: (query: string) => Promise<CandidateCode[]>
): Promise<{ icdCandidates: CandidateCode[]; cptCandidates: CandidateCode[] }> {
  // Extract key clinical terms (or pass main assessment lines) to fetch real codes
  const icdCandidates = await lookupDbFn(noteText);
  const cptCandidates = await lookupDbFn(noteText);
  return { icdCandidates, cptCandidates };
}

/**
 * Step 2: Autonomous Self-Healing Coding Loop
 * Runs the LLM agent, checks output with Claim Gate, and if there's any error,
 * feeds the exact error back to the LLM so the AI fixes its own Dx/CPT autonomously.
 */
export async function runAutonomousCodingAgent(params: {
  sourceNote: string;
  callLlmFn: (prompt: string) => Promise<any>;
  icdOptions: CandidateCode[];
  cptOptions: CandidateCode[];
  meta?: { dob?: string; dosList?: string[] };
  maxRetries?: number;
}) {
  const { sourceNote, callLlmFn, icdOptions, cptOptions, meta, maxRetries = 2 } = params;

  let feedbackFromPreviousAttempt = "";
  let latestGatedReport: any = null;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const prompt = `
You are an expert autonomous medical coder. Your goal is 100% accurate first-pass coding.

STRICT RULES:
1. Extract exact clinical facts FIRST (e.g., reducible vs gangrene, exact documented MDM level, laterality).
2. Select ICD-10-CM and CPT codes ONLY from the Valid Candidates list below (or exact standard codes verified against the note).
3. NEVER upgrade specificity (e.g., do not code gangrene/obstruction unless explicitly written in the note).
4. NEVER override explicit physician-documented MDM (if note says "high complexity", code 99223, do not downcode).
5. Copy evidence_quote CHARACTER-FOR-CHARACTER from the source note.

VALID ICD-10 CANDIDATES:
${icdOptions.map((c) => `- ${c.code}: ${c.description}`).join("\n")}

VALID CPT CANDIDATES:
${cptOptions.map((c) => `- ${c.code}: ${c.description}`).join("\n")}

${
  feedbackFromPreviousAttempt
    ? `⚠️ YOUR PREVIOUS ATTEMPT HAD ERRORS. FIX THESE SPECIFIC ISSUES NOW:\n${feedbackFromPreviousAttempt}\n`
    : ""
}

SOURCE MEDICAL NOTE:
"""
${sourceNote}
"""

Return valid JSON matching the standard coding report schema.
`;

    // 1. AI generates coding decision
    const rawAiOutput = await callLlmFn(prompt);

    // 2. Deterministic Gate checks the AI's work
    latestGatedReport = runFinalClaimGate(sourceNote, rawAiOutput, meta);

    // 3. If AI got everything right (READY_TO_BILL), return immediately!
    if (latestGatedReport.final_recommendation?.verdict === "READY_TO_BILL") {
      return {
        report: latestGatedReport,
        attemptsUsed: attempt,
        autonomousSuccess: true,
      };
    }

    // 4. Otherwise, feed the exact errors back to the AI so IT fixes itself (not a human)
    const issues = latestGatedReport.final_recommendation?.missing_items || [];
    feedbackFromPreviousAttempt = issues.join("\n");
  }

  // Only escalates to human if AI still couldn't resolve ambiguity after retries
  return {
    report: latestGatedReport,
    attemptsUsed: maxRetries + 1,
    autonomousSuccess: false,
  };
}
