import { describe, expect, it } from "vitest";

import { isFirstAdminBootstrapUser } from "@/lib/firstAdminBootstrap";

describe("first-admin bootstrap account scope", () => {
  it("only offers setup to the designated signed-in account", () => {
    expect(isFirstAdminBootstrapUser("8bef7a83-9dca-4c1f-b7d1-233adab5e35c")).toBe(true);
    expect(isFirstAdminBootstrapUser("00000000-0000-0000-0000-000000000000")).toBe(false);
    expect(isFirstAdminBootstrapUser(null)).toBe(false);
  });
});
