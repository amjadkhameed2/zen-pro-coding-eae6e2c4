// Deterministic second opinion on the AI's ICD-10-CM picks. The model's output varies from run to run,
// so a few well-known, high-frequency mistakes are re-checked here from the code and the evidence quote alone.
// These are findings (warnings/errors with a suggested code), never silent rewrites.

export type DxGuardFinding = {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  suggestion: string;
};
/** text = evidence quote + reasoning; quote = the evidence quote alone (used for uncertainty wording). */
type Dx = { code: string; text: string; quote?: string };
export type DxGuardOptions = { inpatient?: boolean; recordText?: string };

/** The note shows the hypoglycemia was acted on today (dose change, hold, teaching, evaluation). */
const HYPO_MANAGED_RE =
  /(?:\b(?:reduc|decreas|lower|adjust|hold|stop|discontinu|titrat|chang)\w*\b[^.\n]{0,80}\b(?:insulin|glargine|lispro|aspart|glipizide|glyburide|glimepiride|sulfonylurea|dose|medication)\b[^.\n]{0,80}\bhypoglyc\w*|\bhypoglyc\w*[^.\n]{0,80}\b(?:reduc|decreas|lower|adjust|hold|stop|discontinu|titrat|chang)\w*\b[^.\n]{0,60}\b(?:insulin|glargine|dose|medication)|\b(?:due to|secondary to|because of)\s+(?:recent\s+)?hypoglyc\w*)/i;

const OBESITY_CLASS: Record<string, string> = { "1": "E66.811", "2": "E66.812", "3": "E66.813" };

