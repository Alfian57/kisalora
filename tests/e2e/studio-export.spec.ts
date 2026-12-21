import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import copy from "@/messages/en.json";
import hub from "@/messages/hub-en.json";
import editor from "@/messages/editor-en.json";
import creative from "@/messages/creative-en.json";
import { verificationCode } from "./mailpit";

test.use({ actionTimeout: 6_000 });
test.setTimeout(150_000);

test("edit, autosave, and render a custom range for download", async ({ page }, info) => {
  test.skip(process.env.KISALORA_E2E_RENDER !== "1" || info.project.name !== "en-desktop", "Requires the isolated test render worker");
  const email = `export-${randomUUID()}@example.test`;
  const password = `test-${randomUUID()}`;
  page.setDefaultTimeout(6_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/en/sign-up");
  await page.getByLabel(copy.auth.name).fill("Export creator");
  await page.getByLabel(copy.auth.email).fill(email);
  await page.locator("input[type=password]").fill(password);
  await page.getByRole("button", { name: copy.auth.pages["sign-up"].submit }).click();
  await expect(page).toHaveURL(/\/en\/verify-email$/);
  await expect.poll(() => verificationCode(email), { timeout: 20_000 }).not.toBe("");
  await page.getByLabel(copy.auth.verification.label).fill(await verificationCode(email));
  await page.getByRole("button", { name: copy.auth.verification.submit }).click();
  await expect(page).toHaveURL(/\/en\/studio$/);

  const sample = page.getByRole("link", { name: hub.tryDemo, exact: true });
  await expect(sample).toBeVisible();
  await sample.click();
  await page.getByRole("textbox", { name: copy.studio.name, exact: true }).fill(hub.demoTitle);
  await page.getByRole("button", { name: copy.studio.create, exact: true }).click();
  await expect(page).toHaveURL(/\/en\/studio\/universes\/[a-f0-9-]{36}$/);
  const projectPath = new URL(page.url()).pathname;

  const checkoutResponse = await page.request.post("/api/v1/billing/checkout", {
    headers: { Origin: new URL(page.url()).origin, "Idempotency-Key": randomUUID(), "x-kisalora-locale": "en" },
    data: { kind: "subscription", code: "starter" },
  });
  expect(checkoutResponse.ok()).toBeTruthy();
  const checkout = await checkoutResponse.json() as { data: { id: string } };
  const confirmResponse = await page.request.post(`/api/v1/billing/checkout/${checkout.data.id}/simulate`, {
    headers: { Origin: new URL(page.url()).origin }, data: { action: "confirm" },
  });
  expect(confirmResponse.ok()).toBeTruthy();

  await page.goto(`${projectPath}/stories`);
  await page.getByRole("main").getByRole("link", { name: copy.creative.storyboard, exact: true }).click();
  await expect(page.getByRole("heading", { name: /The Archive Reveals/ })).toBeVisible();
  await page.getByRole("link", { name: creative.sequence, exact: true }).click();
  await expect(page.getByRole("region", { name: editor.timeline })).toBeVisible();
  const clip = page.getByRole("button", { name: /^V1 · / }).first();
  await expect(clip).toBeVisible();
  const before = await page.getByRole("button", { name: /^V1 · / }).count();
  await clip.click();
  await page.getByRole("button", { name: editor.duplicate, exact: true }).click();
  await expect(page.getByRole("button", { name: /^V1 · / })).toHaveCount(before + 1);
  await expect(page.getByText(new RegExp(`${editor.saved} · v2`))).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(page.getByText(new RegExp(`${editor.saved} · v2`))).toBeVisible();

  await page.getByRole("button", { name: editor.export, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(editor.scope).selectOption("range");
  await dialog.getByLabel(editor.start).fill("0");
  await dialog.getByLabel(editor.end).fill("3");
  const render = dialog.getByRole("button", { name: editor.render, exact: true });
  await expect(render).toBeEnabled();
  await render.click();
  await expect(dialog.getByText(new RegExp(`${editor.completed} · 720p · v2`))).toBeVisible({ timeout: 40_000 });
  const download = dialog.getByRole("link", { name: editor.download, exact: true });
  await expect(download).toBeVisible();
  const response = await page.request.get(new URL(await download.getAttribute("href") ?? "", page.url()).toString());
  expect(response.ok()).toBeTruthy();
  expect(response.headers()["content-type"]).toContain("video/mp4");
  expect((await response.body()).byteLength).toBeGreaterThan(10_000);
});
