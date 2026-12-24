import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedUser, deleteFixtureUsers } from "./fixtures";

test.describe("P1 Loading states and reduced-motion behavior", () => {
  test("redirects guest cleanly without leaving a stuck loading overlay", async ({ page }, info) => {
    const locale = info.project.name === "id-mobile" ? "id" : "en";
    const copy = locale === "en" ? en : id;
    await page.setViewportSize({ width: locale === "id" ? 320 : 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });

    await page.goto(`/${locale}/studio`);
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: copy.auth.pages["sign-in"].submit })).toBeEnabled();
    await expect(page.locator("dialog[open][data-loading]")).toHaveCount(0);
  });

  test("focuses forced password rotation dialog cleanly after studio load", async ({ page }, info) => {
    const locale = info.project.name === "id-mobile" ? "id" : "en";
    const copy = locale === "en" ? en : id;
    const account = await createVerifiedUser({
      locale,
      mustChangePassword: true,
      skipWelcomeSample: true,
    });
    try {
      await page.setViewportSize({ width: locale === "id" ? 320 : 1440, height: 900 });
      await page.goto(`/${locale}/sign-in`);
      await page.getByLabel(copy.auth.email).fill(account.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(account.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));

      const dialog = page.getByRole("dialog", { name: copy.passwordChange.title });
      await expect(dialog).toBeVisible();
      await expect(page.locator("[aria-hidden='true'][inert]")).toHaveCount(1);
    } finally {
      await deleteFixtureUsers([account.id]);
    }
  });

  test("keeps marketing hero interactive while plan catalog finishes loading", async ({ page }, info) => {
    const locale = info.project.name === "id-mobile" ? "id" : "en";
    const copy = locale === "en" ? en : id;
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/${locale}`);
    await expect(page.getByRole("link", { name: copy.hero.start }).first()).toBeEnabled();
    await expect(page.locator("#pricing")).toBeVisible();
  });
});
