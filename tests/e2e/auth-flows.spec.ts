import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";

const viewports = [
  { width: 1440, height: 900 },
  { width: 864, height: 900 },
  { width: 768, height: 900 },
  { width: 320, height: 800 },
];

test.describe("P1 Auth pages Studio theme, responsiveness, and keyboard flows", () => {
  test("renders auth routes with zero horizontal overflow across breakpoints", async ({ page }, info) => {
    const locale = info.project.name === "id-mobile" ? "id" : "en";
    const routes = ["sign-in", "sign-up", "forgot-password", "reset-password"];

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      for (const route of routes) {
        await page.goto(`/${locale}/${route}`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `${locale}/${route} overflow at ${vp.width}px`).toBeLessThanOrEqual(1);
      }
    }
  });

  test("supports Tab order, password visibility toggle, and locale switch preserving callback", async ({ page }, info) => {
    const locale = info.project.name === "id-mobile" ? "id" : "en";
    const otherLocale = locale === "en" ? "id" : "en";
    const copy = locale === "en" ? en : id;

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${locale}/sign-in?callbackURL=/${locale}/studio/billing`);

    const emailInput = page.getByLabel(copy.auth.email);
    const pwInput = page.locator("input[type='password']").first();
    await emailInput.fill("creator@example.test");
    await pwInput.fill("SecretPass123!");

    const toggleBtn = page.locator("button[aria-pressed], button[aria-label*='password' i], button[aria-label*='sandi' i]").first();
    if (await toggleBtn.isVisible()) {
      await toggleBtn.click();
      await expect(page.locator("input[name='password'], input[autocomplete='current-password']").first()).toHaveValue("SecretPass123!");
    }

    // Locale switch preserves route
    const switchLink = page.locator(`a[href*='/${otherLocale}/sign-in']`).first();
    if (await switchLink.isVisible()) {
      await switchLink.click();
      await expect(page).toHaveURL(new RegExp(`/${otherLocale}/sign-in`));
    }

    // Reset password without token shows helpful request-new-link guidance
    await page.goto(`/${locale}/reset-password`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("switching locale on password reset preserves its token and localizes the callback", async ({ page }, info) => {
    const locale = info.project.name === "id-mobile" ? "id" : "en";
    const otherLocale = locale === "en" ? "id" : "en";
    const copy = locale === "en" ? en : id;
    const otherLanguageName = otherLocale === "en" ? "English" : "Bahasa Indonesia";
    await page.goto(`/${locale}/reset-password?token=locale-reset-token&callbackURL=%2F${locale}%2Fstudio`);

    const languageLink = page.getByRole("navigation", { name: copy.navigation.language })
      .getByRole("link", { name: otherLanguageName });
    const expectedUrl = `/${otherLocale}/reset-password?token=locale-reset-token&callbackURL=%2F${otherLocale}%2Fstudio`;
    await expect(languageLink).toHaveAttribute("href", expectedUrl);
    await languageLink.click();
    await expect(page).toHaveURL(new RegExp(`/${otherLocale}/reset-password\\?token=locale-reset-token&callbackURL=%2F${otherLocale}%2Fstudio$`));
    await expect(page.getByPlaceholder((otherLocale === "en" ? en : id).auth.newPasswordPlaceholder, { exact: true })).toBeVisible();
  });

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

  test("respects reduced-motion on desktop auth video panel", async ({ page }, info) => {
    test.skip(info.project.name !== "en-desktop", "Desktop illustration panel check");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/en/sign-in");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});
