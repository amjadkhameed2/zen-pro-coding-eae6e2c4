import { describe, expect, it } from "vitest";
import { filterCodingReferences } from "@/lib/code-references";

describe("filterCodingReferences", () => {
  it("keeps HTTPS results from CMS.gov and AAPC and rejects lookalike or unrelated hosts", () => {
    const references = filterCodingReferences([
      { title: "CMS", url: "https://www.cms.gov/medicare/coding", snippet: " CMS rules " },
      { title: "AAPC", url: "https://www.aapc.com/codes/cpt-codes", snippet: " CPT details " },
      { title: "Lookalike", url: "https://cms.gov.evil.example/code", snippet: "untrusted" },
      { title: "Insecure", url: "http://cms.gov/code", snippet: "insecure" },
      { title: "Other", url: "https://example.com/code", snippet: "unrelated" },
    ]);

    expect(references.map((reference) => new URL(reference.url).hostname)).toEqual([
      "www.cms.gov",
      "www.aapc.com",
    ]);
  });
});
