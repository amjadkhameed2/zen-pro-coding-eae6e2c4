// Deterministic second opinion on the AI's ICD-10-CM picks. The model's output varies from run to run,
// so a few well-known, high-frequency mistakes are re-checked here from the code and the evidence quote alone.
// These are findings (warnings/errors with a suggested code), never silent rewrites.

export type DxGuardFinding = { severity: "error" | "warning"; code: string; message: string; suggestion: string };
type Dx = { code: string; text: string };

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
export function checkDxGuards(dx: Dx[]): DxGuardFinding[] {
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
      if ((c === "E66.01" || c === "E66.2") && ((bmi !== null && bmi < 40) || cls === "1" || cls === "2") && !/morbid|severe/i.test(t))
        out.push({ severity: "error", code: c, message: `${c} is morbid (severe) obesity, but the note documents ${cls ? `class ${cls}` : "a BMI under 40"}${bmi !== null ? ` (BMI ${bmi})` : ""}.`, suggestion: cls && OBESITY_CLASS[cls] ? `Use ${OBESITY_CLASS[cls]} (obesity class ${cls}, valid from 10/01/2024).` : "Use the class-specific code (E66.811/E66.812/E66.813) or E66.9, not morbid obesity." });
      else if (c === "E66.9" && cls && OBESITY_CLASS[cls])
        out.push({ severity: "warning", code: c, message: `Obesity class ${cls} is documented, so the class-specific code is available.`, suggestion: `Use ${OBESITY_CLASS[cls]} instead of E66.9 for dates of service on or after 10/01/2024.` });
      if (!has(/^Z68\./) && bmi !== null && bmi >= 19)
        out.push({ severity: "warning", code: c, message: `BMI ${bmi} is documented with obesity but no Z68.- BMI code is reported.`, suggestion: "Add the matching Z68 BMI code as a secondary diagnosis (e.g. BMI 34.0-34.9 = Z68.34)." });
    }

    // Chronic cough
    if (c === "R05.9" && /\b(chronic|persistent)\b|\b([3-9]|\d{2,})\s*(months?|mos?)\b|\b([89]|\d{2,})\s*weeks?\b/i.test(t))
      out.push({ severity: "warning", code: c, message: "Cough is documented as chronic or lasting 8 weeks or longer.", suggestion: "Use R05.3 (chronic cough). R05.9 is for unspecified duration." });

    // Diabetic neuropathy specificity
    if (c === "E11.40" && /peripheral|poly/i.test(t))
      out.push({ severity: "warning", code: c, message: "Peripheral or poly-neuropathy is documented.", suggestion: "Use E11.42 (type 2 diabetes with diabetic polyneuropathy) instead of E11.40." });
    if (c === "E10.40" && /peripheral|poly/i.test(t))
      out.push({ severity: "warning", code: c, message: "Peripheral or poly-neuropathy is documented.", suggestion: "Use E10.42 instead of E10.40." });

    // Hypoglycemia in a diabetic patient
    if (/^E16\.[012]$/.test(c) && has(/^E1[013]\./))
      out.push({ severity: "error", code: c, message: `${c} is reported together with a diabetes code. Hypoglycemia in a diabetic patient is coded inside the diabetes category.`, suggestion: /coma/i.test(t) && !/without coma/i.test(t) ? "Use E11.641 (with coma)." : "Use E11.649 (type 2 with hypoglycemia without coma), and query the provider if the episode was in the past and not addressed at this visit." });
    if (/^E1[013]\.64/.test(c) && /\b(recent|past|prior|history of|resolved)\b/i.test(t))
      out.push({ severity: "warning", code: c, message: "Hypoglycemia described as a past episode. Code it only if it was addressed or managed at this encounter.", suggestion: "Physician query: was the hypoglycemia evaluated or treated at this visit?" });
  }
  // Diabetes documented as hyperglycemic / uncontrolled with hyperglycemia but no ".65" code
  const dm = codes.find((c) => /^E1[013]\./.test(c));
  if (dm && /hyperglyc/i.test(allText) && !has(/^E1[013]\.65$/))
    out.push({ severity: "warning", code: dm, message: "Diabetes is documented with hyperglycemia (e.g. 'uncontrolled with hyperglycemia') but no diabetes-with-hyperglycemia code is reported.", suggestion: `Add ${dm.slice(0, 3)}.65 (diabetes mellitus with hyperglycemia).` });
  return out;
}
