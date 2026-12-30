import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { releasePasswordResetMailCooldown, reservePasswordResetMail } from "@/lib/auth/password-reset-limits";
import { startTestDatabase } from "./database";

let setup: Awaited<ReturnType<typeof startTestDatabase>>;

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({ getDatabase: () => setup.db }));

describe("password reset mail limits", () => {
  beforeAll(async () => {
    setup = await startTestDatabase();
    vi.stubEnv("BETTER_AUTH_SECRET", "isolated-password-reset-test-secret-long-enough");
    vi.stubEnv("APP_URL", "http://127.0.0.1:3108");
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await setup?.close();
  });

  it("reserves a single send across 10 concurrent requests, normalizes email, and enforces rolling limits across IPs", async () => {
    const time = Date.UTC(2026, 1, 28, 23, 55, 0);
    const clock = vi.spyOn(Date, "now").mockReturnValue(time);
    const email = `reset-${randomUUID()}@example.com`;
    const ip = "192.0.2.20";

    const sends = await Promise.all(Array.from({ length: 10 }, () => reservePasswordResetMail(email, ip)));
    expect(sends.filter(({ send }) => send)).toHaveLength(1);

    // Case/whitespace variations from another IP must still hit the same email cooldown.
    expect(await reservePasswordResetMail(`  ${email.toUpperCase()}  `, "192.0.2.99")).toEqual({
      send: false,
      availableAt: time + 120_000,
    });

    clock.mockReturnValue(time + 119_999);
    expect(await reservePasswordResetMail(email, ip)).toEqual({
      send: false,
      availableAt: time + 120_000,
    });

    for (const elapsed of [120_000, 240_000, 360_000, 480_000]) {
      clock.mockReturnValue(time + elapsed);
      expect(await reservePasswordResetMail(email, ip)).toMatchObject({ send: true });
    }

    // 6th send within the rolling hour must be suppressed until the oldest send ages out.
    clock.mockReturnValue(time + 600_000);
    expect(await reservePasswordResetMail(email, "192.0.2.98")).toEqual({
      send: false,
      availableAt: time + 3_600_000,
    });

    clock.mockReturnValue(time + 3_600_000);
    expect(await reservePasswordResetMail(email, ip)).toMatchObject({ send: true });
  });

  it("limits repeated password reset sends from the same client IP across distinct emails", async () => {
    const ip = "192.0.2.21";
    for (let index = 0; index < 20; index += 1) {
      expect(await reservePasswordResetMail(`ip-cap-${index}-${randomUUID()}@example.com`, ip)).toMatchObject({
        send: true,
      });
    }
    expect(await reservePasswordResetMail(`ip-cap-overflow-${randomUUID()}@example.com`, ip)).toMatchObject({
      send: false,
    });
    expect(await reservePasswordResetMail(`ip-cap-other-${randomUUID()}@example.com`, "192.0.2.22")).toMatchObject({
      send: true,
    });
  });

  it("releases the per-email cooldown when mail delivery fails transiently", async () => {
    const time = Date.UTC(2026, 2, 1, 10, 0, 0);
    vi.spyOn(Date, "now").mockReturnValue(time);
    const email = `release-${randomUUID()}@example.com`;
    const ip = "192.0.2.23";

    const first = await reservePasswordResetMail(email, ip);
    expect(first.send).toBe(true);
    if (!first.send) return;

    expect(await reservePasswordResetMail(email, ip)).toEqual({
      send: false,
      availableAt: time + 120_000,
    });

    await releasePasswordResetMailCooldown(` ${email.toUpperCase()} `, first.reservedAt);
    expect(await reservePasswordResetMail(email, ip)).toMatchObject({ send: true, reservedAt: time });
  });
});
