import { describe, expect, it } from "vitest";
import {
  findExcludes1Conflicts,
  parseTabularExcludes1,
  codeMatches,
  extractCodeTargets,
} from "@/lib/rcm/icd10-excludes";
import { checkAddOnCodes } from "@/lib/rcm/addon-codes";

describe("Excludes1", () => {
  it("matches codes, categories and ranges", () => {
    expect(codeMatches("E11.65", "E11")).toBe(true);
    expect(codeMatches("E11.65", "E08-E13")).toBe(true);
    expect(codeMatches("E14.9", "E08-E13")).toBe(false);
    expect(codeMatches("O10.011", "O10-O11")).toBe(true);
    expect(codeMatches("I10", "I11")).toBe(false);
  });
  it("flags type 1 + type 2 diabetes together", () => {
    const c = findExcludes1Conflicts(["E11.9", "E10.9", "I10"]);
    expect(c).toHaveLength(1);
    expect(c[0]!.message).toMatch(/Excludes1/);
  });
  it("does not flag codes inside the same category", () => {
    expect(findExcludes1Conflicts(["E11.9", "E11.65"])).toEqual([]);
  });
  it("extracts targets from note text", () => {
    expect(extractCodeTargets("type 1 diabetes mellitus (E10.-) and (E08-E09)")).toEqual(
      expect.arrayContaining(["E10", "E08-E09"]),
    );
  });
  it("parses the CMS tabular XML structure with inheritance", () => {
    const xml = `<ICD10CM.tabular><chapter><name>4</name><section id="E08-E13"><diag><name>E11</name><desc>Type 2 diabetes mellitus</desc>
      <excludes1><note>diabetes mellitus due to underlying condition (E08.-)</note><note>type 1 diabetes mellitus (E10.-)</note></excludes1>
      <diag><name>E11.9</name><desc>without complications</desc></diag></diag></section></chapter></ICD10CM.tabular>`;
    const rules = parseTabularExcludes1(xml);
    expect(rules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "E11", excludes: "E08" }),
        expect.objectContaining({ code: "E11", excludes: "E10" }),
      ]),
    );
    expect(findExcludes1Conflicts(["E11.9", "E10.9"], rules).length).toBe(1);
  });
});

describe("Add-on codes", () => {
  it("errors when the primary is missing", () => {
    const f = checkAddOnCodes([
      { line: 1, code: "99417" },
      { line: 2, code: "99213" },
    ]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ code: "99417", severity: "error" });
  });
  it("passes when a listed primary is present", () => {
    expect(checkAddOnCodes([{ code: "99215" }, { code: "99417" }])).toEqual([]);
    expect(checkAddOnCodes([{ code: "11102" }, { code: "11103" }])).toEqual([]);
  });
  it("warns about modifier 51 on add-ons and descriptor-based add-ons", () => {
    expect(
      checkAddOnCodes([{ code: "11102" }, { code: "11103", modifiers: ["51"] }])[0]!.severity,
    ).toBe("warning");
    expect(
      checkAddOnCodes([
        { code: "12345", description: "Repair, each additional 5 cm - each additional" },
      ])[0]!.severity,
    ).toBe("warning");
  });
  it("merges uploaded rules", () => {
    expect(
      checkAddOnCodes([{ code: "88888" }], [{ addon: "88888", primaries: ["77777"] }])[0]!.severity,
    ).toBe("error");
  });
});
