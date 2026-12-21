import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { verificationCode } from "./mailpit";

test("admin sessions land in the admin console and cannot use Studio APIs", async ({ page }, info) => {
  const locale = info.project.name === "id-mobile" ? "id" : "en";
  const copy = locale === "en" ? en : id;
  const email = `admin-access-${randomUUID()}@example.test`;
  const password = `temporary-${randomUUID()}`;
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  try {
    await page.goto(`/${locale}/sign-up`);
    await page.getByLabel(copy.auth.name).fill("Admin access creator");
    await page.getByLabel(copy.auth.email).fill(email);
    await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(password);
    await page.getByRole("button", { name: copy.auth.pages["sign-up"].submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/verify-email$`));
    await expect.poll(() => verificationCode(email), { timeout: 20_000 }).not.toBe("");
    await page.getByLabel(copy.auth.verification.label).fill(await verificationCode(email));
    await page.getByRole("button", { name: copy.auth.verification.submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));

    const changed = await pool.query(
      "UPDATE users SET role = 'admin', must_change_password = true WHERE email = $1", [email],
    );
    expect(changed.rowCount).toBe(1);

    await page.context().clearCookies();
    await page.goto(`/${locale}/sign-in`);
    await page.getByLabel(copy.auth.email).fill(email);
    await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(password);
    await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/admin$`));
    const dialog = page.getByRole("dialog", { name: copy.passwordChange.title });
    await expect(dialog).toBeVisible();
    await expect(page.locator("[aria-hidden='true'][inert]")).toContainText(copy.admin.title);
    await expect(page.locator("[aria-hidden='true'][inert]")).not.toContainText(copy.admin.lookupTitle);
    await dialog.getByRole("textbox", { name: copy.passwordChange.currentPassword, exact: true }).fill(password);
    const replacement = `replacement-${randomUUID()}`;
    await dialog.getByRole("textbox", { name: copy.passwordChange.newPassword, exact: true }).fill(replacement);
    await dialog.getByRole("textbox", { name: copy.passwordChange.confirmPassword, exact: true }).fill(replacement);
    await page.getByRole("button", { name: copy.passwordChange.submit }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("[inert]")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: copy.admin.title })).toBeVisible();
    await page.goto(`/${locale}/studio`);
    await expect(page).toHaveURL(new RegExp(`/${locale}/admin$`));
    expect((await page.request.get("/api/v1/universes")).status()).toBe(403);
    expect((await page.request.get("/api/v1/admin/overview")).status()).toBe(200);
  } finally {
    await pool.end();
  }
});
