import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { verificationCode } from "./mailpit";

test("required password rotation stays open over the inactive Studio hub", async ({ page }, info) => {
  const locale = info.project.name.startsWith("id") ? "id" : "en";
  const copy = locale === "en" ? en : id;
  const email = `password-dialog-${randomUUID()}@example.test`;
  const password = `temporary-${randomUUID()}`;
  const replacement = `replacement-${randomUUID()}`;
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  try {
    await page.setViewportSize({ width: locale === "id" ? 320 : 1440, height: 900 });
    await page.goto(`/${locale}/sign-up`);
    await page.getByLabel(copy.auth.name).fill("Password dialog creator");
    await page.getByLabel(copy.auth.email).fill(email);
    await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(password);
    await page.getByRole("button", { name: copy.auth.pages["sign-up"].submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/verify-email$`));
    await expect.poll(() => verificationCode(email), { timeout: 20_000 }).not.toBe("");
    await page.getByLabel(copy.auth.verification.label).fill(await verificationCode(email));
    await page.getByRole("button", { name: copy.auth.verification.submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));

    const changed = await pool.query("UPDATE users SET must_change_password = true WHERE email = $1", [email]);
    expect(changed.rowCount).toBe(1);
    await page.context().clearCookies();
    await page.goto(`/${locale}/sign-in`);
    await page.getByLabel(copy.auth.email).fill(email);
    await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(password);
    await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));

    const dialog = page.getByRole("dialog", { name: copy.passwordChange.title });
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCSS("background-color", "rgb(250, 248, 242)");
    await expect.poll(() => dialog.evaluate((element) => getComputedStyle(element, "::backdrop").backgroundColor))
      .toMatch(/rgba\(3, 6, 6, 0\.2\d+\)/);
    await expect.poll(() => dialog.evaluate((element) => getComputedStyle(element, "::backdrop").backdropFilter))
      .toBe("blur(2px)");
    await expect(page.locator("[aria-hidden='true'][inert]")).toContainText(copy.studio.emptyTitle);
    await expect(page.locator("[aria-hidden='true'][inert]")).toHaveCount(1);
    await page.screenshot({ path: `test-results/password-change-${locale}.png` });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();

    await dialog.getByRole("textbox", { name: copy.passwordChange.currentPassword, exact: true }).fill(password);
    await dialog.getByRole("textbox", { name: copy.passwordChange.newPassword, exact: true }).fill(replacement);
    await dialog.getByRole("textbox", { name: copy.passwordChange.confirmPassword, exact: true }).fill(replacement);
    await page.getByRole("button", { name: copy.passwordChange.submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("[inert]")).toHaveCount(0);
    await page.getByRole("link", { name: copy.studio.new, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio/universes/new$`));
    const removedRoute = await page.request.get(`/${locale}/change-password`);
    expect(await removedRoute.text()).toContain("This page could not be found");
  } finally {
    await pool.end();
  }
});
