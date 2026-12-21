import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import en from "@/messages/en.json";
import id from "@/messages/id.json";

import { verificationCode } from "./mailpit";

test("verify email, create a project, upload media, and download a private project ZIP", async ({ page }, info) => {
  page.setDefaultTimeout(7_000);
  const locale = info.project.name.startsWith("id") ? "id" : "en";
  const copy = locale === "en" ? en : id;
  const dialogueCopy = copy.dialogue;
  async function dismissNotifications() {
    for (const dismiss of await page.getByRole("button", { name: copy.notifications.dismiss, exact: true }).all()) {
      await dismiss.click();
    }
  }
  const email = `studio-${randomUUID()}@example.test`;
  const password = `test-${randomUUID()}`;
  const project = `Verdant ${randomUUID().slice(0, 8)}`;
  await page.goto(`/${locale}`);
  await expect(page.getByRole("heading", { level: 1, name: "Kisalora" })).toBeVisible();
  await page.goto(`/${locale}/sign-up`);
  await page.getByLabel(copy.auth.name).fill("Studio creator");
  await page.getByLabel(copy.auth.email).fill(email);
  await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(password);
  await page.getByRole("button", { name: copy.auth.pages["sign-up"].submit }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/verify-email$`));
  await expect.poll(() => verificationCode(email)).not.toBe("");
  await page.getByLabel(copy.auth.verification.label).fill(await verificationCode(email));
  await page.getByRole("button", { name: copy.auth.verification.submit }).click();
  const site = new URL(page.url());
  await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));
  await page.goto(`/${locale}/studio/universes/new`);
  const projectName = page.getByRole("textbox", { name: copy.studio.name, exact: true });
  const create = page.getByRole("button", { name: copy.studio.create, exact: true });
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
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
  await page.unroute("**/api/v1/universes");
  await create.click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/studio/universes/[a-f0-9-]{36}$`));
  const projectPath = new URL(page.url()).pathname;
  await page.goto(`${projectPath}/assets`);
  const buffer = await sharp({ create: { width: 24, height: 24, channels: 3, background: "#164737" } }).png().toBuffer();
  await page.getByLabel(copy.assets.choose).and(page.locator('input[type="file"]'))
    .setInputFiles({ name: "reference.png", mimeType: "image/png", buffer });
  await page.getByRole("button", { name: copy.assets.upload, exact: true }).click();
  const downloadLink = page.getByRole("link", { name: copy.assets.download, exact: true }).first();
  await expect(downloadLink).toBeVisible();
  const fileUrl = await downloadLink.getAttribute("href");
  expect(fileUrl).toMatch(/^\/api\/v1\/assets\//);
  expect((await page.request.get(fileUrl!, { headers: { Range: "bytes=0-11" } })).status()).toBe(206);
  const anonymous = await page.context().browser()!.newContext({ baseURL: site.origin });
  expect((await anonymous.request.get(fileUrl!)).status()).toBe(401);
  await anonymous.close();

  await page.getByText(copy.assets.exportZip, { exact: true }).first().click();
  await page.getByLabel("reference.png", { exact: true }).check();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: copy.assets.exportZip, exact: true }).click();
  const downloaded = await pending;
  expect(downloaded.suggestedFilename()).toMatch(/^kisalora-[a-f0-9-]+\.zip$/);
  const file = await downloaded.path();
  expect((await readFile(file)).subarray(0, 4).toString("hex")).toBe("504b0304");

  const storyTitle = `Arrival ${randomUUID().slice(0, 8)}`;
  const storyPath = `${projectPath}/stories`;
  await page.goto(storyPath);
  await page.getByRole("textbox", { name: copy.creative.title, exact: true }).fill(storyTitle);
  await page.getByRole("button", { name: copy.creative.createStory, exact: true }).click();
  await dismissNotifications();
  const storyboardLink = page.getByRole("link", { name: copy.creative.storyboard, exact: true });
  await expect(storyboardLink).toBeVisible();
  await storyboardLink.click();
  await page.getByRole("textbox", { name: copy.creative.sceneTitle, exact: true }).fill("Station platform");
  await page.getByRole("button", { name: copy.creative.createScene, exact: true }).click();
  await dismissNotifications();
  await page.getByRole("textbox", { name: copy.creative.shotTitle, exact: true }).fill("Doors open");
  await page.getByRole("textbox", { name: copy.creative.action, exact: true }).fill("The doors open and Mira steps out.");
  await page.getByRole("button", { name: copy.creative.createShot, exact: true }).click();
  await dismissNotifications();
  await page.getByText(dialogueCopy.title).click();
  await page.getByText(dialogueCopy.addLine, { exact: true }).click();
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
  await expect(page.locator("[data-sonner-toaster]")).toHaveAttribute("data-x-position", "right");
  await expect(page.locator("[data-sonner-toaster]")).toHaveAttribute("data-y-position", "bottom");
  await failureToast.getByRole("button", { name: copy.notifications.dismiss }).click();
  await expect(failureToast).toHaveCount(0);
  await page.unroute(/\/api\/v1\/stories\/[^/]+\/dialogue$/);
  await page.getByRole("button", { name: dialogueCopy.add, exact: true }).click();
  const savedToast = page.locator("[data-sonner-toast]").filter({ hasText: dialogueCopy.saved });
  await expect(savedToast).toBeVisible();
  await savedToast.getByRole("button", { name: copy.notifications.dismiss }).click();
  await expect(savedToast).toHaveCount(0);
  await page.reload();
  await page.getByText(dialogueCopy.title).click();
  await expect(page.getByRole("paragraph").filter({ hasText: "We made it." })).toBeVisible();

  const portfolioSlug = `creator-${randomUUID().slice(0, 8)}`;
  await page.goto(`/${locale}/studio/portfolio`);
  await page.getByRole("textbox", { name: copy.portfolio.slug, exact: true }).fill(portfolioSlug);
  await page.getByRole("textbox", { name: copy.portfolio.displayName, exact: true }).fill("Studio creator");
  await page.getByLabel(copy.portfolio.makePublic, { exact: true }).check();
  await page.getByRole("button", { name: copy.portfolio.save, exact: true }).click();
  const profileSavedToast = page.locator("[data-sonner-toast]").filter({ hasText: copy.portfolio.saved });
  await expect(profileSavedToast).toBeVisible();
  await profileSavedToast.getByRole("button", { name: copy.notifications.dismiss }).click();
  await expect(profileSavedToast).toHaveCount(0);
  await page.getByRole("textbox", { name: copy.portfolio.preview, exact: true }).fill("A public text-only preview.");
  await page.getByLabel(copy.portfolio.publishThis, { exact: true }).check();
  const projectId = projectPath.split("/").at(-1);
  const entrySaved = page.waitForResponse((response) => response.request().method() === "POST"
    && new URL(response.url()).pathname === `/api/v1/universes/${projectId}/portfolio`);
  await page.getByRole("button", { name: copy.portfolio.saveEntry, exact: true }).click();
  expect((await entrySaved).status()).toBe(200);
  const entrySavedToast = page.locator("[data-sonner-toast]").filter({ hasText: copy.portfolio.saved });
  await expect(entrySavedToast).toBeVisible();
  await page.goto(`/${locale}/creators/${portfolioSlug}`);
  await expect(page.getByRole("heading", { name: "Studio creator" })).toBeVisible();
  await expect(page.getByText("A public text-only preview.", { exact: true })).toBeVisible();

  await page.goto(`${projectPath}/characters`);
  const characterSearch = page.getByRole("searchbox");
  await characterSearch.fill("Mira");
  await expect(page).toHaveURL(new RegExp(`[?&]q=Mira(?:&|$)`));
  await expect(characterSearch).toBeFocused();
  await expect(characterSearch).toHaveValue("Mira");
});
