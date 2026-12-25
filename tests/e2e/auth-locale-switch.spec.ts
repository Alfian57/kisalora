import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";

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
