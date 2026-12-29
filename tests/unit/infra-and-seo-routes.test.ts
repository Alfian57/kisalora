import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertWritesEnabled, isMaintenanceEnabled } from "@/lib/maintenance";
import { extractClientIp, hashClientIp } from "@/lib/net/client-ip";

describe("client-ip & maintenance gate guards (TEST-P2-3)", () => {
  const prevTrust = process.env.TRUST_PROXY_HEADERS;
  const prevGate = process.env.MAINTENANCE_GATE_FILE;

  beforeEach(() => {
    delete process.env.TRUST_PROXY_HEADERS;
    delete process.env.MAINTENANCE_GATE_FILE;
  });

  afterEach(() => {
    if (prevTrust === undefined) delete process.env.TRUST_PROXY_HEADERS;
    else process.env.TRUST_PROXY_HEADERS = prevTrust;
    if (prevGate === undefined) delete process.env.MAINTENANCE_GATE_FILE;
    else process.env.MAINTENANCE_GATE_FILE = prevGate;
  });

  it("extracts trusted proxy headers without falling back to spoofable X-Forwarded-For", () => {
    process.env.TRUST_PROXY_HEADERS = "true";
    expect(
      extractClientIp(new Headers({ "cf-connecting-ip": "203.0.113.10", "x-forwarded-for": "1.2.3.4" })),
    ).toBe("203.0.113.10");
    expect(
      extractClientIp(new Headers({ "x-real-ip": "[2001:db8::1]", "x-forwarded-for": "1.2.3.4" })),
    ).toBe("2001:db8::1");
    expect(
      extractClientIp(new Headers({ "x-forwarded-for": "1.2.3.4" })),
    ).toBe("127.0.0.1");

    // Rejects invalid / oversized IP strings
    expect(extractClientIp(new Headers({ "cf-connecting-ip": "a".repeat(80) }))).toBe("127.0.0.1");
    expect(extractClientIp(new Headers({ "cf-connecting-ip": "not-an-ip" }))).toBe("127.0.0.1");

    // Untrusted proxy ignores cf-connecting-ip
    process.env.TRUST_PROXY_HEADERS = "false";
    expect(extractClientIp(new Headers({ "cf-connecting-ip": "203.0.113.10" }))).toBe("127.0.0.1");

    const h1 = hashClientIp("203.0.113.10", "scope-a");
    const h2 = hashClientIp("203.0.113.10", "scope-b");
    expect(h1).toHaveLength(32);
    expect(h1).not.toBe(h2);
  });

  it("handles missing, OPEN, CLOSED, relative, and unreadable MAINTENANCE_GATE_FILE", async () => {
    expect(await isMaintenanceEnabled()).toBe(false);

    process.env.MAINTENANCE_GATE_FILE = "relative/path";
    await expect(isMaintenanceEnabled()).rejects.toThrow(/absolute/i);

    const dir = await mkdtemp(join(tmpdir(), "kisalora-maint-"));
    try {
      const gateFile = join(dir, "gate");
      process.env.MAINTENANCE_GATE_FILE = gateFile;
      // Missing file -> open
      expect(await isMaintenanceEnabled()).toBe(false);
      await assertWritesEnabled();

      await writeFile(gateFile, "OPEN\n");
      expect(await isMaintenanceEnabled()).toBe(false);

      await writeFile(gateFile, "CLOSED\n");
      expect(await isMaintenanceEnabled()).toBe(true);
      await expect(assertWritesEnabled()).rejects.toMatchObject({ status: 503, code: "MAINTENANCE" });

      // Directory path fails closed with 503
      process.env.MAINTENANCE_GATE_FILE = dir;
      await expect(isMaintenanceEnabled()).rejects.toMatchObject({ status: 503, code: "MAINTENANCE" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
