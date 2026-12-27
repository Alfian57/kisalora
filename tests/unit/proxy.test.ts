import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { config, proxy } from "@/proxy";

describe("proxy locale routing and cookie handling", () => {
  it("declares the expected route matcher", () => {
    expect(config.matcher).toEqual(["/", "/en/:path*", "/id/:path*"]);
  });

  it("redirects / to the default English locale with private no-store cache headers", async () => {
    const response = await proxy(new NextRequest("http://localhost:3107/"));
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/en");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("redirects / to the preferred locale from NEXT_LOCALE cookie when valid", async () => {
    const response = await proxy(
      new NextRequest("http://localhost:3107/", {
        headers: { cookie: "NEXT_LOCALE=id" },
      }),
    );
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/id");
  });

  it("falls back to the default locale when NEXT_LOCALE cookie is invalid", async () => {
    const response = await proxy(
      new NextRequest("http://localhost:3107/", {
        headers: { cookie: "NEXT_LOCALE=fr" },
      }),
    );
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/en");
  });

  it("preserves query parameters when redirecting from /", async () => {
    const response = await proxy(
      new NextRequest("http://localhost:3107/?utm_source=test", {
        headers: { cookie: "NEXT_LOCALE=id" },
      }),
    );
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/id");
    expect(location.search).toBe("?utm_source=test");
  });

  it("sets NEXT_LOCALE cookie when entering /en or /id with a missing or different cookie", async () => {
    const enRes = await proxy(new NextRequest("http://127.0.0.1:3107/en/studio"));
    expect(enRes.status).toBe(200);
    expect(enRes.cookies.get("NEXT_LOCALE")).toMatchObject({
      name: "NEXT_LOCALE",
      value: "en",
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: false,
      maxAge: 60 * 60 * 24 * 365,
    });

    const idRes = await proxy(
      new NextRequest("https://kisalora.example/id/support", {
        headers: { cookie: "NEXT_LOCALE=en" },
      }),
    );
    expect(idRes.status).toBe(200);
    expect(idRes.cookies.get("NEXT_LOCALE")).toMatchObject({
      name: "NEXT_LOCALE",
      value: "id",
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: true,
    });
  });

  it("redirects legacy pricing URLs to the localized landing pricing section", async () => {
    const response = await proxy(new NextRequest("https://kisalora.example/id/pricing"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://kisalora.example/id#pricing");
  });

  it("does not rewrite NEXT_LOCALE cookie when it already matches the URL locale", async () => {
    const response = await proxy(
      new NextRequest("http://127.0.0.1:3107/id/studio", {
        headers: { cookie: "NEXT_LOCALE=id" },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.cookies.get("NEXT_LOCALE")).toBeUndefined();
  });

  it("does not set NEXT_LOCALE cookie for invalid locale path segments", async () => {
    const response = await proxy(new NextRequest("http://127.0.0.1:3107/fr/studio"));
    expect(response.status).toBe(200);
    expect(response.cookies.get("NEXT_LOCALE")).toBeUndefined();
  });
});
