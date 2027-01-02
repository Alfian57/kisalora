import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { universes } from "@/db/schema";
import { createVerifiedUser, deleteFixtureUsers, openTestDb, projectLocale, seedBulkJobsAndRenders } from "./fixtures";

test.describe("UI data states: empty, error recovery, and large datasets", () => {
  test("renders empty hub state cleanly without console errors or horizontal overflow", async ({ page }, info) => {
    test.skip(!["en-desktop", "id-mobile"].includes(info.project.name), "Run once per core desktop/mobile project");
    const locale = projectLocale(info);
    const copy = locale === "id" ? id : en;
    const owner = await createVerifiedUser({ locale, skipWelcomeSample: true });
    const consoleErrors: string[] = [];
    const badResponses: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().includes("favicon")) badResponses.push(`${res.status()} ${res.url()}`);
    });

    try {
      await page.goto(`/${locale}/sign-in`);
      await page.getByLabel(copy.auth.email).fill(owner.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));

      // Verify real empty-state heading/CTA renders with zero project links
      await expect(page.getByRole("main")).toBeVisible();
      await expect(page.locator("main a[href*='/studio/universes/']")).toHaveCount(0);
      await expect(page.locator("[data-tour='studio-create-project']")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      expect(consoleErrors).toEqual([]);
      expect(badResponses).toEqual([]);
    } finally {
      await deleteFixtureUsers([owner.id]);
    }
  });

  test("handles client API 500 error responses gracefully and paginates large job lists (>100 items)", async ({ page }, info) => {
    test.skip(info.project.name !== "en-desktop", "Scale test runs once on en-desktop");
    const owner = await createVerifiedUser({ locale: "en", skipWelcomeSample: true });
    const { db, pool } = openTestDb();
    let universeId: string;
    try {
      const [created] = await db
        .insert(universes)
        .values({ ownerUserId: owner.id, name: "Scale Test Universe", projectLanguage: "en" })
        .returning({ id: universes.id });
      universeId = created!.id;
    } finally {
      await pool.end();
    }

    try {
      // Seed 105 generation & render jobs to stress large-dataset pagination
      await seedBulkJobsAndRenders(owner.id, universeId, 105);

      await page.goto("/en/sign-in");
      await page.getByLabel(en.auth.email).fill(owner.email);
      await page.getByLabel(en.auth.password).and(page.locator("input")).fill(owner.password);
      await page.getByRole("button", { name: en.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(/\/en\/studio$/);

      await page.goto("/en/studio/jobs");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const firstPageItems = await page.locator("main article, main tbody tr, main li").count();
      expect(firstPageItems).toBeGreaterThan(0);

      const nextPageLink = page.locator("main a[href*='page=2']").first();
      await expect(nextPageLink).toBeVisible();
      const firstHref = await nextPageLink.getAttribute("href");
      const firstTextBefore = (await page.locator("main").innerText()).slice(0, 400);
      await nextPageLink.click();
      await expect(page).toHaveURL(/page=2/);
      expect(firstHref).toContain("page=2");
      const secondTextAfter = (await page.locator("main").innerText()).slice(0, 400);
      expect(secondTextAfter).not.toBe(firstTextBefore);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);

      // Simulate a real client-side API 500 on Support Chat and verify visible error feedback
      await page.route("**/api/v1/support/chat", (route) =>
        route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "INTERNAL_ERROR", messageKey: "errors.internal" }, meta: { requestId: "e2e-err" } }),
        }),
      );
      await page.goto("/en");
      const heroLoadingDialog = page.getByRole("dialog", { name: en.hero.loadingVideo });
      const chatPanel = page.locator("#kisalora-support-chat");
      await expect(async () => {
        await expect(heroLoadingDialog).toBeHidden({ timeout: 5_000 });
        if (!(await chatPanel.isVisible())) {
          await page.locator("[data-support-chat-launcher]").click({ timeout: 3_000 });
        }
        await expect(chatPanel).toBeVisible({ timeout: 2_000 });
        const chatInput = chatPanel.locator("input[type='text']");
        const submitBtn = chatPanel.locator("button[type='submit']");
        await chatInput.fill("Testing error handling", { timeout: 2_000 });
        await expect(chatInput).toHaveValue("Testing error handling", { timeout: 1_000 });
        await expect(submitBtn).toBeEnabled({ timeout: 1_000 });
        await submitBtn.click({ timeout: 2_000 });
      }).toPass({ timeout: 20_000 });
      await expect(chatPanel.getByRole("alert").or(chatPanel.getByText(/error|failed|try again/i)).first()).toBeVisible();
      await page.unroute("**/api/v1/support/chat");
    } finally {
      await deleteFixtureUsers([owner.id]);
    }
  });
});
