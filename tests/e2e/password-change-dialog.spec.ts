import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import hubEn from "@/messages/hub-en.json";
import hubId from "@/messages/hub-id.json";
import id from "@/messages/id.json";
import { createVerifiedUser, deleteFixtureUsers, projectLocale } from "./fixtures";

test.describe("P0 Forced password rotation, menu password change, and sign-out", () => {
  test("validates and completes required password rotation, revoking secondary sessions", async ({ browser }, info) => {
    const locale = projectLocale(info);
    const copy = locale === "en" ? en : id;
    const replacement = `RotatedPass-${randomUUID().slice(0, 8)}!`;
    const account = await createVerifiedUser({
      locale,
      mustChangePassword: true,
      skipWelcomeSample: true,
    });

    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const page = await ctx1.newPage();
    const otherPage = await ctx2.newPage();

    try {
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

      await page.keyboard.press("Escape");
      await expect(dialog).toBeVisible();

      await dialog.getByRole("textbox", { name: copy.passwordChange.currentPassword, exact: true }).fill(account.password);
      await dialog.getByRole("textbox", { name: copy.passwordChange.newPassword, exact: true }).fill(replacement);
      await dialog.getByRole("textbox", { name: copy.passwordChange.confirmPassword, exact: true }).fill("WrongConfirm123!");
      await dialog.getByRole("button", { name: copy.passwordChange.submit }).click();
      await expect(dialog).toBeVisible();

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

  test("confirms Sign Out cancel and confirm for credential user", async ({ page }, info) => {
    const locale = projectLocale(info);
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

      const hubCopy = locale === "en" ? hubEn : hubId;
      const accountMenu = page.locator(`[data-tour='studio-account-menu'] summary[aria-label="${hubCopy.account}"]`).first();
      await accountMenu.click();
      await expect(page.getByRole("button", { name: copy.passwordChange.change })).toBeVisible();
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

  test("hides Change Password for OAuth-only accounts", async ({ browser, baseURL }, info) => {
    const locale = projectLocale(info);
    const copy = locale === "en" ? en : id;
    const oauthUser = await createVerifiedUser({
      locale,
      skipWelcomeSample: true,
      oauthOnly: true,
    });
    const ctx = await browser.newContext({ baseURL });
    const page = await ctx.newPage();

    try {
      const { makeSignature } = await import("better-auth/crypto");
      const { openTestDb } = await import("./fixtures");
      const { session } = await import("@/db/schema");
      const token = `e2e-oauth-${randomUUID()}`;
      const secret = process.env.BETTER_AUTH_SECRET?.trim() ?? "";
      if (!secret) throw new Error("BETTER_AUTH_SECRET is required to sign E2E OAuth session cookie.");
      const { db, pool } = openTestDb();
      try {
        await db.insert(session).values({
          token,
          userId: oauthUser.id,
          expiresAt: new Date(Date.now() + 60 * 60_000),
        });
      } finally {
        await pool.end();
      }

      const signedToken = `${token}.${await makeSignature(token, secret)}`;
      const origin = baseURL ?? process.env.KISALORA_E2E_URL ?? "http://127.0.0.1:3107";
      const secure = new URL(origin).protocol === "https:";
      await ctx.addCookies([
        {
          name: secure ? "__Secure-better-auth.session_token" : "better-auth.session_token",
          value: signedToken,
          url: origin,
          httpOnly: true,
          secure,
          sameSite: "Lax",
        },
      ]);

      await page.goto(`/${locale}/studio`);
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));

      const hubCopy = locale === "en" ? hubEn : hubId;
      const accountMenu = page.locator(`[data-tour='studio-account-menu'] summary[aria-label="${hubCopy.account}"]`).first();
      await expect(accountMenu).toBeVisible();
      await accountMenu.click();
      await expect(page.getByRole("button", { name: copy.studio.signOut })).toBeVisible();
      await expect(page.getByRole("button", { name: copy.passwordChange.change })).toHaveCount(0);
    } finally {
      await ctx.close();
      await deleteFixtureUsers([oauthUser.id]);
    }
  });
});
