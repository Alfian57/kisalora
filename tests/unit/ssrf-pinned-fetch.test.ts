import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const httpsState = vi.hoisted(() => ({
  calls: [] as Array<{ options: Record<string, unknown> }>,
  responses: [] as Array<{ statusCode: number; headers: Record<string, string>; body: string }>,
}));

vi.mock("node:https", () => ({
  request: (options: Record<string, unknown>, cb: (res: Readable & { statusCode: number; headers: Record<string, string> }) => void) => {
    httpsState.calls.push({ options });
    const spec = httpsState.responses.shift() ?? { statusCode: 200, headers: {}, body: "" };
    const req = new EventEmitter() as EventEmitter & { end: () => void };
    req.end = () => {
      const stream = Readable.from(spec.body ? [Buffer.from(spec.body)] : []) as Readable & {
        statusCode: number;
        headers: Record<string, string>;
      };
      stream.statusCode = spec.statusCode;
      stream.headers = spec.headers;
      queueMicrotask(() => cb(stream));
    };
    return req;
  },
}));

import { fetchSafePublicHttps } from "@/lib/net/ssrf";

describe("fetchSafePublicHttps pinned DNS & null-body handling (BUG-066)", () => {
  beforeEach(() => {
    httpsState.calls.length = 0;
    httpsState.responses.length = 0;
  });

  it("resolves DNS exactly once per hop and pins the validated IP with TLS SNI", async () => {
    const resolveDns = vi.fn(async () => [{ address: "93.184.216.34" }]);
    httpsState.responses.push({
      statusCode: 200,
      headers: { "content-type": "text/plain" },
      body: "ok-body",
    });

    const res = await fetchSafePublicHttps(
      "https://storage.googleapis.com/bucket/file.png",
      ["storage.googleapis.com"],
      { resolveDns },
    );

    expect(resolveDns).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok-body");

    const callOpts = httpsState.calls[0]!.options;
    expect(callOpts.servername).toBe("storage.googleapis.com");
    const lookupFn = callOpts.lookup as (
      host: string,
      opts: { all?: boolean },
      cb: (err: null, addr: unknown, family?: number) => void,
    ) => void;
    let pinnedAddr: unknown;
    lookupFn("storage.googleapis.com", { all: false }, (_err, addr) => {
      pinnedAddr = addr;
    });
    expect(pinnedAddr).toBe("93.184.216.34");
  });

  it("handles 204/304 null-body responses without crashing and blocks unpermitted redirects", async () => {
    const resolveDns = vi.fn(async () => [{ address: "93.184.216.34" }]);
    httpsState.responses.push({ statusCode: 204, headers: {}, body: "" });
    const noContent = await fetchSafePublicHttps(
      "https://storage.googleapis.com/bucket/empty",
      ["storage.googleapis.com"],
      { resolveDns },
    );
    expect(noContent.status).toBe(204);
    expect(noContent.body).toBeNull();

    httpsState.responses.push({
      statusCode: 302,
      headers: { location: "https://evil.example.com/payload" },
      body: "",
    });
    await expect(
      fetchSafePublicHttps(
        "https://storage.googleapis.com/bucket/redir",
        ["storage.googleapis.com"],
        { resolveDns, maxRedirects: 1 },
      ),
    ).rejects.toThrow(/allowlist/i);
  });

  it("strips sensitive auth headers on cross-origin redirects while keeping them on same-origin redirects", async () => {
    const resolveDns = vi.fn(async () => [{ address: "93.184.216.34" }]);
    httpsState.responses.push(
      {
        statusCode: 302,
        headers: { location: "/api/v1/premium/job1/signed" },
        body: "",
      },
      {
        statusCode: 302,
        headers: { location: "https://storage.supabase.co/nexabot/out.mp4" },
        body: "",
      },
      {
        statusCode: 200,
        headers: { "content-type": "video/mp4" },
        body: "VIDEO_BYTES",
      },
    );

    const res = await fetchSafePublicHttps(
      "https://nexabot.id/api/v1/premium/job1/download",
      ["nexabot.id", "supabase.co"],
      {
        resolveDns,
        maxRedirects: 2,
        headers: {
          "x-api-key": "nxb_secret_token_123456",
          Authorization: "Bearer secret-bearer",
          Cookie: "session=abc",
          Accept: "video/mp4",
        },
      },
    );

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("VIDEO_BYTES");
    expect(httpsState.calls).toHaveLength(3);

    const hop0Headers = httpsState.calls[0]!.options.headers as Record<string, string>;
    const hop1Headers = httpsState.calls[1]!.options.headers as Record<string, string>;
    const hop2Headers = httpsState.calls[2]!.options.headers as Record<string, string>;

    // Same-origin redirect keeps auth headers
    expect(hop0Headers["x-api-key"]).toBe("nxb_secret_token_123456");
    expect(hop1Headers["x-api-key"]).toBe("nxb_secret_token_123456");

    // Cross-origin redirect to supabase.co MUST strip all sensitive auth headers while preserving Accept
    expect(hop2Headers["x-api-key"]).toBeUndefined();
    expect(hop2Headers.Authorization).toBeUndefined();
    expect(hop2Headers.Cookie).toBeUndefined();
    expect(hop2Headers.Accept).toBe("video/mp4");
  });
});
