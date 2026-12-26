import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { redactLogValue } from "@/lib/logger";
import { assertSafePublicHttpsUrl, isPrivateOrReservedIp } from "@/lib/net/ssrf";
import { verifyFalWebhookSignature } from "@/modules/generation/fal-webhook";

describe("SSRF DNS & IP Guard", () => {
  it("classifies private, loopback, link-local, metadata, CGNAT, and IPv6 ULA addresses as unsafe", () => {
    const blocked = [
      "127.0.0.1",
      "10.0.0.1",
      "172.16.5.10",
      "192.168.1.42",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
    ];
    for (const ip of blocked) {
      expect(isPrivateOrReservedIp(ip), `Expected ${ip} to be blocked`).toBe(true);
    }

    const allowed = ["34.120.1.5", "1.1.1.1", "8.8.8.8", "2606:4700:4700::1111"];
    for (const ip of allowed) {
      expect(isPrivateOrReservedIp(ip), `Expected ${ip} to be public`).toBe(false);
    }
  });

  it("allows trusted public HTTPS URLs and blocks DNS rebinding to private IPs", async () => {
    const publicDns = async () => [{ address: "34.120.1.5" }];
    const ok = await assertSafePublicHttpsUrl("https://v3.fal.media/files/output.mp4", ["fal.media"], publicDns);
    expect(ok.hostname).toBe("v3.fal.media");

    // Rebinding to cloud metadata IP must fail
    const evilDns = async () => [{ address: "34.120.1.5" }, { address: "169.254.169.254" }];
    await expect(
      assertSafePublicHttpsUrl("https://v3.fal.media/files/output.mp4", ["fal.media"], evilDns),
    ).rejects.toThrow(/private or reserved/i);

    // Non-HTTPS, untrusted host, raw IP, embedded credentials must fail
    await expect(
      assertSafePublicHttpsUrl("http://v3.fal.media/files/output.mp4", ["fal.media"], publicDns),
    ).rejects.toThrow(/HTTPS/i);
    await expect(
      assertSafePublicHttpsUrl("https://evil.example.com/files/output.mp4", ["fal.media"], publicDns),
    ).rejects.toThrow(/allowlist/i);
    await expect(
      assertSafePublicHttpsUrl("https://34.120.1.5/files/output.mp4", ["34.120.1.5"], publicDns),
    ).rejects.toThrow(/not permitted/i);
    await expect(
      assertSafePublicHttpsUrl("https://user:pass@v3.fal.media/files/output.mp4", ["fal.media"], publicDns),
    ).rejects.toThrow(/credentials/i);
  });
});

describe("Fal.ai ED25519 Webhook Verification", () => {
  it("verifies valid signatures and rejects tampered body, wrong key, or expired timestamp", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const other = generateKeyPairSync("ed25519");
    const rawBody = Buffer.from(JSON.stringify({ request_id: "req-123", status: "OK" }), "utf8");
    const nowSeconds = 1_800_000_000;
    const timestamp = String(nowSeconds);
    const bodyHash = createHash("sha256").update(rawBody).digest("hex");
    const canonical = Buffer.from(["req-123", "user-456", timestamp, bodyHash].join("\n"), "utf8");
    const signatureHex = sign(null, canonical, privateKey).toString("hex");

    const headers = { requestId: "req-123", userId: "user-456", timestamp, signatureHex };
    const loadKeys = async () => [publicKey];

    expect(await verifyFalWebhookSignature(rawBody, headers, { nowSeconds, loadKeys })).toBe(true);

    // Tampered body
    const tampered = Buffer.from(JSON.stringify({ request_id: "req-123", status: "ERROR" }), "utf8");
    expect(await verifyFalWebhookSignature(tampered, headers, { nowSeconds, loadKeys })).toBe(false);

    // Replay window expired (>300s)
    expect(await verifyFalWebhookSignature(rawBody, headers, { nowSeconds: nowSeconds + 305, loadKeys })).toBe(false);

    // Wrong public key
    expect(
      await verifyFalWebhookSignature(rawBody, headers, { nowSeconds, loadKeys: async () => [other.publicKey] }),
    ).toBe(false);
  });
});

describe("Structured Logger PII & Secret Redaction", () => {
  it("redacts secret keys, Bearer/Dodo/MCP tokens, and email addresses recursively", () => {
    const redacted = redactLogValue({
      password: "super-secret-password",
      authorization: "Bearer abc.def.ghi",
      nested: {
        webhookKey: "whsec_live_1234567890",
        mcp: "ksl_secret_token_value",
        email: "creator@example.com",
        safeCount: 42,
      },
      message: "Contact alice@example.com with whsec_test_99999",
    }) as Record<string, unknown>;

    expect(redacted.password).toBe("[REDACTED]");
    expect(redacted.authorization).toBe("[REDACTED]");
    const nested = redacted.nested as Record<string, unknown>;
    expect(nested.webhookKey).toBe("[REDACTED]");
    expect(nested.mcp).toBe("[REDACTED]");
    expect(nested.email).toBe("[REDACTED]");
    expect(nested.safeCount).toBe(42);
    expect(String(redacted.message)).not.toContain("alice@example.com");
    expect(String(redacted.message)).not.toContain("whsec_test_99999");
  });
});
