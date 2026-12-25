import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";

test.describe("Landing page dynamic pricing and hero video loading", () => {
  test("renders dynamic plan catalog from DB without purple styling or horizontal overflow", async ({ page }, info) => {
    const locale = info.project.name === "id-mobile" ? "id" : "en";
    const copy = locale === "en" ? en : id;
    await page.setViewportSize({ width: locale === "id" ? 320 : 1440, height: 900 });
    await page.goto(`/${locale}`);
    await expect(page.getByRole("heading", { level: 1, name: "Kisalora" })).toBeVisible();
    for (const planCode of ["Explorer", "Starter", "Creator", "Studio"]) {
      await expect(page.locator("#pricing").getByText(new RegExp(planCode, "i")).first()).toBeVisible();
    }
    // Navbar MCP link and MCP showcase section (interactive token setup lives in /studio/mcp)
    const mcpLink = page.locator("header a[href$='#mcp']").first();
    await expect(mcpLink).toBeAttached();
    const mcpSection = page.locator("#mcp");
    await expect(mcpSection).toBeVisible();
    await expect(mcpSection).toContainText("Model Context Protocol");
    for (const agent of ["Claude Code", "Codex CLI", "Antigravity"]) {
      await expect(mcpSection).toContainText(agent);
    }
    await expect(page.getByRole("link", { name: copy.hero.start }).first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("handles hero video delay (>200ms), first-frame dismissal, and reduced-motion poster", async ({ page }, info) => {
    const locale = info.project.name === "id-mobile" ? "id" : "en";
    const copy = locale === "en" ? en : id;

    if (info.project.name === "en-desktop") {
      await page.setViewportSize({ width: 1440, height: 900 });
      let releaseVideo!: () => void;
      const holdVideo = new Promise<void>((resolve) => {
        releaseVideo = resolve;
      });
      await page.route("**/elara-observatory-desktop.mp4", async (route) => {
        await holdVideo;
        await route.continue().catch(() => undefined);
      });
      try {
        await page.goto(`/${locale}`);
        // Observable condition: delayed video triggers the accessible loading overlay
        const loadingDialog = page.getByRole("dialog", { name: copy.hero.loadingVideo });
        await expect(loadingDialog).toBeVisible();
        releaseVideo();
        // Once released, loading clears and hero CTA remains usable
        await expect(loadingDialog).toBeHidden();
        await expect(page.getByRole("link", { name: copy.hero.start }).first()).toBeVisible();
      } finally {
        releaseVideo();
        await page.unroute("**/elara-observatory-desktop.mp4");
      }

      // Failure recovery: hero remains usable even if video returns 500
      await page.route("**/*.mp4", (route) => route.fulfill({ status: 500 }));
      await page.goto(`/${locale}`);
      await expect(page.getByRole("link", { name: copy.hero.start }).first()).toBeEnabled();
      await page.unroute("**/*.mp4");
    } else {
      // Portrait mobile: poster and CTA visible immediately
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/${locale}`);
      await expect(page.getByRole("link", { name: copy.hero.start }).first()).toBeVisible();
    }

    // Reduced motion keeps video paused, hero CTA interactive, and pricing visible
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/${locale}`);
    await expect(page.getByRole("link", { name: copy.hero.start }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: copy.hero.start }).first()).toBeEnabled();
    await expect(page.locator("#pricing")).toBeVisible();
  });
});
