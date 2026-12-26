import { describe, expect, it } from "vitest";
import {
  detectLocaleFromPath,
  extractErrorDigest,
  getErrorCopy,
  type ErrorCodeKind,
} from "@/lib/error-copy";

describe("Branded error screens bilingual copy & helpers", () => {
  const codes: ErrorCodeKind[] = ["401", "403", "404", "500", "503"];

  it("provides distinct EN and ID copy for every error code without requiring NextIntlClientProvider", () => {
    for (const code of codes) {
      const en = getErrorCopy("en", code);
      const id = getErrorCopy("id", code);
      expect(en.title.length).toBeGreaterThan(5);
      expect(id.title.length).toBeGreaterThan(5);
      expect(en.title).not.toBe(id.title);
      expect(en.statusLabel).toContain(code);
      expect(id.statusLabel).toContain(code);
    }
  });

  it("detects locale accurately from pathname with English default", () => {
    expect(detectLocaleFromPath("/id")).toBe("id");
    expect(detectLocaleFromPath("/id/studio/billing")).toBe("id");
    expect(detectLocaleFromPath("/en/studio")).toBe("en");
    expect(detectLocaleFromPath("/unknown-route")).toBe("en");
    expect(detectLocaleFromPath(null)).toBe("en");
  });

  it("extracts and bounds error digest safely", () => {
    expect(extractErrorDigest({ digest: "err_abc123" })).toBe("err_abc123");
    expect(extractErrorDigest({ digest: "  " })).toBeNull();
    expect(extractErrorDigest(new Error("boom"))).toBeNull();
    expect(extractErrorDigest(null)).toBeNull();
    const longDigest = "x".repeat(120);
    expect(extractErrorDigest({ digest: longDigest })?.length).toBe(64);
  });
});
