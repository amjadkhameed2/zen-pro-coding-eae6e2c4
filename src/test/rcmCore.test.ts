import { describe, expect, it } from "vitest";
import { parseEra, summarizeOutcome, classifyCarc } from "@/lib/rcm/carc-rarc";
import {
  buildMemoryKeys,
  ageBandOf,
  inferPlanType,
  gradeMemory,
  codeYearsForDos,
  validUntilFor,
  keyString,
} from "@/lib/rcm/memory-key";
import {
  isCriticalToken,
  reviewLine,
  reviewPage,
  normalizeCheckboxes,
} from "@/lib/rcm/ocr-confidence";
import { computeScores, locateEvidence, estimateRvu } from "@/lib/rcm/clean-claim-score";
import { localConcept } from "@/lib/rcm/snomed-local";
import { buildPhysicianQueries } from "@/lib/rcm/physician-query";
import { deidentify, reidentifyDeep } from "@/lib/rcm/deidentify";

describe("CARC/RARC", () => {
  it("classifies the architecture-guide examples", () => {
    expect(classifyCarc("CO", "16").signal).toBe("admin_gap");
    expect(classifyCarc("CO", "252").signal).toBe("admin_gap");
    expect(classifyCarc("CO", "45").signal).toBe("informational");
    expect(classifyCarc("CO", "50").signal).toBe("negative_example");
    expect(classifyCarc("CO", "96").signal).toBe("negative_example");
    expect(classifyCarc("PR", "1").signal).toBe("informational");
  });
  it("parses an X12 835 and builds learning signals per line", () => {
    const era =
      "CLP*A1*1*300*100*0~SVC*HC:99214*150*100**1~CAS*CO*45*50~SVC*HC:20610:RT*150*0**1~CAS*CO*50*150~LQ*HE*N115~";
    const p = parseEra(era);
    expect(p.lines).toHaveLength(2);
    const s = summarizeOutcome(p);
    expect(s.outcome).toBe("partially_paid");
    expect(s.signals.find((x) => x.code === "99214")?.signal).toBe("trusted");
    expect(s.signals.find((x) => x.code === "20610")?.signal).toBe("negative_example");
    expect(s.notes.join(" ")).toMatch(/CO-45/);
  });
  it("missing-documentation denial is an admin gap, not a coding error", () => {
    const s = summarizeOutcome(parseEra("Denied CO-252 N29"));
    expect(s.outcome).toBe("denied_admin");
    expect(s.signals.some((x) => x.signal === "negative_example")).toBe(false);
  });
});

describe("memory key", () => {
  const base = {
    payer: "UnitedHealthcare",
    planType: "commercial" as const,
    pos: "11",
    ageBand: "40-64" as const,
    gender: "F" as const,
    snomedSet: ["b", "a"],
    cptSet: ["99214"],
    cptYear: 2026,
    icdFiscalYear: 2026,
  };
  it("is order independent and sensitive to POS / plan / age", async () => {
    const a = await buildMemoryKeys(base);
    const b = await buildMemoryKeys({ ...base, snomedSet: ["a", "b"] });
    expect(a.keyHash).toBe(b.keyHash);
    expect((await buildMemoryKeys({ ...base, pos: "21" })).keyHash).not.toBe(a.keyHash);
    expect(
      (await buildMemoryKeys({ ...base, planType: "medicare_advantage" })).contextHash,
    ).not.toBe(a.contextHash);
    expect((await buildMemoryKeys({ ...base, cptSet: ["99215"] })).contextHash).toBe(a.contextHash);
    expect(keyString(base, true)).toContain("cpt=99214");
  });
  it("age bands, plan inference, code years and expiry", () => {
    expect(ageBandOf(66)).toBe("65-74");
    expect(inferPlanType("Humana Medicare Advantage")).toBe("medicare_advantage");
    expect(codeYearsForDos("2026-10-05")).toEqual({ cptYear: 2026, icdFiscalYear: 2027 });
    expect(validUntilFor(2026, 2026)).toBe("2026-09-30");
    expect(
      gradeMemory([{ kind: "trusted", paid_count: 3, denied_count: 0, valid_until: "2999-01-01" }]),
    ).toBe("trusted");
    expect(
      gradeMemory([{ kind: "trusted", paid_count: 3, denied_count: 0, valid_until: "2000-01-01" }]),
    ).toBe("unknown");
    expect(
      gradeMemory([{ kind: "negative", paid_count: 0, denied_count: 1, valid_until: null }]),
    ).toBe("cautionary");
  });
});

