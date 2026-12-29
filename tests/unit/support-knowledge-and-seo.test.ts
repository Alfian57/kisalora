import { describe, expect, it } from "vitest";
import { GET as getHealthz } from "@/app/healthz/route";
import manifest from "@/app/manifest";
import {
  ALLOWED_PUBLIC_DOC_FILES,
  ALLOWED_SUPPORT_HREFS,
} from "@/modules/support/knowledge";
import {
  compareImageStats,
  evaluateThreeTierSlopAudit,
} from "@/modules/story/visual-consistency";

describe("healthz, manifest, support knowledge allowlist & visual-consistency helpers (TEST-P1-13, TEST-P2-4)", () => {
  it("serves 200 ok from GET /healthz and valid PWA manifest metadata", async () => {
    const res = await getHealthz();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });

    const mf = manifest();
    expect(mf.name).toBe("Kisalora");
    expect(mf.start_url).toBe("/en");
    expect(mf.icons?.length).toBeGreaterThanOrEqual(2);
  });

  it("keeps support RAG allowlist strictly limited to public non-operational docs and safe hrefs", () => {
    expect(ALLOWED_PUBLIC_DOC_FILES.length).toBeGreaterThan(0);
    for (const entry of ALLOWED_PUBLIC_DOC_FILES) {
      expect(entry.file).toMatch(/^docs\/kisaloka\//);
      expect(entry.file).not.toMatch(/(07|08|12|13|14|16)-/);
      expect(ALLOWED_SUPPORT_HREFS.has(entry.hrefEn)).toBe(true);
      expect(ALLOWED_SUPPORT_HREFS.has(entry.hrefId)).toBe(true);
    }
  });

  it("prioritizes lowest failing tier in evaluateThreeTierSlopAudit and scores image stat drift", () => {
    const clean = evaluateThreeTierSlopAudit({
      videoIssues: [],
      continuityIssueMessages: [],
      paletteScore: 90,
      lightingScore: 88,
      aspectMisaligned: false,
      overallIdentityScore: 92,
    });
    expect(clean.priorityFixTier).toBeNull();

    const tier1 = evaluateThreeTierSlopAudit({
      videoIssues: ["frozenEnding", "lightingShift"],
      continuityIssueMessages: ["Missing prop"],
      paletteScore: 40,
      lightingScore: 40,
    });
    expect(tier1.priorityFixTier).toBe(1);

    const tier2 = evaluateThreeTierSlopAudit({
      videoIssues: ["lightingShift"],
      continuityIssueMessages: ["Missing character ref"],
      paletteScore: 40,
      lightingScore: 40,
    });
    expect(tier2.priorityFixTier).toBe(2);

    const tier3 = evaluateThreeTierSlopAudit({
      paletteScore: 40,
      lightingScore: 80,
      aspectMisaligned: true,
    });
    expect(tier3.priorityFixTier).toBe(3);

    const same = compareImageStats(
      { meanR: 100, meanG: 100, meanB: 100, luminance: 100, contrast: 30, aspectRatio: 16 / 9 },
      { meanR: 100, meanG: 100, meanB: 100, luminance: 100, contrast: 30, aspectRatio: 16 / 9 },
    );
    expect(same).toEqual({ paletteScore: 100, lightingScore: 100, aspectAligned: true });

    const divergent = compareImageStats(
      { meanR: 255, meanG: 0, meanB: 0, luminance: 220, contrast: 90, aspectRatio: 9 / 16 },
      { meanR: 0, meanG: 255, meanB: 255, luminance: 20, contrast: 10, aspectRatio: 16 / 9 },
    );
    expect(divergent.paletteScore).toBe(0);
    expect(divergent.aspectAligned).toBe(false);
  });
});
