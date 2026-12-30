import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedUser, deleteFixtureUsers } from "./fixtures";

test("create a project, upload media, download a private project ZIP, add dialogue, and verify character search", async ({ page }, info) => {
  page.setDefaultTimeout(8_000);
  const locale = info.project.name.startsWith("id") ? "id" : "en";
  const copy = locale === "en" ? en : id;
  const dialogueCopy = copy.dialogue;
  async function dismissNotifications() {
    const dismissButtons = page.getByRole("button", { name: copy.notifications.dismiss, exact: true });
    for (let attempt = 0; attempt < 6; attempt += 1) {
      if ((await dismissButtons.count()) === 0) break;
      await dismissButtons.first().click({ timeout: 2_000 }).catch(() => undefined);
    }
  }
  const owner = await createVerifiedUser({ locale, skipWelcomeSample: true });
  const project = `Verdant ${randomUUID().slice(0, 8)}`;

  try {
    await page.goto(`/${locale}/sign-in`);
    await page.getByLabel(copy.auth.email).fill(owner.email);
    await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
    await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));

    await page.goto(`/${locale}/studio/universes/new`);
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));
    await page.getByRole("button", { name: copy.studio.new }).first().click();
    const createDialog = page.getByRole("dialog", { name: copy.studio.new });
    await expect(createDialog).toBeVisible();
    const projectName = createDialog.getByRole("textbox", { name: copy.studio.name, exact: true });
    const create = createDialog.getByRole("button", { name: copy.studio.create, exact: true });
    await page.route("**/api/v1/universes", (route) => route.fulfill({
      status: 422,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "VALIDATION_ERROR" } }),
    }));
    await expect(async () => {
      await projectName.fill(project);
      await create.click();
      await expect(page.getByRole("alert").filter({ hasText: copy.studio.validation })).toBeVisible({ timeout: 4000 });
    }).toPass({ timeout: 20_000 });
    await page.unroute("**/api/v1/universes");
    await create.click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio/universes/[a-f0-9-]{36}$`));
    const projectPath = new URL(page.url()).pathname;

    await page.goto(`${projectPath}/assets`);
    const buffer = await sharp({ create: { width: 24, height: 24, channels: 3, background: "#164737" } }).png().toBuffer();
    const uploadDialog = page.getByRole("dialog", { name: copy.assets.uploadDialogTitle });
    if (!(await uploadDialog.isVisible())) {
      await page.getByRole("button", { name: copy.assets.upload, exact: true }).click();
    }
    await expect(uploadDialog).toBeVisible();
    await uploadDialog.getByLabel(copy.assets.choose).and(page.locator('input[type="file"]'))
      .setInputFiles({ name: "reference.png", mimeType: "image/png", buffer });
    await uploadDialog.getByRole("button", { name: copy.assets.upload, exact: true }).click();
    await expect(uploadDialog).toHaveCount(0);

    const assetTile = page.getByRole("link", { name: /reference\.png/ }).first();
    await expect(assetTile).toBeVisible();
    await assetTile.click();
    const downloadLink = page.getByRole("link", { name: copy.assets.download, exact: true }).first();
    await expect(downloadLink).toBeVisible();
    const fileUrl = await downloadLink.getAttribute("href");
    expect(fileUrl).toMatch(/^\/api\/v1\/assets\//);

    // Select asset via gallery toggle and download ZIP (raw 206 Range / 401 checks live in security-ownership-media.test.ts)
    const selectLabel = copy.assets.selectAsset.replace("{name}", "reference.png");
    await page.getByRole("button", { name: selectLabel, exact: true }).click();
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: copy.assets.downloadZip, exact: true }).click();
    const downloaded = await pending;
    expect(downloaded.suggestedFilename()).toMatch(/^kisalora-assets-1\.zip$/);
    const file = await downloaded.path();
    expect((await readFile(file)).subarray(0, 4).toString("hex")).toBe("504b0304");

    const storyTitle = `Arrival ${randomUUID().slice(0, 8)}`;
    await page.goto(`${projectPath}/stories`);
    await page.getByRole("button", { name: copy.creative.createStory, exact: true }).first().click();
    const storyDialog = page.getByRole("dialog", { name: copy.creative.createStory });
    await expect(storyDialog).toBeVisible();
    await storyDialog.getByRole("textbox", { name: copy.creative.title, exact: true }).fill(storyTitle);
    await storyDialog.getByRole("button", { name: copy.creative.createStory, exact: true }).click();
    await dismissNotifications();
    const storyboardLink = page.getByRole("link", { name: copy.creative.storyboard, exact: true });
    await expect(storyboardLink).toBeVisible();
    await storyboardLink.click();
    await page.getByRole("button", { name: copy.creative.createScene, exact: true }).first().click();
    const sceneDialog = page.getByRole("dialog", { name: copy.creative.createScene });
    await expect(sceneDialog).toBeVisible();
    await sceneDialog.getByRole("textbox", { name: copy.creative.sceneTitle, exact: true }).fill("Station platform");
    await sceneDialog.getByRole("button", { name: copy.creative.createScene, exact: true }).click();
    await dismissNotifications();
    await expect(page).toHaveURL(/[?&]scene=[a-f0-9-]{36}/, { timeout: 15_000 });
    await page.getByRole("button", { name: copy.creative.createShot, exact: true }).first().click();
    const shotDialog = page.getByRole("dialog", { name: copy.creative.createShot });
    const shotTitleInput = shotDialog.getByRole("textbox", { name: copy.creative.shotTitle });
    await expect(shotTitleInput).toBeVisible({ timeout: 15_000 });
    await shotTitleInput.fill("Doors open");
    await shotDialog.getByRole("textbox", { name: copy.creative.action }).fill("The doors open and Mira steps out.");
    await shotDialog.getByRole("button", { name: copy.creative.createShot, exact: true }).click();
    await dismissNotifications();
    await page.getByRole("button", { name: dialogueCopy.addLine, exact: true }).click();
    await page.getByRole("textbox", { name: dialogueCopy.speaker, exact: true }).fill("Mira");
    await page.getByRole("textbox", { name: dialogueCopy.text, exact: true }).fill("We made it.");
    await page.route(/\/api\/v1\/stories\/[^/]+\/dialogue$/, (route) => route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "INTERNAL_ERROR" } }),
    }));
    await page.getByRole("button", { name: dialogueCopy.add, exact: true }).click();
    const failureToast = page.locator("[data-sonner-toast]").filter({ hasText: dialogueCopy.failed });
    await expect(failureToast).toBeVisible();
    await expect(failureToast).toHaveCount(0, { timeout: 10_000 });
    await page.unroute(/\/api\/v1\/stories\/[^/]+\/dialogue$/);
    await page.getByRole("button", { name: dialogueCopy.add, exact: true }).click();
    const savedToast = page.locator("[data-sonner-toast]").filter({ hasText: dialogueCopy.saved });
    await expect(savedToast).toBeVisible();
    await savedToast.getByRole("button", { name: copy.notifications.dismiss }).click();
    await page.reload();
    const savedDialogueText = page.locator("p").filter({ hasText: "We made it." }).first();
    await expect(savedDialogueText).toBeVisible();
    await expect(savedDialogueText).toContainText("We made it.");

    await page.goto(`${projectPath}/characters`);
    const characterSearch = page.getByRole("searchbox");
    await expect(characterSearch).toBeVisible();
    await expect(async () => {
      await characterSearch.fill("");
      await characterSearch.fill("Mira");
      await expect(page).toHaveURL(new RegExp(`[?&]q=Mira(?:&|$)`), { timeout: 5_000 });
    }).toPass({ timeout: 25_000 });
    await expect(characterSearch).toBeFocused();
    await expect(characterSearch).toHaveValue("Mira");
  } finally {
    await deleteFixtureUsers([owner.id]);
  }
});
