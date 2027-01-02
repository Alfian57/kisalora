import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const dbState = vi.hoisted(() => ({
  rows: [] as Array<{ id: string }>,
  shouldThrow: false,
}));

vi.mock("@/db/client", () => ({
  getDatabase: () => {
    const query = {
      from: () => query,
      innerJoin: () => query,
      leftJoin: () => query,
      where: () => query,
      limit: async () => {
        if (dbState.shouldThrow) throw new Error("DB down");
        return dbState.rows;
      },
    };
    return {
      select: () => query,
    };
  },
}));

import { REFERRAL_COOKIE_NAME } from "@/modules/referral/cookie";
import { proxy } from "@/proxy";

describe("proxy routing & cookie hardening (TEST-P0-3)", () => {
  const prevAppUrl = process.env.APP_URL;
  const prevDbUrl = process.env.DATABASE_URL;
  const prevSecret = process.env.BETTER_AUTH_SECRET;

  beforeEach(() => {
    process.env.BETTER_AUTH_SECRET = "test-secret-key-with-at-least-32-chars-1234";
    process.env.APP_URL = "https://kisalora.example";
    delete process.env.DATABASE_URL;
    dbState.rows = [];
    dbState.shouldThrow = false;
  });

  afterEach(() => {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    if (prevSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
    else process.env.BETTER_AUTH_SECRET = prevSecret;
  });

  it("redirects root to default or cookie-preferred locale and attaches valid signed referral cookie", async () => {
    const req = new NextRequest("https://kisalora.example/?ref=ALICE123", {
      headers: { cookie: "NEXT_LOCALE=id" },
    });
    const res = await proxy(req);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://kisalora.example/id?ref=ALICE123");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const refCookie = res.cookies.get(REFERRAL_COOKIE_NAME);
    expect(refCookie?.value).toBeTruthy();
    expect(refCookie?.httpOnly).toBe(true);
    expect(refCookie?.secure).toBe(true);
  });

  it("rejects invalid referral query values and sets non-secure cookie on HTTP APP_URL", async () => {
    process.env.APP_URL = "http://localhost:3000";
    const badRef = await proxy(new NextRequest("http://localhost:3000/en?ref=!!invalid!!"));
    expect(badRef.cookies.get(REFERRAL_COOKIE_NAME)).toBeUndefined();

    const goodRef = await proxy(new NextRequest("http://localhost:3000/en?ref=CREATOR9"));
    expect(goodRef.cookies.get(REFERRAL_COOKIE_NAME)?.secure).toBe(false);
    expect(goodRef.cookies.get("NEXT_LOCALE")?.secure).toBe(false);
  });

  it("redirects /locale/pricing to /locale#pricing", async () => {
    const res = await proxy(new NextRequest("https://kisalora.example/en/pricing"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://kisalora.example/en#pricing");
  });

  it("returns explicit 404 HTML with noindex for unknown single-segment locale paths", async () => {
    const res = await proxy(new NextRequest("https://kisalora.example/id/halaman-tidak-ada"));
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const html = await res.text();
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain('lang="id"');
  });

  it("sets x-kisalora-studio-destination on /studio routes and strips forged header on non-studio routes", async () => {
    const studioRes = await proxy(new NextRequest("https://kisalora.example/en/studio/universes?tab=grid"));
    expect(studioRes.status).toBe(200);
    expect(studioRes.headers.get("x-middleware-request-x-kisalora-studio-destination")).toBe("/en/studio/universes?tab=grid");

    const forgedRes = await proxy(new NextRequest("https://kisalora.example/en/about", {
      headers: { "x-kisalora-studio-destination": "/en/admin" },
    }));
    expect(forgedRes.status).toBe(200);
    expect(forgedRes.headers.get("x-middleware-request-x-kisalora-studio-destination")).toBeNull();
  });

  it("returns 404 for malformed creator slugs and private/missing creator profiles when DATABASE_URL is set", async () => {
    process.env.DATABASE_URL = "postgres://example.test/db";
    const malformed = await proxy(new NextRequest("https://kisalora.example/en/creators/%E0%A4%A"));
    expect(malformed.status).toBe(404);

    dbState.rows = [];
    const missing = await proxy(new NextRequest("https://kisalora.example/en/creators/hidden-user"));
    expect(missing.status).toBe(404);

    const malformedProject = await proxy(new NextRequest("https://kisalora.example/en/creators/public-user/%E0%A4%A"));
    expect(malformedProject.status).toBe(404);

    const missingProject = await proxy(new NextRequest("https://kisalora.example/en/creators/public-user/private-project"));
    expect(missingProject.status).toBe(404);

    dbState.rows = [{ id: "c-1" }];
    const visible = await proxy(new NextRequest("https://kisalora.example/en/creators/public-user"));
    expect(visible.status).toBe(200);

    const visibleProject = await proxy(new NextRequest("https://kisalora.example/en/creators/public-user/public-project"));
    expect(visibleProject.status).toBe(200);

    // Fail-open on transient DB error
    dbState.shouldThrow = true;
    const errRes = await proxy(new NextRequest("https://kisalora.example/en/creators/public-user"));
    expect(errRes.status).toBe(200);
  });
});
