// Deterministic "missed charge" scan. Reads the (true, restored) record text and flags services that the
// note says were PERFORMED in the office but are missing from the claim. Findings only, never silent edits.

export type MissedChargeFinding = { severity: "warning"; code: string; message: string; suggestion: string };
type Billed = { code: string; modifiers: string[] };

const NOT_PERFORMED = /\b(order(ed)?|will (be )?(obtain|perform|order|do|repeat)|schedul|to be (done|performed)|referr|outside|send out|sent out|if needed|consider|deferred|pending|next (week|visit))\b/i;
const PERFORMED = /\b(obtained|performed|resulted|done|tracing|interpreted|in[- ]office|in office|today|analy[sz]er|clia)\b/i;

export function scanMissedCharges(text: string, billed: Billed[]): MissedChargeFinding[] {
  const out: MissedChargeFinding[] = [];
  const codes = new Set(billed.map((b) => b.code.toUpperCase()));
  const has = (...c: string[]) => c.some((x) => codes.has(x));
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // 12-lead ECG performed and/or interpreted in the office
  const ecg = lines.find((l) => /\b(electrocardiogram|ecg|ekg)\b/i.test(l) && PERFORMED.test(l) && !NOT_PERFORMED.test(l) && !/\b(prior|previous|old|last|repeat)\s+(ecg|ekg|electrocardiogram)\b|\bhistory of (an? )?(ecg|ekg|electrocardiogram)\b|\b(ecg|ekg) in (19|20)\d\d\b/i.test(l));
  if (ecg && !has("93000", "93005", "93010")) {
    const interp = /interpret|read by|report/i.test(ecg);
    const tracing = /tracing|obtained|performed/i.test(ecg);
    const code = interp && tracing ? "93000" : interp ? "93010" : "93005";
    out.push({ severity: "warning", code, message: `Possible missed charge: an ECG appears to have been done in the office ("${ecg.slice(0, 110)}") but no ECG code (93000/93005/93010) is on the claim.`, suggestion: `Add ${code}${code === "93000" ? " (tracing + interpretation and report)" : ""} if a written interpretation and report exist in the chart.` });
  }

  // Point-of-care HbA1c
  const a1c = lines.find((l) => /\b(point[- ]of[- ]care|poc|in[- ]office|clia[- ]waived)\b/i.test(l) && /\b(hemoglobin a1c|hba1c|a1c)\b/i.test(l) && PERFORMED.test(l) && !NOT_PERFORMED.test(l.replace(/\bordered\b(?=[^.]*3 months)/i, "")));
  if (a1c) {
    const bill = billed.find((b) => b.code.toUpperCase() === "83036");
    if (!bill && !has("83037"))
      out.push({ severity: "warning", code: "83036", message: `Possible missed charge: a point-of-care HbA1c was resulted in the office ("${a1c.slice(0, 110)}") but 83036 is not on the claim.`, suggestion: "Add 83036" + (/clia[- ]waived|waived/i.test(a1c) ? "-QW (CLIA-waived test)." : ".") });
    else if (bill && /clia[- ]waived|waived/i.test(a1c) && !bill.modifiers.map((m) => m.toUpperCase()).includes("QW"))
      out.push({ severity: "warning", code: "83036", message: "83036 is billed for a CLIA-waived point-of-care test without modifier QW.", suggestion: "Append modifier QW." });
  }

  // Venipuncture done in the office
  const vp = lines.find((l) => /\bvenipuncture\b|\bblood (was )?drawn\b/i.test(l) && /\b(performed|today|in[- ]office|in office)\b/i.test(l) && !NOT_PERFORMED.test(l) && !/\bnot (performed|done)\b/i.test(l));
  if (vp && !has("36415", "36416"))
    out.push({ severity: "warning", code: "36415", message: `Possible missed charge: venipuncture documented ("${vp.slice(0, 110)}") but 36415 is not on the claim.`, suggestion: "Add 36415 if the draw was done by the practice (not billed by an outside lab)." });

  return out;
}
