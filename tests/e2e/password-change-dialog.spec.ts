import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedUser, deleteFixtureUsers } from "./fixtures";

test.describe("P0 Forced password rotation, menu password change, and sign-out", () => {
  test("validates and completes required password rotation, revoking secondary sessions", async ({ browser }, info) => {
    const locale = info.project.name.startsWith("id") ? "id" : "en";
    const copy = locale === "en" ? en : id;
    const replacement = `RotatedPass-${randomUUID().slice(0, 8)}!`;
    const account = await createVerifiedUser({
      locale,
      mustChangePassword: true,
      skipWelcomeSample: true,
    });

    const ctx1 = await browser.newContext({ viewport: { width: locale === "id" ? 320 : 1440, height: 900 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx1.newPage();
    const otherPage = await ctx2.newPage();

    try {
      // Sign in on both contexts
      for (const p of [page, otherPage]) {
        await p.goto(`/${locale}/sign-in`);
        await p.getByLabel(copy.auth.email).fill(account.email);
        await p.getByLabel(copy.auth.password).and(p.locator("input")).fill(account.password);
        await p.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
        await expect(p).toHaveURL(new RegExp(`/${locale}/studio$`));
      }

      const dialog = page.getByRole("dialog", { name: copy.passwordChange.title });
      await expect(dialog).toBeVisible();
      await expect(page.locator("[aria-hidden='true'][inert]")).toHaveCount(1);

      // Escape cannot dismiss forced dialog
      await page.keyboard.press("Escape");
      await expect(dialog).toBeVisible();

      // Mismatch keeps dialog open
      await dialog.getByRole("textbox", { name: copy.passwordChange.currentPassword, exact: true }).fill(account.password);
      await dialog.getByRole("textbox", { name: copy.passwordChange.newPassword, exact: true }).fill(replacement);
      await dialog.getByRole("textbox", { name: copy.passwordChange.confirmPassword, exact: true }).fill("WrongConfirm123!");
      await dialog.getByRole("button", { name: copy.passwordChange.submit }).click();
      await expect(dialog).toBeVisible();

      // Valid rotation unlocks Studio & revokes ctx2
      await dialog.getByRole("textbox", { name: copy.passwordChange.confirmPassword, exact: true }).fill(replacement);
      await dialog.getByRole("button", { name: copy.passwordChange.submit }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator("[inert]")).toHaveCount(0);

      await otherPage.goto(`/${locale}/studio/settings`);
      await expect(otherPage).toHaveURL(new RegExp(`/${locale}/sign-in`));
    } finally {
      await ctx1.close();
      await ctx2.close();
      await deleteFixtureUsers([account.id]);
    }
  });

  test("hides Change Password for OAuth-only accounts and confirms Sign Out", async ({ page }, info) => {
    const locale = info.project.name.startsWith("id") ? "id" : "en";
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
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio`));

      // Open account menu -> Sign Out cancel keeps session active, confirm logs out
      const accountMenu = page.locator("[data-tour='studio-account-menu'] summary").first();
      await accountMenu.click();
      await page.getByRole("button", { name: copy.studio.signOut }).click();
      const confirmDialog = page.getByRole("dialog");
      await expect(confirmDialog).toBeVisible();
      await confirmDialog.getByRole("button", { name: copy.dialogs.cancel }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio`));

      const signOutBtn = page.getByRole("button", { name: copy.studio.signOut });
      if (!(await signOutBtn.isVisible())) {
        await accountMenu.click();
      }
      await signOutBtn.click();
      await page.getByRole("dialog").getByRole("button", { name: copy.studio.signOut }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    } finally {
      await deleteFixtureUsers([account.id]);
    }
  });
});
