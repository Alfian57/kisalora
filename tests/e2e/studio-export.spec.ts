import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import copy from "@/messages/en.json";
import editor from "@/messages/editor-en.json";
import creative from "@/messages/creative-en.json";
import { createVerifiedUser, deleteFixtureUsers } from "./fixtures";

test.use({ actionTimeout: 6_000 });
test.setTimeout(150_000);

test("edit, autosave, and render a custom range for download", async ({ page }, info) => {
  test.skip(process.env.KISALORA_E2E_RENDER !== "1" || info.project.name !== "en-desktop", "Requires the isolated test render worker");
  const owner = await createVerifiedUser({ locale: "en" });

  try {
    await page.goto("/en/sign-in");
    await page.getByLabel(copy.auth.email).fill(owner.email);
    await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
    await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
    await expect(page).toHaveURL(/\/en\/studio$/);

    // Auto-onboarding seeds The Verdant Archive automatically (allow extra time on cold dev server)
    const projectLink = page.locator("main a[href*='/studio/universes/']").first();
    await expect(projectLink).toBeVisible({ timeout: 45_000 });
    const projectPath = new URL((await projectLink.getAttribute("href")) ?? "", page.url()).pathname;

    // Upgrade to starter via mock checkout
    const checkoutResponse = await page.request.post("/api/v1/billing/checkout", {
      headers: { Origin: new URL(page.url()).origin, "Idempotency-Key": randomUUID(), "x-kisalora-locale": "en" },
      data: { kind: "subscription", code: "starter" },
    });
    expect(checkoutResponse.ok()).toBeTruthy();
    const checkout = (await checkoutResponse.json()) as { data: { id: string } };
    const confirmResponse = await page.request.post(`/api/v1/billing/checkout/${checkout.data.id}/simulate`, {
      headers: { Origin: new URL(page.url()).origin },
      data: { action: "confirm" },
    });
    expect(confirmResponse.ok()).toBeTruthy();

    await page.goto(`${projectPath}/stories`);
    await page.getByRole("main").getByRole("link", { name: copy.creative.storyboard, exact: true }).click();
    await expect(page).toHaveURL(/\/stories\/[a-f0-9-]{36}(?:[?#]|$)/);
    await expect(page.getByRole("heading", { name: /The Archive Reveals/ })).toBeVisible();
    await page.getByRole("link", { name: creative.sequence, exact: true }).and(page.locator(":visible")).first().click();
    await expect(page.getByRole("region", { name: editor.timeline })).toBeVisible();

    const clip = page.getByRole("button", { name: /^V1 · / }).first();
    await expect(clip).toBeVisible();
    await clip.click();
    await page.getByRole("button", { name: editor.duplicate, exact: true }).click();
    const saveButton = page.getByRole("button", { name: new RegExp(`^${editor.save}:`) });
    await expect(saveButton.locator("[data-save-status]")).toHaveText(editor.saved, { timeout: 15_000 });
    await expect(saveButton).toBeDisabled();
    await page.reload();
    const reloadedSaveButton = page.getByRole("button", { name: new RegExp(`^${editor.save}:`) });
    await expect(reloadedSaveButton.locator("[data-save-status]")).toHaveText(editor.saved);

    await page.getByRole("button", { name: editor.export, exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(editor.scope).selectOption("range");
    await dialog.getByLabel(editor.resolution).selectOption("720");
    await dialog.getByLabel(editor.start).fill("0");
    await dialog.getByLabel(editor.end).fill("3");
    const render = dialog.getByRole("button", { name: editor.render, exact: true });
    await expect(render).toBeEnabled();
    await render.click();
    await expect(dialog.getByText(new RegExp(`${editor.completed} · 720p · v2`))).toBeVisible({ timeout: 40_000 });
    const download = dialog.getByRole("link", { name: editor.download, exact: true });
    await expect(download).toBeVisible();
    const response = await page.request.get(new URL((await download.getAttribute("href")) ?? "", page.url()).toString());
    expect(response.ok()).toBeTruthy();
    expect(response.headers()["content-type"]).toContain("video/mp4");
    expect((await response.body()).byteLength).toBeGreaterThan(10_000);
  } finally {
    await deleteFixtureUsers([owner.id]);
  }
});
