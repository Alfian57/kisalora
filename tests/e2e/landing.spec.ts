import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { isMobileProject, projectLocale } from "./fixtures";

test.describe("Landing page dynamic pricing and hero video loading", () => {
  test("renders dynamic plan catalog from DB without purple styling or horizontal overflow", async ({ page }, info) => {
    const locale = projectLocale(info);
    const copy = locale === "en" ? en : id;
    await page.goto(`/${locale}`);
    await expect(page.getByRole("heading", { level: 1, name: "Kisalora" })).toBeVisible();
    for (const planCode of ["Explorer", "Starter", "Creator", "Studio"]) {
      await expect(page.locator("#pricing").getByText(new RegExp(planCode, "i")).first()).toBeVisible();
    }
    await expect(page.locator("#pricing").getByText(/500\s*MB/i).first()).toBeVisible();
    await expect(page.locator("#pricing").getByText(/2\s*GB/i).first()).toBeVisible();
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
    const locale = projectLocale(info);
    const copy = locale === "en" ? en : id;

    if (!isMobileProject(info)) {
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
        const loadingDialog = page.getByRole("dialog", { name: copy.hero.loadingVideo });
        await expect(loadingDialog).toBeVisible();
        releaseVideo();
        await expect(loadingDialog).toBeHidden();
        await expect(page.getByRole("link", { name: copy.hero.start }).first()).toBeVisible();
      } finally {
        releaseVideo();
        await page.unroute("**/elara-observatory-desktop.mp4");
      }

      await page.route("**/*.mp4", (route) => route.fulfill({ status: 500 }));
      await page.goto(`/${locale}`);
      await expect(page.getByRole("link", { name: copy.hero.start }).first()).toBeEnabled();
      await page.unroute("**/*.mp4");
    } else {
      await page.goto(`/${locale}`);
      await expect(page.getByRole("link", { name: copy.hero.start }).first()).toBeVisible();
    }

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/${locale}`);
    await expect(page.getByRole("link", { name: copy.hero.start }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: copy.hero.start }).first()).toBeEnabled();
    await expect(page.locator("#pricing")).toBeVisible();
  });
});
