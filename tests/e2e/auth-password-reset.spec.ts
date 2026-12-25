import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedUser, deleteFixtureUsers, projectLocale } from "./fixtures";
import { passwordResetLink } from "./mailpit";

test.describe("T-11: Forgot Password -> Mailpit -> Reset Password -> Sign In", () => {
  test("resets password end-to-end via email link and signs in with the new password", async ({ page }, info) => {
    const locale = projectLocale(info);
    const copy = locale === "id" ? id : en;
    const oldPassword = `OldPass-${randomUUID().slice(0, 8)}!`;
    const newPassword = `NewPass-${randomUUID().slice(0, 8)}!`;
    const account = await createVerifiedUser({ locale, password: oldPassword, skipWelcomeSample: true });

    try {
      await page.goto(`/${locale}/forgot-password`);
      await page.getByLabel(copy.auth.email).fill(account.email);
      await page.getByRole("button", { name: copy.auth.pages["forgot-password"].submit }).click();
      await expect(page.getByText(copy.auth.mailSent)).toBeVisible();

      await expect
        .poll(() => passwordResetLink(account.email), { timeout: 15_000, intervals: [250, 500, 1_000] })
        .toContain("reset-password");
      const link = await passwordResetLink(account.email);
      await page.goto(link);

      await page.getByPlaceholder(copy.auth.newPasswordPlaceholder, { exact: true }).fill(newPassword);
      await page.getByRole("button", { name: copy.auth.pages["reset-password"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));

      // Old password must fail
      await page.getByLabel(copy.auth.email).fill(account.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(oldPassword);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page.getByText(copy.auth.invalidSignIn)).toBeVisible();

      // New password succeeds
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(newPassword);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));
    } finally {
      await deleteFixtureUsers([account.id]);
    }
  });
});
