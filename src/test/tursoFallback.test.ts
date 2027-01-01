import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  execute: vi.fn(),
}));

vi.mock("@libsql/client/web", () => ({
  createClient: () => ({ execute: state.execute }),
}));

vi.mock("@/lib/config.server", () => ({
  getConfig: async (key: string) =>
    key === "turso_database_url" ? "libsql://example.turso.io" : "test-token",
}));

import { testTurso } from "@/lib/turso.server";
import { runFinalClaimGate } from "@/lib/rcm/guards/claim-gate.validator";

describe("Turso failure handling", () => {
  beforeEach(() => {
    state.execute
      .mockReset()
      .mockRejectedValue(new Error("SERVER_ERROR: Server returned HTTP status 400"));
  });

  it("surfaces the database HTTP error in the admin connection test", async () => {
    const result = await testTurso();
    expect(result.ok).toBe(false);
    expect(result.message).toContain("HTTP status 400");
  });

  it("keeps coding reports available but blocks billing when the final CMS gate fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const report = {
      diagnoses: [],
      procedures: [{ cpt: "99214", modifiers: [] }],
      final_recommendation: { verdict: "READY_TO_BILL", missing_items: [] },
      compliance_validation: { overall: "VALIDATED", required_changes: [] },
      rcm_summary: { review: { verdict: "READY_TO_BILL", reasons: [], findings: [] } },
      validation_result: {
        overall_status: "READY_TO_BILL",
        verdict: "READY_TO_BILL",
        scores: { clean_claim: 100, coding_accuracy: 100, documentation: 100 },
      },
      billable_claim: {
        validation_result: {
          overall_status: "READY_TO_BILL",
          verdict: "READY_TO_BILL",
        },
      },
    };

    const result = await runFinalClaimGate({ execute: state.execute }, "record", report);

    expect(result.final_recommendation.verdict).toBe("FIX_REQUIRED");
    expect(result.rcm_summary.review.reasons).toContain(
      "CMS reference database checks could not complete. Verify the Turso connection before billing.",
    );
    expect(result.compliance_validation.overall).toBe("FIX_REQUIRED");
    expect(result.validation_result.verdict).toBe("FIX_REQUIRED");
    expect(result.validation_result.scores.clean_claim).toBe(40);
    expect(result.billable_claim.validation_result.verdict).toBe("FIX_REQUIRED");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
