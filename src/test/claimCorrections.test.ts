import { describe, it, expect } from "vitest";
import fs from "node:fs";
import {
  applyClaimCorrections,
  countDestroyedLesions,
  lineHasSupportingDx,
} from "@/lib/rcm/claim-corrections";
import { claimLines, finalizeReport } from "@/lib/rcm/claim-review";
import { trimMedicalText } from "@/lib/ocr/medicalFilter";

const FIXTURE = process.env["FAKE_MR_PATH"] ?? "";
const dxList = [
  "E11.65",
  "E11.42",
  "E11.22",
  "N18.32",
  "E11.649",
  "I12.9",
  "R05.3",
  "E78.5",
  "E66.811",
  "Z68.34",
  "L57.0",
  "N40.0",
  "R53.83",
  "Z79.4",
];
const mk = (procs: Array<{ cpt: string; mods?: string[]; units?: number; ptr: number[] }>) => ({
  diagnoses: dxList.map((c) => ({ icd10_cm: c })),
  primary_diagnosis_index: 1,
  procedures: procs.map((p, i) => ({
    line_number: i + 1,
    cpt: p.cpt,
    hcpcs: null,
    description: "x",
    modifiers: (p.mods ?? []).map((code) => ({ code })),
    units: { value: p.units ?? 1 },
    dx_pointers: p.ptr,
    place_of_service: "11",
  })),
});
const note = (n: string) =>
  `PROCEDURE\nDestruction of premalignant lesions by cryotherapy (liquid nitrogen): ${n} actinic keratoses (1 forehead, 2 scalp). Tolerated well.\n`;
const summary = (r: Record<string, unknown>) =>
  claimLines(r).map(
    (l) => `${l.code}${l.modifiers.length ? "-" + l.modifiers.join("-") : ""}x${l.units}`,
  );

describe("lesion count", () => {
  it("counts", () => {
    expect(countDestroyedLesions(note("3")).count).toBe(3);
    expect(
      countDestroyedLesions(
        "Cryotherapy performed. Actinic keratoses x4 destroyed with liquid nitrogen.",
      ).count,
    ).toBe(4);
    expect(countDestroyedLesions("Liquid nitrogen applied to two actinic keratoses.").count).toBe(
      2,
    );
  });
  it("ambiguous counts are not guessed", () => {
    const t =
      "Cryotherapy: 3 actinic keratoses destroyed.\nDestroyed 5 lesions with liquid nitrogen.";
    expect(countDestroyedLesions(t).count).toBeNull();
    const r = applyClaimCorrections(
      mk([
        { cpt: "17000", ptr: [11] },
        { cpt: "17004", ptr: [11] },
      ]),
      t,
    );
    expect(summary(r.report)).toEqual(["17000x1", "17004x1"]);
    expect(r.findings.some((f) => f.severity === "warning")).toBe(true);
  });
  it("17004 + 17000 for 3 lesions becomes 17000 + 17003 x2", () => {
    const r = applyClaimCorrections(
      mk([
        { cpt: "99214", mods: ["25"], ptr: [2] },
        { cpt: "17000", ptr: [12] },
        { cpt: "17004", ptr: [12] },
      ]),
      note("3"),
    );
    expect(summary(r.report)).toEqual(["99214-25x1", "17000x1", "17003x2"]);
    expect(r.corrections.some((c) => c.kind === "lesion_count")).toBe(true);
  });
  it("2, 14 and 15 lesions", () => {
    expect(
      summary(applyClaimCorrections(mk([{ cpt: "17000", ptr: [11] }]), note("2")).report),
    ).toEqual(["17000x1", "17003x1"]);
    expect(
      summary(applyClaimCorrections(mk([{ cpt: "17000", ptr: [11] }]), note("14")).report),
    ).toEqual(["17000x1", "17003x13"]);
    expect(
      summary(
        applyClaimCorrections(
          mk([
            { cpt: "17000", ptr: [11] },
            { cpt: "17003", units: 3, ptr: [11] },
          ]),
          note("15"),
        ).report,
      ),
    ).toEqual(["17004x1"]);
  });
  it("correct claim is left alone", () => {
    const r = applyClaimCorrections(
      mk([
        { cpt: "17000", ptr: [11] },
        { cpt: "17003", units: 2, ptr: [11] },
      ]),
      note("3"),
    );
    expect(r.corrections).toHaveLength(0);
  });
});

describe("procedure-diagnosis relevance", () => {
  it("re-links an AK destruction from BPH to L57.0", () => {
    const r = applyClaimCorrections(
      mk([
        { cpt: "17000", ptr: [12] },
        { cpt: "17003", units: 2, ptr: [12] },
      ]),
      note("3"),
    );
    const lines = claimLines(r.report);
    expect(
      lines.every((l) => Array.isArray(l.pointers) && (l.pointers as number[])[0] === 11),
    ).toBe(true);
    expect(lines.every((l) => lineHasSupportingDx(r.report, l))).toBe(true);
  });
  it("errors when no supporting diagnosis exists", () => {
    const rep = mk([
      { cpt: "17000", ptr: [12] },
      { cpt: "17003", units: 2, ptr: [12] },
    ]);
    (rep.diagnoses as Array<{ icd10_cm: string }>).splice(10, 1);
    const r = applyClaimCorrections(rep, note("3"));
    expect(r.findings.some((f) => f.severity === "error" && f.area === "pointer")).toBe(true);
  });
});

describe("full fake record", () => {
  const p = FIXTURE;
  const run = fs.existsSync(p) ? it : it.skip;
  run("filter keeps in-office services and the engine fixes the claim", () => {
    const text = fs.readFileSync(p, "utf8");
    const f = trimMedicalText(text);
    expect(f.text).toMatch(/electrocardiogram/i);
    expect(f.text).toMatch(/Point-of-care hemoglobin A1c/i);
    const r = applyClaimCorrections(
      mk([
        { cpt: "99214", mods: ["25"], ptr: [2, 3, 4, 7] },
        { cpt: "17000", ptr: [12] },
        { cpt: "17004", ptr: [12] },
      ]),
      text,
    );
    expect(summary(r.report)).toEqual([
      "99214-25x1",
      "17000x1",
      "17003x2",
      "93000x1",
      "83036-QW x1".replace(" ", ""),
    ]);
    const l = claimLines(r.report);
    expect(l.every((x) => lineHasSupportingDx(r.report, x) || /^99/.test(x.code))).toBe(true);
    // a second pass changes nothing (idempotent)
    expect(applyClaimCorrections(r.report, text).corrections).toHaveLength(0);
  });
});

describe("finalizeReport scrubbing", () => {
  it("never leaves 'all passed' next to open review items", () => {
    const rep = {
      scrubbing: { checks: [{ check: "NCCI", status: "PASS", detail: "ok", fix: "" }] },
      final_recommendation: { verdict: "READY_TO_BILL", statement: "ok" },
    };
    const out = finalizeReport(
      rep,
      {},
      { verdict: "FIX_FIRST", reasons: ["Error: something is wrong", "Check: look at this"] },
    ) as { scrubbing: { checks: Array<{ status: string }> } };
    expect(out.scrubbing.checks.filter((c) => c.status !== "PASS")).toHaveLength(2);
  });
});
