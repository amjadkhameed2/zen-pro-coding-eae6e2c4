import { describe, expect, it } from "vitest";
import {
  deidentify,
  reidentify,
  shiftIsoDate,
  unshiftIsoDate,
  findResidualIdentifiers,
  parseDateString,
} from "@/lib/rcm/deidentify";

const NOTE = `Patient Name: John Doe
MRN: 88412  DOB: 04/12/1978  DOS: 10/05/2026
Seen at City Clinic by Dr. Patel. Phone (555) 123-4567, fax 555-987-6543, email john.doe@example.com
SSN 123-45-6789. Lives at 221 Baker Street, Apt 4, Springfield, IL 62704.
Patient works at ABC Textile Mills and was referred by Dr. Tariq's clinic in Johar Town.
Mr. Doe denies chest pain. Father: Robert Doe had CAD. 93 year old female also seen.
Lisinopril 10 mg PO daily; CPT 99214, ICD-10 I10; follow-up 10/19/2026.`;

describe("deidentify", () => {
  const out = deidentify(NOTE, { offsetDays: 19 });

  it("removes direct identifiers", () => {
    for (const s of [
      "John Doe",
      "88412",
      "john.doe@example.com",
      "123-45-6789",
      "(555) 123-4567",
      "555-987-6543",
      "Baker Street",
      "62704",
    ])
      expect(out.text).not.toContain(s);
    expect(findResidualIdentifiers(out.text)).toEqual([]);
  });

  it("removes indirect narrative identifiers", () => {
    for (const s of ["ABC Textile Mills", "Tariq", "Johar Town", "City Clinic", "Patel"])
      expect(out.text).not.toContain(s);
  });

  it("keeps clinical content untouched (codes, doses)", () => {
    expect(out.text).toContain("Lisinopril 10 mg PO daily");
    expect(out.text).toContain("CPT 99214");
    expect(out.text).toContain("I10");
    expect(out.text).toContain("denies chest pain");
  });

  it("shifts dates consistently so intervals are preserved", () => {
    expect(out.text).toContain("2026-10-24"); // 10/05/2026 + 19
    expect(out.text).toContain("2026-11-07"); // 10/19/2026 + 19 => 14-day gap kept
    expect(out.text).toContain("1978-05-01"); // DOB + 19
    expect(shiftIsoDate("2026-10-24", -19)).toBe("2026-10-05");
    expect(unshiftIsoDate("2026-10-24", 19)).toBe("2026-10-05");
  });

  it("collapses ages over 89", () => {
    expect(out.text).toContain("90+ year old");
  });

  it("uses the same token for repeated names (Mr. Doe -> same patient token)", () => {
    const patient = out.vault.find((v) => v.original === "John Doe");
    expect(patient).toBeTruthy();
    expect(out.text.split(patient!.token).length).toBeGreaterThan(1);
    expect(out.text).not.toMatch(/\bDoe\b/);
  });

  it("round-trips through the vault", () => {
    const back = reidentify(out.text, out.vault);
    expect(back).toContain("John Doe");
    expect(back).toContain("88412");
    expect(back).toContain("10/05/2026");
    expect(back).toContain("04/12/1978");
  });

  it("supports strict token mode (no real or shifted dates)", () => {
    const t = deidentify("DOB 04/12/1978, seen 10/05/2026.", { dateMode: "token" });
    expect(t.text).not.toMatch(/\d{4}/);
    expect(t.text).toMatch(/DOB_01/);
    expect(t.text).toMatch(/DOS_01/);
  });

  it("reuses an existing vault across documents", () => {
    const a = deidentify("Patient Name: Jane Roe seen 01/02/2026", { offsetDays: 5 });
    const b = deidentify("Ms. Roe follow-up 01/09/2026", {
      offsetDays: a.offsetDays,
      existingVault: a.vault,
    });
    const tok = a.vault.find((v) => v.original === "Jane Roe")!.token;
    expect(b.text).toContain(tok);
    expect(b.text).toContain("2026-01-14");
  });

  it("parses common date formats", () => {
    expect(parseDateString("October 5, 2026")).toEqual({ y: 2026, m: 10, d: 5 });
    expect(parseDateString("5 Oct 2026")).toEqual({ y: 2026, m: 10, d: 5 });
    expect(parseDateString("2026-10-05")).toEqual({ y: 2026, m: 10, d: 5 });
    expect(parseDateString("13/02/2026")).toEqual({ y: 2026, m: 2, d: 13 });
    expect(parseDateString("99/99/2026")).toBeNull();
  });
});

describe("deidentify extras", () => {
  it("handles ALL-CAPS form fields and does not swallow following labels", () => {
    const r = deidentify(
      "PATIENT NAME: JOHN DOE  DOB: 01/02/1960\nName: Jane Roe DOS: 03/04/2026",
      { offsetDays: 3 },
    );
    expect(r.text).not.toMatch(/JOHN|DOE|Jane|Roe/);
    expect(r.text).toContain("DOB:");
    expect(r.text).toContain("DOS:");
  });
});

describe("gate does not trip on its own tokens", () => {
  it("colon-labelled IDs are replaced and pass the gate", () => {
    const o = deidentify(
      "Member ID: TEST-000004\nMRN: TEST-000009\nSSN: unknown\nPolicy Number: N/A",
      { offsetDays: 3 },
    );
    expect(o.text).not.toContain("TEST-0000");
    expect(findResidualIdentifiers(o.text)).toEqual([]);
  });
  it("still blocks an unredacted alphabetic ID", () =>
    expect(findResidualIdentifiers("MRN: ABCDEF")).toContain("LABELLED_ID"));
});
