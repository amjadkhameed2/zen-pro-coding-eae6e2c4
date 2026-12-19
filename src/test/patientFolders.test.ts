import { describe, expect, it } from "vitest";
import {
  buildFolderTree,
  filterCases,
  folderPath,
  safeFolderName,
  uniqueName,
  type FolderCase,
} from "@/lib/patient-folders";
import { BUY_EMAIL, buildBuyMailto, searchPlans } from "@/lib/plans";

const c = (
  id: string,
  patient: string | null,
  dos: string | null,
  created = "2026-12-19T10:00:00Z",
): FolderCase => ({
  id,
  title: `chart-${id}.pdf`,
  patient_ref: patient,
  date_of_service: dos,
  created_at: created,
  status: "coded",
  payer: "Medicare Part B",
});

describe("patient folders (Year / Month / Date / Patient)", () => {
  it("files a case under year, month, date of service and patient name", () => {
    expect(folderPath(c("1", "Jane Doe", "2026-03-07"))).toBe(
      "2026/03 - March/2026-03-07/Jane Doe",
    );
  });

  it("falls back to the upload date when there is no date of service", () => {
    expect(folderPath(c("1", "Jane Doe", null, "2025-11-02T23:59:00Z"))).toBe(
      "2025/11 - November/2025-11-02/Jane Doe",
    );
  });

  it("uses an Unassigned patient folder when the name is missing", () => {
    expect(folderPath(c("1", "  ", "2026-01-15"))).toContain("Unassigned patient");
  });

  it("strips characters that are illegal in folder names", () => {
    expect(safeFolderName('Doe/Jane: "A|B"?')).toBe("Doe Jane A B");
    expect(safeFolderName("///")).toBe("Unnamed");
  });

  it("groups several patients and cases, newest first, patients A-Z", () => {
    const tree = buildFolderTree([
      c("1", "Zed Zimmer", "2026-12-19"),
      c("2", "Amy Adams", "2026-12-19"),
      c("3", "Amy Adams", "2026-12-19"),
      c("4", "Old Timer", "2025-01-05"),
    ]);
    expect(tree.map((y) => y.name)).toEqual(["2026", "2025"]);
    const day = tree[0]!.months[0]!.dates[0]!;
    expect(day.name).toBe("2026-12-19");
    expect(day.patients.map((p) => p.name)).toEqual(["Amy Adams", "Zed Zimmer"]);
    expect(day.patients[0]!.cases).toHaveLength(2);
    expect(tree[0]!.caseCount).toBe(3);
  });

  it("searches by patient name, payer and folder path", () => {
    const all = [c("1", "Jane Doe", "2026-03-07"), c("2", "John Smith", "2026-04-01")];
    expect(filterCases(all, "jane").map((x) => x.id)).toEqual(["1"]);
    expect(filterCases(all, "medicare").length).toBe(2);
    expect(filterCases(all, "2026-04").map((x) => x.id)).toEqual(["2"]);
    expect(filterCases(all, "nobody")).toEqual([]);
  });

  it("keeps duplicate file names unique inside a ZIP folder", () => {
    const taken = new Set<string>();
    expect(uniqueName("a.pdf", taken)).toBe("a.pdf");
    expect(uniqueName("a.pdf", taken)).toBe("a (2).pdf");
    expect(uniqueName("a.pdf", taken)).toBe("a (3).pdf");
  });
});

describe("paid plans + buy by email", () => {
  it("sends purchase requests to the owner's email", () => {
    const link = buildBuyMailto({ name: "Professional" });
    expect(BUY_EMAIL).toBe("samdevid02062023@gmail.com");
    expect(link.startsWith("mailto:samdevid02062023@gmail.com?subject=")).toBe(true);
    expect(decodeURIComponent(link)).toContain("Professional plan");
  });

  it("searches plan details", () => {
    expect(searchPlans("").length).toBe(3);
    expect(searchPlans("ncci").map((p) => p.id)).toEqual(["professional"]);
    expect(searchPlans("unlimited seats").map((p) => p.id)).toEqual(["enterprise"]);
    expect(searchPlans("zzzz")).toEqual([]);
  });
});
