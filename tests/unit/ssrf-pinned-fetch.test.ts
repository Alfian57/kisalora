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
});