function bmiOf(text: string): number | null {
  const m = /\bBMI\b[^0-9]{0,12}(\d{2}(?:\.\d)?)/i.exec(text);
  return m ? Number(m[1]) : null;
}
function classOf(text: string): string | null {
  const m = /\bclass\s*(1|2|3|I{1,3})\b/i.exec(text);
  if (!m) return null;
  const v = m[1]!.toUpperCase();
  return v === "I" ? "1" : v === "II" ? "2" : v === "III" ? "3" : v;
}
export function checkDxGuards(dx: Dx[], opts: DxGuardOptions = {}): DxGuardFinding[] {
  const out: DxGuardFinding[] = [];
  const codes = dx.map((d) => d.code.toUpperCase());
  const has = (re: RegExp) => codes.some((c) => re.test(c));
  const allText = dx.map((d) => d.text).join(" \n ");

  for (const d of dx) {
    const c = d.code.toUpperCase();
    const t = d.text;

    // Obesity
    if (/^E66\./.test(c)) {
      const cls = classOf(t);
      const bmi = bmiOf(t) ?? bmiOf(allText);
      if (
        (c === "E66.01" || c === "E66.2") &&
        ((bmi !== null && bmi < 40) || cls === "1" || cls === "2") &&
        !/morbid|severe/i.test(t)
      )
        out.push({
          severity: "error",
          code: c,
          message: `${c} is morbid (severe) obesity, but the note documents ${cls ? `class ${cls}` : "a BMI under 40"}${bmi !== null ? ` (BMI ${bmi})` : ""}.`,
          suggestion:
            cls && OBESITY_CLASS[cls]
              ? `Use ${OBESITY_CLASS[cls]} (obesity class ${cls}, valid from 10/01/2024).`
              : "Use the class-specific code (E66.811/E66.812/E66.813) or E66.9, not morbid obesity.",
        });
      else if (c === "E66.9" && cls && OBESITY_CLASS[cls])
        out.push({
          severity: "warning",
          code: c,
          message: `Obesity class ${cls} is documented, so the class-specific code is available.`,
          suggestion: `Use ${OBESITY_CLASS[cls]} instead of E66.9 for dates of service on or after 10/01/2024.`,
        });
      if (!has(/^Z68\./) && bmi !== null && bmi >= 19)
        out.push({
          severity: "warning",
          code: c,
          message: `BMI ${bmi} is documented with obesity but no Z68.- BMI code is reported.`,
          suggestion:
            "Add the matching Z68 BMI code as a secondary diagnosis (e.g. BMI 34.0-34.9 = Z68.34).",
        });
    }

    // Chronic cough
    if (
      c === "R05.9" &&
      /\b(chronic|persistent)\b|\b([3-9]|\d{2,})\s*(months?|mos?)\b|\b([89]|\d{2,})\s*weeks?\b/i.test(
        t,
      )
    )
      out.push({
        severity: "warning",
        code: c,
        message: "Cough is documented as chronic or lasting 8 weeks or longer.",
        suggestion: "Use R05.3 (chronic cough). R05.9 is for unspecified duration.",
      });

    // Diabetic neuropathy specificity
    if (c === "E11.40" && /peripheral|poly/i.test(t))
      out.push({
        severity: "warning",
        code: c,
        message: "Peripheral or poly-neuropathy is documented.",
        suggestion: "Use E11.42 (type 2 diabetes with diabetic polyneuropathy) instead of E11.40.",
      });
    if (c === "E10.40" && /peripheral|poly/i.test(t))
      out.push({
        severity: "warning",
        code: c,
        message: "Peripheral or poly-neuropathy is documented.",
        suggestion: "Use E10.42 instead of E10.40.",
      });

    // Hypoglycemia in a diabetic patient
    if (/^E16\.[012]$/.test(c) && has(/^E1[013]\./))
      out.push({
        severity: "error",
        code: c,
        message: `${c} is reported together with a diabetes code. Hypoglycemia in a diabetic patient is coded inside the diabetes category.`,
        suggestion:
          /coma/i.test(t) && !/without coma/i.test(t)
            ? "Use E11.641 (with coma)."
            : "Use E11.649 (type 2 with hypoglycemia without coma), and query the provider if the episode was in the past and not addressed at this visit.",
      });
    if (
      /^E1[013]\.64/.test(c) &&
      /\b(recent|past|prior|history of|resolved)\b/i.test(t) &&
      !HYPO_MANAGED_RE.test(`${opts.recordText ?? ""}\n${t}`)
    )
      out.push({
        severity: "warning",
        code: c,
        message:
          "Hypoglycemia described as a past episode. Code it only if it was addressed or managed at this encounter.",
        suggestion: "Physician query: was the hypoglycemia evaluated or treated at this visit?",
      });

    // Fatigue specificity: R53.82 (chronic fatigue) requires explicit chronic fatigue / ME/CFS diagnosis
    if (
      c === "R53.82" &&
      !/\b(chronic\s+fatigue(?:\s+syndrome)?|myalgic\s+encephalomyelitis|\bME\/CFS\b|\bCFS\b)\b/i.test(
        `${opts.recordText ?? ""}\n${t}`,
      )
    ) {
      out.push({
        severity: "error",
        code: c,
        message:
          'R53.82 (Chronic fatigue, unspecified) is not supported when the note only documents "fatigue, unspecified" or symptom duration.',
        suggestion: "Use R53.83 (Other fatigue) unless chronic fatigue syndrome is explicitly diagnosed.",
      });
    }

    // Meniscal tear: M23.2x (derangement due to old tear) must not be inferred solely from elapsed time
    if (
      /^M23\.2\d*$/.test(c) &&
      !/\b(old\s+tear|chronic\s+(?:menisc\w*\s+)?tear|degenerative\s+(?:menisc\w*\s+)?tear|derangement)\b/i.test(
        `${opts.recordText ?? ""}\n${t}`,
      )
    ) {
      out.push({
        severity: "warning",
        code: c,
        message: `${c} assumes an old/degenerative meniscal tear or derangement, which is not explicitly stated in the clinical record.`,
        suggestion:
          "Query the provider to clarify traumatic/acute tear (evaluate S83.23- with 7th character) versus old/degenerative meniscal tear (M23.2x).",
      });
    }
  }
  // Diabetes documented as hyperglycemic / uncontrolled with hyperglycemia but no ".65" code
  const dm = codes.find((c) => /^E1[013]\./.test(c));
  if (dm && /hyperglyc/i.test(allText) && !has(/^E1[013]\.65$/))
    out.push({
      severity: "warning",
      code: dm,
      message:
        "Diabetes is documented with hyperglycemia (e.g. 'uncontrolled with hyperglycemia') but no diabetes-with-hyperglycemia code is reported.",
      suggestion: `Add ${dm.slice(0, 3)}.65 (diabetes mellitus with hyperglycemia).`,
    });
  // ---- Hypertension combination codes (ICD-10-CM guideline I.C.9.a) ----
  const hasI10 = has(/^I10$/);
  if (hasI10 && has(/^I1[123]\./))
    out.push({
      severity: "error",
      code: "I10",
      message: "I10 is reported together with a hypertensive combination code (I11/I12/I13).",
      suggestion: "Remove I10. The combination code already includes the hypertension.",
    });
  if (hasI10 && has(/^N18\./) && !has(/^I1[23]\./))
    out.push({
      severity: "error",
      code: "I10",
      message:
        "Hypertension and chronic kidney disease are both coded, but ICD-10-CM presumes the relationship.",
      suggestion:
        "Use I12.- (or I13.- if heart failure is also present) plus the N18.- stage code instead of I10.",
    });
  if (hasI10 && has(/^I50\./) && !has(/^I1[13]\./))
    out.push({
      severity: "error",
      code: "I10",
      message:
        "Hypertension and heart failure are both coded, but ICD-10-CM presumes the relationship.",
      suggestion: "Use I11.0 (or I13.- with CKD) plus I50.- instead of I10.",
    });
  if (has(/^I12\./) && !has(/^N18\./))
    out.push({
      severity: "warning",
      code: codes.find((c) => /^I12\./.test(c)) ?? "I12.9",
      message: "I12.- is reported without an N18.- code for the CKD stage.",
      suggestion:
        "Add the N18.- code for the documented CKD stage (N18.9 if the stage is not documented).",
    });
  if (has(/^I11\.0$/) && !has(/^I50\./))
    out.push({
      severity: "warning",
      code: "I11.0",
      message: "I11.0 is reported without an I50.- heart-failure type code.",
      suggestion: "Add I50.- for the type and acuity of heart failure.",
    });

  // ---- Diabetes consistency ----
  if (has(/^E1[0-3]\.22$/) && !has(/^N18\./))
    out.push({
      severity: "warning",
      code: codes.find((c) => /^E1[0-3]\.22$/.test(c)) ?? "E11.22",
      message: "Diabetic CKD is reported without an N18.- stage code.",
      suggestion: "Add the N18.- code for the CKD stage.",
    });
  if (has(/^E1[0-3]\.9$/) && has(/^E1[0-3]\.(?!9$)/))
    out.push({
      severity: "error",
      code: codes.find((c) => /^E1[0-3]\.9$/.test(c)) ?? "E11.9",
      message:
        "A 'diabetes without complications' code is reported together with a diabetes complication code.",
      suggestion: "Remove E11.9 (or E10.9); report only the specific complication codes.",
    });
  if (has(/^Z68\./) && !has(/^(E66\.|E40|E41|E42|E43|E44|E45|E46|R63\.[04]|E64\.|E65)/))
    out.push({
      severity: "warning",
      code: codes.find((c) => /^Z68\./.test(c)) ?? "Z68",
      message:
        "A BMI (Z68.-) code is reported without an associated weight diagnosis (obesity, overweight, underweight or malnutrition) documented by the provider.",
      suggestion:
        "BMI codes are secondary only. Add the provider-documented weight diagnosis or remove Z68.-.",
    });

  // ---- Uncertain diagnoses (professional / outpatient setting) ----
  if (!opts.inpatient) {
    for (const d of dx) {
      const c = d.code.toUpperCase();
      if (/^[RZ]/.test(c)) continue; // symptom and status codes are the correct fallback
      const q = d.quote ?? d.text;
      if (
        /\b(possible|probable|suspected|suspicious for|rule[- ]?out|r\/o|questionable|cannot (rule|exclude)|versus|vs\.?)\b/i.test(
          q,
        )
      )
        out.push({
          severity: "error",
          code: c,
          message: `${c} is supported only by uncertain wording ("${q.slice(0, 90)}"). Outpatient/professional rules do not allow coding probable, suspected or rule-out diagnoses.`,
          suggestion:
            "Code the documented sign/symptom instead, or query the provider for a confirmed diagnosis.",
        });
      else if (/\b(likely|consistent with|suggestive of|compatible with|appears to)\b/i.test(q))
        out.push({
          severity: "warning",
          code: c,
          message: `${c} rests on soft wording ("${q.slice(0, 90)}"). 'Likely' and 'consistent with' count as uncertain in outpatient coding.`,
          suggestion:
            "Confirm the provider documented the diagnosis definitively, otherwise code the symptom.",
        });
    }
  }

  // ---- Symptoms attributed to an already-coded disease (integral symptoms) ----
  for (const d of dx) {
    const c = d.code.toUpperCase();
    if (
      /^R(53\.8|53\.1|63\.|06\.0|60\.|11\.|10\.|19\.7)/.test(c) &&
      /\b(due to|secondary to|attributed to|multifactorial|result of|caused by)\b/i.test(d.text)
    )
      out.push({
        severity: "info",
        code: c,
        message: `${c} is attributed to another condition in the note. Symptoms routinely associated with a coded disease are not reported separately (guideline I.B.5).`,
        suggestion:
          "Keep it only if the symptom is not integral to the disease and the provider addressed it separately.",
      });
  }
  return out;
}
