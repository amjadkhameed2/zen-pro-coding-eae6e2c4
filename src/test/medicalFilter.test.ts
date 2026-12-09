import { describe, expect, it } from "vitest";
import { trimMedicalText } from "@/lib/ocr/medicalFilter";

const header = "ACME MEDICAL CENTER\nFax: 555-1212\n";
const footer = (n: number) => `\nCONFIDENTIAL PATIENT RECORD\nPage ${n} of 3`;

const pages = [
  `${header}Patient Name: John Doe\nDOB: 01/02/1960   MRN: 12345\nDate of Service: 2026-03-04\nProvider: Dr. Smith\n\nChief Complaint: Chest pain x 2 days\n\nHPI: 66 y/o male with chest pain radiating to the left arm, worse with exertion.\n\nReview of Systems:\nConstitutional: negative for fever.\n\nPast Medical History:\nHTN, DM2\n\nPhysical Exam:\nBP 150/90${footer(1)}`,
  `${header}\nAssessment:\n1. Unstable angina (I20.0)\n2. Type 2 diabetes mellitus without complications (E11.9)\n\nPlan: Admit for cardiac cath. Total time 45 minutes.\n\nMedications: Aspirin 81 mg daily\n\nCONFIDENTIALITY NOTICE: This message is intended only for the use of the recipient and may contain privileged and confidential information.${footer(2)}`,
  `${header}\nLabs: Troponin 0.8 ng/mL (H)\nImaging: CXR no acute process.${footer(3)}`,
];

describe("trimMedicalText", () => {
  it("keeps clinical sections and demographics, drops boilerplate and non-clinical sections", () => {
    const r = trimMedicalText(pages);
    expect(r.fellBack).toBe(false);
    expect(r.text).toContain("Chief Complaint: Chest pain");
    expect(r.text).toContain("I20.0");
    expect(r.text).toContain("Date of Service: 2026-03-04");
    expect(r.text).toContain("Troponin");
    expect(r.text).not.toMatch(/CONFIDENTIALITY NOTICE/i);
    expect(r.text).not.toMatch(/ACME MEDICAL CENTER/);
    expect(r.text).not.toMatch(/Review of Systems/i);
    expect(r.text).not.toMatch(/negative for fever/);
    expect(r.filteredChars).toBeLessThan(r.originalChars);
  });

  it("falls back to the full cleaned text when no clinical headings are found", () => {
    const r = trimMedicalText(
      "Random unstructured note without any recognisable headings. ".repeat(20),
    );
    expect(r.fellBack).toBe(true);
    expect(r.text.length).toBeGreaterThan(300);
  });
});
