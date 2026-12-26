import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import hubEn from "@/messages/hub-en.json";
import hubId from "@/messages/hub-id.json";
import editorEn from "@/messages/editor-en.json";
import editorId from "@/messages/editor-id.json";
import creativeEn from "@/messages/creative-en.json";
import creativeId from "@/messages/creative-id.json";
import { createVerifiedUser, deleteFixtureUsers, isMobileProject, projectLocale } from "./fixtures";

test("choose and preview the Verdant sample on the project hub", async ({ page }, info) => {
  const locale = projectLocale(info);
  const copy = locale === "en" ? en : id;
  const hub = locale === "en" ? hubEn : hubId;
  const editor = locale === "en" ? editorEn : editorId;
  const creative = locale === "en" ? creativeEn : creativeId;
  const folder = `Short films ${randomUUID().slice(0, 6)}`;
  const owner = await createVerifiedUser({ locale, freshOnboarding: true });

  try {
    await page.goto(`/${locale}/sign-in`);
    await page.getByLabel(copy.auth.email).fill(owner.email);
    await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
    await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/onboarding$`));
    await page.getByRole("button", { name: copy.onboardingPage.continueButton }).click();
    await expect(page).toHaveURL(/\/studio\/universes\//);
    await page.goto(`/${locale}/studio`);
    const projectLink = page.locator("main a[href*='/studio/universes/']").first();
    await expect(projectLink).toBeVisible();
    const projectPath = new URL((await projectLink.getAttribute("href")) ?? "", page.url()).pathname;

    // Favorite & folder organization
    const favorite = page.locator("main button[aria-pressed]").first();
    await favorite.click();
    await expect(page.getByRole("button", { name: hub.createFolder, exact: true })).toBeVisible();
    await page.getByRole("button", { name: hub.createFolder, exact: true }).click();
    await page.getByLabel(hub.folderLabel).fill(folder);
    await page.getByRole("dialog", { name: hub.createFolder }).getByRole("button", { name: hub.create, exact: true }).click();
    await expect(page.getByText(folder, { exact: true })).toBeVisible();

    // Open Storyboard -> Editor preview
    await page.goto(`${projectPath}/stories`);
    const storyLink = page.getByRole("main").getByRole("link", { name: copy.creative.storyboard, exact: true });
    await expect(storyLink).toBeVisible();
    await storyLink.click();
    await expect(page).toHaveURL(/\/stories\/[a-f0-9-]{36}$/);
    await expect(page.getByRole("heading", { name: /The Archive Reveals|Rahasia Arsip Terungkap/ })).toBeVisible();
    await page.getByRole("link", { name: creative.sequence, exact: true }).click();
    const preview = page.getByRole("region", { name: editor.preview });
    await expect(preview).toBeVisible();

    await page.getByRole("button", { name: editor.export, exact: true }).click();
    const exportDialog = page.getByRole("dialog");
    await expect(exportDialog).toBeVisible();
    await expect(exportDialog).toContainText(/watermark/i);
    await exportDialog.getByLabel(editor.scope).selectOption("range");
    await expect(exportDialog.getByRole("button", { name: editor.render, exact: true })).toBeEnabled();
    await page.keyboard.press("Escape");

    await expect(preview.getByRole("button", { name: editor.play, exact: true })).toBeEnabled();
    const time = preview.locator("b");
    await expect(time).toHaveText("00:00:00:00");
    await preview.getByRole("button", { name: editor.play, exact: true }).click();
    await expect(preview.getByRole("button", { name: editor.pause, exact: true })).toBeVisible();
    await expect.poll(() => time.textContent()).not.toBe("00:00:00:00");
    await preview.getByRole("button", { name: editor.pause, exact: true }).click();

    if (isMobileProject(info)) {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    }
  } finally {
    await deleteFixtureUsers([owner.id]);
  }
});
