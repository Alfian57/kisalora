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
import { verificationCode } from "./mailpit";

test("open and preview the Verdant sample on the project hub", async ({ page }, info) => {
  const locale = info.project.name.startsWith("id") ? "id" : "en";
  const copy = locale === "en" ? en : id;
  const hub = locale === "en" ? hubEn : hubId;
  const editor = locale === "en" ? editorEn : editorId;
  const creative = locale === "en" ? creativeEn : creativeId;
  const email = `demo-${randomUUID()}@example.test`;
  const password = `test-${randomUUID()}`;
  const folder = `Short films ${randomUUID().slice(0, 6)}`;
  page.setDefaultTimeout(8_000);

  await page.setViewportSize({ width: locale === "id" ? 320 : 1440, height: 900 });
  await page.goto(`/${locale}/sign-up`);
  await page.getByLabel(copy.auth.name).fill("Demo creator");
  await page.getByLabel(copy.auth.email).fill(email);
  await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(password);
  await page.getByRole("button", { name: copy.auth.pages["sign-up"].submit }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/verify-email$`));
  await expect.poll(() => verificationCode(email), { timeout: 20_000 }).not.toBe("");
  await page.getByLabel(copy.auth.verification.label).fill(await verificationCode(email));
  await page.getByRole("button", { name: copy.auth.verification.submit }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));

  const trySample = page.getByRole("link", { name: hub.tryDemo, exact: true });
  await expect(trySample).toBeVisible();
  await trySample.click();
  await expect(page.getByRole("textbox", { name: copy.studio.name, exact: true })).toHaveValue(hub.demoTitle);
  await page.getByRole("button", { name: copy.studio.create, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/studio/universes/[a-f0-9-]{36}$`));

  const projectPath = new URL(page.url()).pathname;
  await page.goto(`/${locale}/studio`);
  await expect(page.getByText(hub.demoTitle, { exact: true })).toBeVisible();
  const favorite = page.getByRole("button", { name: hub.favorite.replace("{name}", hub.demoTitle) });
  await favorite.click();
  await expect(page.getByRole("button", { name: hub.unfavorite.replace("{name}", hub.demoTitle) })).toBeVisible();
  await page.getByRole("button", { name: hub.createFolder, exact: true }).click();
  await page.getByLabel(hub.folderLabel).fill(folder);
  await page.getByRole("dialog", { name: hub.createFolder }).getByRole("button", { name: hub.create, exact: true }).click();
  await expect(page.getByText(folder, { exact: true })).toBeVisible();
  await page.getByLabel(hub.options.replace("{name}", hub.demoTitle)).click();
  await page.getByRole("button", { name: hub.move, exact: true }).click();
  const moveDialog = page.getByRole("dialog", { name: hub.move });
  await moveDialog.getByRole("combobox").selectOption({ label: folder });
  await moveDialog.getByRole("button", { name: hub.save, exact: true }).click();

  await page.goto(`${projectPath}/stories`);
  const storyLink = page.getByRole("main").getByRole("link", { name: copy.creative.storyboard, exact: true });
  await expect(storyLink).toBeVisible();
  await storyLink.click();
  await expect(page.getByRole("heading", { name: /The Archive Reveals|Rahasia Arsip Terungkap/ })).toBeVisible();
  await page.getByRole("link", { name: creative.sequence, exact: true }).click();
  const preview = page.getByRole("region", { name: editor.preview });
  await expect(preview).toBeVisible();
  await page.screenshot({ path: `test-results/demo-${locale}.png`, fullPage: true });
  if (locale === "en") await expect(page.getByText(editor.readOnly, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: editor.export, exact: true }).click();
  const exportDialog = page.getByRole("dialog");
  await expect(exportDialog.getByText(editor.upgrade, { exact: true })).toBeVisible();
  await expect(exportDialog.getByRole("button", { name: editor.render, exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(preview.getByRole("button", { name: editor.play, exact: true })).toBeEnabled();
  const time = preview.locator("b");
  await expect(time).toHaveText("00:00:00:00");
  await preview.getByRole("button", { name: editor.play, exact: true }).click();
  await expect(preview.getByRole("button", { name: editor.pause, exact: true })).toBeVisible();
  await expect.poll(() => time.textContent()).not.toBe("00:00:00:00");
  await preview.getByRole("button", { name: editor.pause, exact: true }).click();

  if (locale === "id") {
    const dimensions = await page.evaluate(() => ({ body: document.body.scrollWidth, viewport: window.innerWidth }));
    expect(dimensions.body).toBeLessThanOrEqual(dimensions.viewport);
  }
});
