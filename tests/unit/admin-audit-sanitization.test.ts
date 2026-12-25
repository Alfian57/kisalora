import { describe, expect, it } from "vitest";
import { sanitizeAuditDetails } from "@/modules/admin/audit";

describe("admin audit sanitization (finding D-09)", () => {
  it("redacts nested apiKey, password, and token keys inside before/after objects", () => {
    const sanitized = sanitizeAuditDetails({
      summary: "Updated provider config",
      apiKey: "top-level-secret",
      before: {
        provider: "fal",
        apiKey: "old-secret-key",
        password: "old-password",
        token: "old-token-value",
      },
      after: {
        provider: "fal",
        apiKey: "new-secret-key",
        password: "new-password",
        token: "new-token-value",
      },
    });

    expect(sanitized).not.toHaveProperty("apiKey");
    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain("old-secret-key");
    expect(serialized).not.toContain("new-secret-key");
    expect(serialized).not.toContain("old-password");
    expect(serialized).not.toContain("new-password");
    expect(serialized).not.toContain("old-token-value");
    expect(serialized).not.toContain("new-token-value");
  });
});
