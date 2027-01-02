import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { redactLogValue } from "@/lib/logger";
import { assertSafePublicHttpsUrl, isPrivateOrReservedIp } from "@/lib/net/ssrf";
import { verifyElevenLabsWebhookSignature } from "@/modules/generation/elevenlabs-webhook";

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
      "::ffff:7f00:0001",
      "0:0:0:0:0:ffff:127.0.0.1",
      "0:0:0:0:0:ffff:169.254.169.254",
      "0:0:0:0:0:0:0:1",
      "0:0:0:0:0:0:0:0",
      "::127.0.0.1",
      "::ffff:0:127.0.0.1",
      "64:ff9b::10.0.0.1",
      "0064:ff9b::10.0.0.1",
      "64:ff9b:1::10.0.0.1",
      "2001:0000::1",
      "2001:0db8::1",
    ];
    for (const ip of blocked) {
      expect(isPrivateOrReservedIp(ip), `Expected ${ip} to be blocked`).toBe(true);
    }

    const allowed = [
      "34.120.1.5",
      "1.1.1.1",
      "8.8.8.8",
      "2606:4700:4700::1111",
      "::ffff:8.8.8.8",
      "0:0:0:0:0:ffff:8.8.8.8",
    ];
    for (const ip of allowed) {
      expect(isPrivateOrReservedIp(ip), `Expected ${ip} to be public`).toBe(false);
    }
  });

  it("allows trusted public HTTPS URLs and blocks DNS rebinding to private IPs", async () => {
    const publicDns = async () => [{ address: "34.120.1.5" }];
    const ok = await assertSafePublicHttpsUrl("https://api.elevenlabs.io/v1/flows/output.mp4", ["elevenlabs.io"], publicDns);
    expect(ok.hostname).toBe("api.elevenlabs.io");

    // Rebinding to cloud metadata IP must fail
    const evilDns = async () => [{ address: "34.120.1.5" }, { address: "169.254.169.254" }];
    await expect(
      assertSafePublicHttpsUrl("https://api.elevenlabs.io/v1/flows/output.mp4", ["elevenlabs.io"], evilDns),
    ).rejects.toThrow(/private or reserved/i);

    // Non-HTTPS, untrusted host, raw IP, embedded credentials must fail
    await expect(
      assertSafePublicHttpsUrl("http://api.elevenlabs.io/v1/flows/output.mp4", ["elevenlabs.io"], publicDns),
    ).rejects.toThrow(/HTTPS/i);
    await expect(
      assertSafePublicHttpsUrl("https://evil.example.com/v1/flows/output.mp4", ["elevenlabs.io"], publicDns),
    ).rejects.toThrow(/allowlist/i);
    await expect(
      assertSafePublicHttpsUrl("https://34.120.1.5/v1/flows/output.mp4", ["34.120.1.5"], publicDns),
    ).rejects.toThrow(/not permitted/i);
    await expect(
      assertSafePublicHttpsUrl("https://user:pass@api.elevenlabs.io/v1/flows/output.mp4", ["elevenlabs.io"], publicDns),
    ).rejects.toThrow(/credentials/i);
  });
});

describe("ElevenLabs HMAC-SHA256 Webhook Verification", () => {
  it("verifies valid signatures and rejects tampered body, wrong secret, or expired timestamp", () => {
    const secret = "el_whsec_test_secret_12345";
    const rawBody = Buffer.from(JSON.stringify({ id: "flow_req_123", status: "completed" }), "utf8");
    const nowSeconds = 1_800_000_000;
    const timestamp = String(nowSeconds);
    const mac = createHmac("sha256", secret).update(`${timestamp}.${rawBody.toString("utf8")}`, "utf8").digest("hex");
    const header = `t=${timestamp},v0=${mac}`;

    expect(verifyElevenLabsWebhookSignature(rawBody, header, secret, nowSeconds)).toBe(true);

    const tampered = Buffer.from(JSON.stringify({ id: "flow_req_123", status: "failed" }), "utf8");
    expect(verifyElevenLabsWebhookSignature(tampered, header, secret, nowSeconds)).toBe(false);

    expect(verifyElevenLabsWebhookSignature(rawBody, header, secret, nowSeconds + 1805)).toBe(false);
    expect(verifyElevenLabsWebhookSignature(rawBody, header, "wrong_secret", nowSeconds)).toBe(false);
  });
});

describe("Structured Logger PII & Secret Redaction", () => {
  it("redacts secret keys, Bearer/Dodo/ElevenLabs/MCP tokens, and email addresses recursively", () => {
    const redacted = redactLogValue({
      password: "super-secret-password",
      authorization: "Bearer abc.def.ghi",
      nested: {
        webhookKey: "whsec_live_1234567890",
        elevenlabsKey: "sk_1234567890abcdef1234567890abcdef",
        mcp: "ksl_secret_token_value",
        email: "creator@example.com",
        safeCount: 42,
      },
      message: "Contact alice@example.com with whsec_test_99999 and sk_abcdef1234567890abcdef12",
    }) as Record<string, unknown>;

    expect(redacted.password).toBe("[REDACTED]");
    expect(redacted.authorization).toBe("[REDACTED]");
    const nested = redacted.nested as Record<string, unknown>;
    expect(nested.webhookKey).toBe("[REDACTED]");
    expect(nested.elevenlabsKey).toBe("[REDACTED]");
    expect(nested.mcp).toBe("[REDACTED]");
    expect(nested.email).toBe("[REDACTED]");
    expect(nested.safeCount).toBe(42);
    expect(String(redacted.message)).not.toContain("alice@example.com");
    expect(String(redacted.message)).not.toContain("whsec_test_99999");
    expect(String(redacted.message)).not.toContain("sk_abcdef1234567890abcdef12");
  });
});
