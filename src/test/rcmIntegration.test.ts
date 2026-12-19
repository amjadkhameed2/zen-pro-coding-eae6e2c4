import { describe, expect, it, vi } from "vitest";
import { zipSync, strToU8 } from "fflate";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("../lib/turso.server", () => ({ getTurso: async () => null }));

import { runRcmRules } from "../lib/rcm/rcm-checks";
import {
  parseCsv,
  parseManifest,
  readZip,
  looksLikeFullProject,
} from "../lib/rcm/upgrade-packs.server";
import { deidentify, reidentifyDeep } from "../lib/rcm/deidentify";

describe("rcm-checks", () => {
  it("flags Excludes1, orphan add-on and upcoded E/M", () => {
    const r = runRcmRules({
      report: {
        diagnoses: [
          { icd10_cm: "E11.9", icd10_description: "Type 2 diabetes" },
          { icd10_cm: "E10.9", icd10_description: "Type 1 diabetes" },
        ],
        procedures: [
          { line_number: 1, cpt: "99215", description: "Office visit" },
          { line_number: 2, cpt: "11103", description: "Biopsy each additional lesion" },
        ],
      },
      extracted: {
        mdm_inputs: {
          problems: [{ type: "stable_chronic" }],
          data: {},
          risk: { prescription_drug_management: true },
        },
      },
    });
    const areas = r.findings.map((f) => f.area);
    expect(areas).toContain("excludes1");
    expect(areas).toContain("addon");
    expect(r.findings.find((f) => f.area === "em_level")?.severity).toBe("error");
    expect(r.em?.recommended.code).toBe("99213");
  });

  it("flags a coded diagnosis the context layer says not to code", () => {
    const r = runRcmRules({
      report: {
        diagnoses: [
          {
            icd10_cm: "I21.9",
            icd10_description: "Acute myocardial infarction",
            evidence_quote: "rule out MI",
          },
        ],
        procedures: [],
      },
      extracted: {
        assessment: [
          {
            problem: "myocardial infarction",
            coding_action: "code_symptoms_instead",
            context_rationale: "rule-out outpatient",
          },
        ],
      },
    });
    expect(r.findings.some((f) => f.area === "context")).toBe(true);
  });
});

describe("upgrade packs", () => {
  const manifest = {
    name: "t",
    version: "1",
    entries: [{ type: "rules", kind: "addon_codes", path: "rules/a.json" }],
  };
  it("reads a valid zip and manifest", () => {
    const zip = zipSync({
      "manifest.json": strToU8(JSON.stringify(manifest)),
      "rules/a.json": strToU8("[]"),
    });
    const files = readZip(zip);
    expect(parseManifest(files).name).toBe("t");
    expect(looksLikeFullProject(files)).toBe(false);
  });
  it("rejects path traversal and bad manifests", () => {
    expect(() => readZip(zipSync({ "../evil.txt": strToU8("x") }))).toThrow(/Unsafe/);
    const bad = zipSync({
      "manifest.json": strToU8(
        JSON.stringify({ name: "x", version: "1", entries: [{ type: "rules", path: "../x" }] }),
      ),
    });
    expect(() => parseManifest(readZip(bad))).toThrow(/Invalid manifest entry/);
    expect(() => parseManifest(readZip(zipSync({ "a.txt": strToU8("x") })))).toThrow(/manifest/);
  });
  it("detects a full project zip", () => {
    const zip = zipSync({ "proj/package.json": strToU8("{}"), "proj/src/a.ts": strToU8("x") });
    expect(looksLikeFullProject(readZip(zip))).toBe(true);
  });
  it("parses quoted CSV", () => {
    expect(parseCsv('code,max_units,rationale\n99213,1,"a, b"\n')).toEqual([
      { code: "99213", max_units: "1", rationale: "a, b" },
    ]);
  });
});

describe("privacy round trip", () => {
  it("restores identifiers and true dates after the AI step", () => {
    const text =
      "Patient: John Smith, DOB 03/14/1960, MRN: 88231. Seen on 2026-01-10 for hypertension.";
    const d = deidentify(text, { dateMode: "shift" });
    expect(d.text).not.toMatch(/John Smith|88231/);
    const fake = {
      patient:
        "see " + d.vault.find((v) => v.type.startsWith("PATIENT") || v.type === "NAME")?.token,
      note: d.text,
    };
    const back = reidentifyDeep(fake, d.vault);
    expect(back.note).toContain("John Smith");
  });
});

import { readFileSync } from "node:fs";
import { parseTabularExcludes1 } from "../lib/rcm/icd10-excludes";
describe("sample pack", () => {
  it("is a valid pack and its XML yields Excludes1 rules", () => {
    const files = readZip(new Uint8Array(readFileSync("upgrade-packs/sample-pack.zip")));
    const m = parseManifest(files);
    expect(m.entries.length).toBe(4);
    const rules = parseTabularExcludes1(
      new TextDecoder().decode(files["data/icd10cm_tabular_sample.xml"]),
    );
    expect(rules.some((r) => r.code === "E11" && r.excludes === "E08")).toBe(true);
    expect(rules.some((r) => r.code === "E11" && r.excludes === "E10")).toBe(true);
  });
});
