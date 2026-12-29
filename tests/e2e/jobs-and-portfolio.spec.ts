import { eq } from "drizzle-orm";
import { expect, test } from "@playwright/test";
import { creatorProfiles } from "@/db/schema";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import {
  createVerifiedAdmin,
  createVerifiedUser,
  deleteFixtureUsers,
  openTestDb,
  projectLocale,
  seedBulkJobsAndRenders,
  seedBulkPortfolioProjects,
} from "./fixtures";

test.describe("P0 Jobs history & Portfolio privacy/moderation", () => {
  test("paginates generation and MP4 render jobs cleanly with actual navigation links", async ({ page }, info) => {
    const locale = projectLocale(info);
    const copy = locale === "en" ? en : id;
    const owner = await createVerifiedUser({ locale, skipWelcomeSample: false });

    try {
      await page.goto(`/${locale}/sign-in`);
      await page.getByLabel(copy.auth.email).fill(owner.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio`));

      const firstProjectLink = page.locator("main a[href*='/studio/universes/']").first();
      await expect(firstProjectLink).toBeVisible();
      const href = (await firstProjectLink.getAttribute("href")) ?? "";
      const universeId = href.match(/universes\/([a-f0-9-]{36})/)?.[1];
      expect(universeId).toBeTruthy();

      await seedBulkJobsAndRenders(owner.id, universeId!, 22);
      await page.goto(`/${locale}/studio/jobs`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const paginationLink = page.locator("main a[href*='page=2']").first();
      await expect(paginationLink).toBeVisible();
      await paginationLink.click();
      await expect(page).toHaveURL(/page=2/);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    } finally {
      await deleteFixtureUsers([owner.id]);
    }
  });

  test("B-12: hides private portfolios, serves published portfolios publicly without Studio chrome, and supports admin moderation", async ({ browser }, info) => {
    const locale = projectLocale(info);
    const copy = locale === "en" ? en : id;
    const slug = `creator-${Date.now().toString(36)}`;
    const owner = await createVerifiedUser({ locale, skipWelcomeSample: true });
    const admin = await createVerifiedAdmin({ locale });

    try {
      const { profileId } = await seedBulkPortfolioProjects(owner.id, slug, 4);

      // Private profile MUST return real HTTP 404 (not soft-404 HTTP 200) and leak nothing
      const anonCtx = await browser.newContext();
      const anonPage = await anonCtx.newPage();
      const privateRes = await anonPage.request.get(`/${locale}/creators/${slug}`);
      const privateHtml = await privateRes.text();
      expect(privateRes.status()).toBe(404);
      expect(privateHtml).not.toContain("Public Entry 0");
      expect(privateHtml).not.toContain("Safe public preview");
      expect(privateHtml).not.toContain("Portfolio Project");

      // Publish profile -> anonymous visitor MUST view it (200) without signing in and without Studio sidebar
      const { db, pool } = openTestDb();
      try {
        await db.update(creatorProfiles).set({ isPublic: true }).where(eq(creatorProfiles.id, profileId));
      } finally {
        await pool.end();
      }
      const pubRes = await anonPage.goto(`/${locale}/creators/${slug}`);
      expect(pubRes?.status()).toBe(200);
      await expect(anonPage).toHaveURL(new RegExp(`/${locale}/creators/${slug}$`));
      await expect(anonPage.getByText("Public Entry 0")).toBeVisible();
      await expect(anonPage.getByText("Safe public preview 0")).toBeVisible();
      await expect(anonPage.locator("body")).not.toContainText("Portfolio Project");
      await expect(anonPage.locator("[data-tour='studio-account-menu']")).toHaveCount(0);
      await anonPage.getByRole("tab", { name: new RegExp(copy.portfolio.communityTitle) }).click();
      await expect(anonPage.locator(`a[href*='/${locale}/sign-in?callbackURL=']`).first()).toBeVisible();
      await anonCtx.close();

      // Owner can open /studio/portfolio and see localized Edit Avatar shortcut
      const ownerCtx = await browser.newContext();
      const ownerPage = await ownerCtx.newPage();
      await ownerPage.goto(`/${locale}/sign-in`);
      await ownerPage.getByLabel(copy.auth.email).fill(owner.email);
      await ownerPage.getByLabel(copy.auth.password).and(ownerPage.locator("input")).fill(owner.password);
      await ownerPage.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(ownerPage).toHaveURL(new RegExp(`/${locale}/studio`));
      await ownerPage.goto(`/${locale}/studio/portfolio`);
      await expect(ownerPage.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(ownerPage.getByRole("link", { name: copy.portfolio.editAvatar })).toBeVisible();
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
  test("owner can edit and hide an existing public portfolio from Studio", async ({ page }, info) => {
    test.setTimeout(150_000);
    const locale = projectLocale(info);
    const copy = locale === "id" ? id : en;
    const slug = `hide-${Date.now().toString(36)}`;
    const owner = await createVerifiedUser({ locale, skipWelcomeSample: true });
    try {
      const { profileId } = await seedBulkPortfolioProjects(owner.id, slug, 1);
      const { db, pool } = openTestDb();
      try {
        await db.update(creatorProfiles).set({ isPublic: true }).where(eq(creatorProfiles.id, profileId));
      } finally { await pool.end(); }
      expect((await page.request.get(`/${locale}/creators/${slug}`)).status()).toBe(200);
      await page.goto(`/${locale}/sign-in?callbackURL=${encodeURIComponent(`/${locale}/studio/portfolio`)}`);
      await page.getByLabel(copy.auth.email).fill(owner.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio/portfolio`), { timeout: 60_000 });
      await page.getByRole("button", { name: copy.portfolio.editProfile }).click();
      await page.getByRole("checkbox", { name: copy.portfolio.makePublic }).uncheck();
      await page.getByRole("button", { name: copy.portfolio.save, exact: true }).click();
      await page.getByRole("button", { name: copy.portfolio.hideProfileTitle, exact: true }).click();
      await expect(page.getByText(copy.portfolio.profilePrivateStatus, { exact: true })).toBeVisible();
      expect((await page.request.get(`/${locale}/creators/${slug}`)).status()).toBe(404);
    } finally {
      await deleteFixtureUsers([owner.id]);
    }
  });

});
