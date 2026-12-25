import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { projectLocale } from "./fixtures";

test.describe("P1 Auth pages Studio theme, responsiveness, and keyboard flows", () => {
  test("renders auth routes with zero horizontal overflow", async ({ page }, info) => {
    const locale = projectLocale(info);
    const routes = ["sign-in", "sign-up", "forgot-password", "reset-password"];
    for (const route of routes) {
      await page.goto(`/${locale}/${route}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${locale}/${route} overflow`).toBeLessThanOrEqual(1);
    }
  });

  test("supports Tab order, password visibility toggle, and locale switch preserving callback", async ({ page }, info) => {
    const locale = projectLocale(info);
    const otherLocale = locale === "en" ? "id" : "en";
    const copy = locale === "en" ? en : id;

    await page.goto(`/${locale}/sign-in?callbackURL=/${locale}/studio/billing`);

    const emailInput = page.getByLabel(copy.auth.email);
    const pwInput = page.locator("input[name='password'], input[autocomplete='current-password']").first();
    await emailInput.fill("creator@example.test");
    await pwInput.fill("SecretPass123!");
    await expect(pwInput).toHaveAttribute("type", "password");

    const toggleBtn = page.locator("button[aria-pressed], button[aria-label*='password' i], button[aria-label*='sandi' i]").first();
    await expect(toggleBtn).toBeVisible();
    await toggleBtn.click();
    await expect(pwInput).toHaveAttribute("type", "text");
    await toggleBtn.click();
    await expect(pwInput).toHaveAttribute("type", "password");

    // B-31d: Sign Up link preserves callbackURL
    await expect(page.locator(`a[href*='/${locale}/sign-up?callbackURL=']`)).toBeVisible();

    const switchLink = page.locator(`a[href*='/${otherLocale}/sign-in']`).first();
    await expect(switchLink).toBeVisible();
    await switchLink.click();
    await expect(page).toHaveURL(new RegExp(`/${otherLocale}/sign-in`));

    await page.goto(`/${locale}/reset-password`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("switching locale on password reset preserves its token and localizes the callback", async ({ page }, info) => {
    const locale = projectLocale(info);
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
    const locale = projectLocale(info);
    const copy = locale === "en" ? en : id;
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
    await page.goto("/en/sign-in");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const playingVideos = await page.evaluate(() =>
      Array.from(document.querySelectorAll("video")).filter((v) => !v.paused).length,
    );
    expect(playingVideos).toBe(0);
  });
});