describe("OCR confidence", () => {
  const w = (text: string, confidence: number) => ({ text, confidence });
  it("weights critical fields", () => {
    for (const t of ["10", "mg", "Left", "Rt", "I10", "99214", "8.9%"])
      expect(isCriticalToken(t)).toBe(true);
    expect(isCriticalToken("patient")).toBe(false);
  });
  it("reproduces the guide: agreement accepts, dose disagreement flags the line", () => {
    const ok = reviewLine(
      { words: [w("Rt", 92), w("knee", 88)] },
      { words: [w("Rt", 92), w("knee", 90)] },
      0,
    );
    expect(ok.status).toBe("accepted");
    const bad = reviewLine(
      { words: [w("Metformin", 97), w("10", 90), w("mg", 96)] },
      { words: [w("Metformin", 97), w("16", 80), w("mg", 96)] },
      1,
    );
    expect(bad.status).toBe("needs_review");
    expect(bad.issues[0]).toMatchObject({
      pass1: "10",
      pass2: "16",
      critical: true,
      reason: "engines_disagree",
    });
  });
  it("low confidence without a second pass is queued, not guessed", () => {
    const r = reviewPage([{ words: [w("100", 70), w("mg", 99)] }], null);
    expect(r.flagged).toHaveLength(1);
    expect(r.criticalFlags).toBe(1);
  });
  it("normalises checkbox glyphs", () => {
    const r = normalizeCheckboxes("[x] Diabetes  [ ] Asthma  ☑ HTN  ☐ COPD  [-] Other");
    expect(r).toMatchObject({ checked: 2, unchecked: 2, ambiguous: 1 });
  });
});

describe("clean claim score + evidence + RVU", () => {
  it("breaks the score down and caps it when errors exist", () => {
    const s = computeScores({
      findings: [{ severity: "error", area: "ncci", message: "x" }],
      documentationGaps: [{ severity: "high" }],
      procedureCount: 2,
      proceduresWithSupportingDx: 2,
      unresolvedOcrFlags: 1,
      unverifiedEvidence: 0,
    });
    expect(s.coding_accuracy.score).toBe(85);
    expect(s.documentation.score).toBe(80);
    expect(s.overall).toBeLessThan(90);
    expect(s.label).toBe("Fix before submitting");
  });
  it("uses verified LCD coverage when available", () => {
    const s = computeScores({
      findings: [],
      documentationGaps: [],
      procedureCount: 2,
      proceduresWithSupportingDx: 2,
      lcdChecked: { checked: 2, covered: 1 },
      unresolvedOcrFlags: 0,
      unverifiedEvidence: 0,
    });
    expect(s.medical_necessity).toMatchObject({ score: 50, verified: true });
  });
  it("locates evidence lines and detects invented quotes", () => {
    const text = "HPI line\nA1C 8.9%, started Metformin 500mg\nplan";
    const r = locateEvidence(text, [
      { code: "E11.65", quote: "A1C 8.9%, started Metformin 500mg" },
      { code: "I10", quote: "uncontrolled hypertension" },
    ]);
    expect(r[0]).toMatchObject({ line: 2, verified: true });
    expect(r[1]).toMatchObject({ line: null, verified: false });
  });
  it("estimates allowed amount from RVUs with MPPR", () => {
    const e = estimateRvu({
      conversionFactor: 30,
      pos: "11",
      lines: [
        { line: 1, code: "A", units: 1, modifiers: [], cms: { non_facility_total: 3 } },
        { line: 2, code: "B", units: 1, modifiers: ["51"], cms: { non_facility_total: 1 } },
      ],
    });
    expect(e.items[0]!.allowed).toBe(90);
    expect(e.items[1]!.allowed).toBe(15);
    expect(e.total).toBe(105);
  });
});

describe("misc", () => {
  it("local SNOMED dictionary", () => {
    expect(localConcept("HTN")).toMatchObject({
      snomed: "38341003",
      canonical: "hypertensive disorder",
    });
    expect(localConcept("zzz")).toBeNull();
  });
  it("physician queries are non-leading templates", () => {
    const q = buildPhysicianQueries([
      { severity: "high", issue: "Laterality of knee pain not documented" },
    ]);
    expect(q[0]!.options).toContain("Unable to determine");
  });
  it("restores structured JSON with ISO dates", () => {
    const d = deidentify("Patient Name: Jane Roe DOS: 10/05/2026", { offsetDays: 9 });
    const restored = reidentifyDeep(
      { date_of_service: "2026-10-14", patient_ref: "PATIENT_01", note: "seen 2026-10-14" },
      d.vault,
    );
    expect(restored.date_of_service).toBe("2026-10-05");
    expect(restored.patient_ref).toBe("Jane Roe");
    expect(restored.note).toContain("10/05/2026");
  });
});
