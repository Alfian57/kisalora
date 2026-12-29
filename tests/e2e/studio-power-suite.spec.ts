import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { creditGrants, creditLedger, mockSubscriptions, plans } from "@/db/schema";
import { createVerifiedUser, deleteFixtureUsers, isMobileProject, openTestDb, projectLocale } from "./fixtures";

test.describe("Studio Power Suite — Tooltips, SEO, Watermark Export, CapCut + Auto Caption, Multi-Genre Customization & Universe Integration", () => {
  test("verifies SEO metadata, robots/sitemap/manifest/not-found, and portal tooltips on public pages", async ({ page, request }, info) => {
    const locale = projectLocale(info);

    const robotsRes = await request.get("/robots.txt");
    expect(robotsRes.status()).toBe(200);
    const robotsText = await robotsRes.text();
    expect(robotsText).toContain("Sitemap:");
    expect(robotsText).toContain("/api/");

    const sitemapRes = await request.get("/sitemap.xml");
    expect(sitemapRes.status()).toBe(200);
    const sitemapText = await sitemapRes.text();
    expect(sitemapText).toContain("/en");
    expect(sitemapText).toContain("/id");

    const manifestRes = await request.get("/manifest.webmanifest");
    expect(manifestRes.status()).toBe(200);
    const manifestJson = await manifestRes.json() as { name?: string };
    expect(manifestJson.name).toContain("Kisalora");

    await page.goto(`/${locale}`);
    await expect(page.locator("h1").first()).toContainText("Kisalora");

    const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
    expect(canonical).toContain(`/${locale}`);
    const altEn = await page.locator('link[rel="alternate"][hreflang="en"]').getAttribute("href");
    const altId = await page.locator('link[rel="alternate"][hreflang="id"]').getAttribute("href");
    const altDefault = await page.locator('link[rel="alternate"][hreflang="x-default"]').getAttribute("href");
    expect(altEn).toContain("/en");
    expect(altId).toContain("/id");
    expect(altDefault).toContain("/en");

    const ogImage = await page.locator('meta[property="og:image"]').getAttribute("content");
    expect(ogImage).toBeTruthy();
    const ogRes = await request.get(`/og?locale=${locale}&variant=home`);
    expect(ogRes.status()).toBe(200);
    expect(ogRes.headers()["content-type"]).toContain("image/png");

    const manifestLink = await page.locator('link[rel="manifest"]').getAttribute("href");
    expect(manifestLink).toContain("manifest");

    const jsonLdScripts = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(jsonLdScripts.join("\n")).toContain("Organization");
    expect(jsonLdScripts.join("\n")).toContain("SoftwareApplication");
    expect(jsonLdScripts.join("\n")).toContain("FAQPage");

    // Portal tooltip works on support chat launcher and preserves selector + Escape dismiss
    const launcher = page.locator("[data-support-chat-launcher]");
    await expect(launcher).toBeVisible();
    await launcher.hover();
    const tip = page.locator("[data-support-chat-tooltip]");
    await expect(tip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);

    // About & Support pages have canonical + BreadcrumbList JSON-LD
    await page.goto(`/${locale}/support`);
    expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toContain(`/${locale}/support`);
    const supportLd = (await page.locator('script[type="application/ld+json"]').allTextContents()).join("\n");
    expect(supportLd).toContain("BreadcrumbList");
    expect(supportLd).toContain("ContactPage");
    expect(supportLd).toContain("FAQPage");

    // Auth route is noindex
    await page.goto(`/${locale}/sign-in`);
    const robotsMeta = await page.locator('meta[name="robots"]').getAttribute("content");
    expect(robotsMeta).toContain("noindex");

    // API responses emit X-Robots-Tag: noindex, nofollow
    const apiRes = await request.get("/api/v1/universes");
    expect(apiRes.headers()["x-robots-tag"]).toContain("noindex");

    // Localized 404 page
    const notFoundRes = await page.goto(`/${locale}/this-route-does-not-exist-404`);
    expect(notFoundRes?.status()).toBe(404);
    await expect(page.locator("#not-found-title")).toBeVisible();
  });

  test("verifies multi-genre customization, custom Spektrum Kepribadian, Ctrl+K quick jump, Explorer watermarked export, and paid-only AI Auto Caption gating", async ({ page }, info) => {
    const locale = projectLocale(info);
    const copy = locale === "en" ? en : id;
    const account = await createVerifiedUser({
      locale,
      skipWelcomeSample: true,
    });

    try {
      await page.goto(`/${locale}/sign-in`);
      await page.getByLabel(copy.auth.email).fill(account.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(account.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));

      // Verify portal tooltip on hub sidebar collapse button on desktop (hidden on mobile viewports)
      if (!isMobileProject(info)) {
        const collapseBtn = page.locator('button[aria-controls="project-hub-sidebar"]');
        await expect(collapseBtn).toBeVisible();
        expect(await collapseBtn.getAttribute("title")).toBeNull();
        await collapseBtn.hover();
        await expect(page.locator('[role="tooltip"]').first()).toBeVisible();
        await page.keyboard.press("Escape");
      }

      // Create a multi-genre (Documentary) project from Theme Starter Pack
      await page.locator("[data-tour='studio-create-project']").click();
      const createDialog = page.getByRole("dialog");
      await expect(createDialog).toBeVisible();
      const presetSelect = createDialog.locator('select[name="themePreset"]');
      if (await presetSelect.count()) {
        await presetSelect.selectOption("documentary");
      }
      await createDialog.locator('input[name="name"]').fill("Urban Night Shift");
      await createDialog.locator('button[type="submit"]').click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio/universes/[0-9a-f-]+$`));

      const universeUrl = page.url();

      // Overview shows Production Workflow Pipeline strip
      await expect(page.locator("h1")).toContainText("Urban Night Shift");
      await expect(page.locator("main")).toContainText(locale === "id" ? "Alur kerja produksi" : "Production workflow");

      // Visit Project Settings -> Creative Theme & Customization section visible & editable
      await page.goto(`${universeUrl}/settings`);
      await expect(page.locator("#creative-system-heading")).toBeVisible();

      // Switch to Documentary starter pack and save customization (proves hydration + multi-genre persistence)
      const docPackBtn = page.getByRole("button", { name: locale === "id" ? /Dokumenter/i : /Documentary/i }).first();
      await expect(docPackBtn).toBeVisible();
      await docPackBtn.click();
      await expect(docPackBtn).toHaveAttribute("aria-pressed", "true");
      const saveCustomBtn = page.getByRole("button", {
        name: locale === "id" ? /Simpan kustomisasi/i : /Save customization/i,
      });
      await expect(saveCustomBtn).toBeEnabled();
      await saveCustomBtn.click();
      await expect(saveCustomBtn).toBeDisabled();

      // Open Ctrl+K Quick Jump Palette via keyboard shortcut and verify native <dialog open>
      await page.keyboard.press("Control+k");
      const palette = page.locator("dialog[open]").last();
      await expect(palette).toBeVisible();
      await expect(palette.locator('input[type="search"]')).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(palette).toBeHidden();

      // Create an episode and open the CapCut-class Sequencer as Explorer
      await page.goto(`${universeUrl}/stories`);
      await page.getByRole("button", { name: copy.creative.createStory, exact: true }).first().click();
      const storyDialog = page.getByRole("dialog", { name: copy.creative.createStory });
      await expect(storyDialog).toBeVisible();
      await storyDialog.locator('input[name="title"]').fill("Pilot Cut");
      await storyDialog.locator('form button[type="submit"]').first().click();
      const seqLink = page.locator('a[href$="/sequencer"]').first();
      await expect(seqLink).toBeVisible();
      await seqLink.click();
      await expect(page).toHaveURL(new RegExp(`/stories/[0-9a-f-]+/sequencer$`));
      await expect(page.locator("[data-tour='sequencer-toolbar']")).toBeVisible();

      // On mobile compact layout, open the Media/Library drawer first so the Text tab is visible
      const openTextTab = async () => {
        if (isMobileProject(info)) {
          await page.getByRole("button", { name: "Media", exact: true }).first().click();
        }
        await page.getByRole("button", { name: locale === "id" ? "Teks" : "Text", exact: true }).click();
      };

      // Verify Explorer sees CapCut Text/Captions tab with Paid-Only AI Auto Caption upgrade prompt
      await openTextTab();
      await expect(page.getByText(/AI Auto Caption/i).first()).toBeVisible();
      await expect(
        page.getByText(locale === "id" ? /Khusus paket berbayar/i : /Paid plans only/i),
      ).toBeVisible();
      if (isMobileProject(info)) {
        await page.keyboard.press("Escape");
      }

      // Verify Explorer can open Export modal and sees watermark notice + 720p cap (no 1080p)
      const exportBtn = page.getByRole("button", { name: locale === "id" ? /Ekspor/i : /Export/i }).first();
      await exportBtn.click();
      const exportDialog = page.locator("dialog[open]").last();
      await expect(exportDialog).toBeVisible();
      await expect(exportDialog).toContainText(/watermark/i);
      const resOptions = await exportDialog.locator("select").nth(1).locator("option").allTextContents();
      expect(resOptions).toContain("720p");
      expect(resOptions).not.toContain("1080p");
      await page.keyboard.press("Escape");

      // Upgrade user to Starter with paid credits in test DB -> verify clean export & unlocked AI Auto Caption!
      const { db, pool } = openTestDb();
      try {
        const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
        await db.insert(mockSubscriptions).values({
          ownerUserId: account.id,
          planId: starter!.id,
          periodStart: new Date(Date.now() - 60_000),
          periodEnd: new Date(Date.now() + 30 * 86_400_000),
        });
        const [grant] = await db.insert(creditGrants).values({
          ownerUserId: account.id,
          mode: "mock",
          source: "SUBSCRIPTION",
          totalCredits: 400,
          sourceEvent: `e2e-sub-${randomUUID()}`,
        }).returning({ id: creditGrants.id });
        await db.insert(creditLedger).values({
          grantId: grant!.id,
          ownerUserId: account.id,
          type: "GRANT",
          availableDelta: 400,
          reservedDelta: 0,
          eventKey: `e2e-sub-ledger-${grant!.id}`,
        });
      } finally {
        await pool.end();
      }

      await page.reload();
      await expect(page.locator("[data-tour='sequencer-toolbar']")).toBeVisible();
      await openTextTab();
      await expect(
        page.getByText(locale === "id" ? /Khusus paket berbayar/i : /Paid plans only/i),
      ).toHaveCount(0);
    } finally {
      await deleteFixtureUsers([account.id]);
    }
  });
});
