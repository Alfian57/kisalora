import { describe, expect, it, vi } from "vitest";
import { buildRenderExportIdempotencyKey } from "@/app/[locale]/(studio)/studio/universes/[id]/stories/[storyId]/sequencer/requests";

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    connection: vi.fn(async () => undefined),
  };
});

vi.mock("@/lib/rate-limit", () => ({
  enforceDbRateLimit: vi.fn(async () => undefined),
}));

vi.mock("@/lib/net/client-ip", () => ({
  resolveClientIp: vi.fn(() => "203.0.113.10"),
}));

describe("Iteration 3 frontend & API route guards", () => {
  it("IT3-12: includes embedAiProvenance in sequencer render export Idempotency-Key", () => {
    const base = {
      storyId: "story-1",
      revision: 4,
      range: { startMs: 0, endMs: 12_000 },
      height: 1080,
      masterAudioPreset: "youtube_14",
      antiBandingExport: true,
      renderWatermark: false,
    };

    const withProv = buildRenderExportIdempotencyKey({ ...base, embedAiProvenance: true });
    const withoutProv = buildRenderExportIdempotencyKey({ ...base, embedAiProvenance: false });

    expect(withProv).not.toBe(withoutProv);
    expect(withProv).toContain(":prov:");
    expect(withoutProv).toContain(":noprov:");
    expect(buildRenderExportIdempotencyKey({ ...base, embedAiProvenance: true })).toBe(withProv);
    expect(buildRenderExportIdempotencyKey({ ...base, embedAiProvenance: true, retryJobId: "job-99" }))
      .toBe("retry:job-99");
  });

  it("IT3-11: sets Cache-Control: private, no-store on /api/v1/referrals/stash cookie responses", async () => {
    const { POST } = await import("@/app/api/v1/referrals/stash/route");
    const prevAppUrl = process.env.APP_URL;
    process.env.APP_URL = "http://127.0.0.1:3107";
    try {
      const req = new Request("http://127.0.0.1:3107/api/v1/referrals/stash", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://127.0.0.1:3107",
        },
        body: JSON.stringify({ code: "KISALORA2027" }),
      });
      const res = await POST(req);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    } finally {
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }
  });
});
