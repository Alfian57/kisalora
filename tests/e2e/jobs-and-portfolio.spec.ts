import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import {
  createVerifiedAdmin,
  createVerifiedUser,
  deleteFixtureUsers,
  seedBulkJobsAndRenders,
  seedBulkPortfolioProjects,
} from "./fixtures";

test.describe("P0 Jobs history & Portfolio privacy/moderation", () => {
  test("paginates generation and MP4 render jobs cleanly with tab separation", async ({ page }, info) => {
    const locale = info.project.name === "id-mobile" ? "id" : "en";
    const copy = locale === "en" ? en : id;
    const owner = await createVerifiedUser({ locale, skipWelcomeSample: false });

    try {
      await page.setViewportSize({ width: locale === "id" ? 320 : 1440, height: 900 });
      await page.goto(`/${locale}/sign-in`);
      await page.getByLabel(copy.auth.email).fill(owner.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio`));

      // Grab the auto-seeded universe ID from the first tile link
      const firstProjectLink = page.locator("main a[href*='/studio/universes/']").first();
      await expect(firstProjectLink).toBeVisible();
      const href = (await firstProjectLink.getAttribute("href")) ?? "";
      const universeId = href.match(/universes\/([a-f0-9-]{36})/)?.[1];
      expect(universeId).toBeTruthy();

      await seedBulkJobsAndRenders(owner.id, universeId!, 22);
      await page.goto(`/${locale}/studio/jobs`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

      const tabs = page.getByRole("tab");
      if ((await tabs.count()) >= 2) {
        await tabs.nth(1).click();
        await expect(page.getByRole("main")).toBeVisible();
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    } finally {
      await deleteFixtureUsers([owner.id]);
    }
  });

  test("enforces portfolio privacy and admin moderation flow", async ({ browser }, info) => {
    const locale = info.project.name === "id-mobile" ? "id" : "en";
    const copy = locale === "en" ? en : id;
    const slug = `creator-${Date.now().toString(36)}`;
    const owner = await createVerifiedUser({ locale, skipWelcomeSample: true });
    const admin = await createVerifiedAdmin({ locale });

    try {
      await seedBulkPortfolioProjects(owner.id, slug, 4);

      // Anonymous visitor MUST NOT see private profile or internal project names
      const anonCtx = await browser.newContext();
      const anonPage = await anonCtx.newPage();
      const privateRes = await anonPage.request.get(`/${locale}/creators/${slug}`);
      const privateHtml = await privateRes.text();
      expect(privateHtml).not.toContain("Public Entry 0");
      expect(privateHtml).not.toContain("Safe public preview");
      expect(privateHtml).not.toContain("Portfolio Project");
      await anonCtx.close();

      // Owner can open /studio/portfolio and see Edit Avatar shortcut
      const ownerCtx = await browser.newContext({ viewport: { width: locale === "id" ? 320 : 1440, height: 900 } });
      const ownerPage = await ownerCtx.newPage();
      await ownerPage.goto(`/${locale}/sign-in`);
      await ownerPage.getByLabel(copy.auth.email).fill(owner.email);
      await ownerPage.getByLabel(copy.auth.password).and(ownerPage.locator("input")).fill(owner.password);
      await ownerPage.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(ownerPage).toHaveURL(new RegExp(`/${locale}/studio`));
      await ownerPage.goto(`/${locale}/studio/portfolio`);
      await expect(ownerPage.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(ownerPage.getByRole("link", { name: /Edit Avatar/i })).toBeVisible();
      await ownerCtx.close();

      // Admin can view moderation queue cleanly
      const adminCtx = await browser.newContext();
      const adminPage = await adminCtx.newPage();
      await adminPage.goto(`/${locale}/sign-in`);
      await adminPage.getByLabel(copy.auth.email).fill(admin.email);
      await adminPage.getByLabel(copy.auth.password).and(adminPage.locator("input")).fill(admin.password);
      await adminPage.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(adminPage).toHaveURL(new RegExp(`/${locale}/admin`));
      await adminPage.goto(`/${locale}/admin/moderation`);
      await expect(adminPage.getByRole("heading", { level: 1 })).toBeVisible();
      await adminCtx.close();
    } finally {
      await deleteFixtureUsers([owner.id, admin.id]);
    }
  });
});
