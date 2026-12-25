import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { reserveVerificationMail, resendAvailableAt } from "@/lib/auth/verification-limits";
import { startTestDatabase } from "./database";

let setup: Awaited<ReturnType<typeof startTestDatabase>>;

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({ getDatabase: () => setup.db }));

describe("email verification mail limits", () => {
  beforeAll(async () => {
    setup = await startTestDatabase();
    vi.stubEnv("BETTER_AUTH_SECRET", "isolated-verification-test-secret-long-enough");
    vi.stubEnv("APP_URL", "http://127.0.0.1:3107");
  });
  afterEach(() => { vi.restoreAllMocks(); });
  afterAll(async () => { await setup?.close(); });

  it("reserves a single send across concurrent requests and enforces rolling account limits", async () => {
    const time = Date.UTC(2026, 1, 28, 23, 55, 0);
    const clock = vi.spyOn(Date, "now").mockReturnValue(time);
    const account = randomUUID();
    const ip = "192.0.2.10";
    const sends = await Promise.all(Array.from({ length: 4 }, () => reserveVerificationMail(account, ip, false)));
    expect(sends.filter(({ send }) => send)).toHaveLength(1);
    expect(await resendAvailableAt(account, ip)).toBe(time + 120_000);

    clock.mockReturnValue(time + 120_000);
    expect(await reserveVerificationMail(account, ip, true)).toMatchObject({ send: false });
    for (const elapsed of [120_000, 240_000, 360_000, 480_000]) {
      clock.mockReturnValue(time + elapsed);
      expect(await reserveVerificationMail(account, ip, false)).toMatchObject({ send: true });
    }
    clock.mockReturnValue(time + 600_000);
    expect(await reserveVerificationMail(account, ip, false)).toEqual({ send: false, availableAt: time + 3_600_000 });
    clock.mockReturnValue(time + 3_600_000);
    expect(await reserveVerificationMail(account, ip, false)).toMatchObject({ send: true });
  });

  it("limits repeated requests from the same client IP across accounts", async () => {
    const ip = "192.0.2.11";
    for (let index = 0; index < 20; index += 1) {
      expect(await reserveVerificationMail(randomUUID(), ip, false)).toMatchObject({ send: true });
    }
    expect(await reserveVerificationMail(randomUUID(), ip, false)).toMatchObject({ send: false });
    expect(await reserveVerificationMail(randomUUID(), "192.0.2.12", false)).toMatchObject({ send: true });
  });
});
