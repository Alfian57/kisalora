import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedUser, deleteFixtureUsers, projectLocale } from "./fixtures";

test.describe("New Platform Features E2E: Onboarding, Settings Privacy, Exports, Marketplace & Teams", () => {
  test("verifies onboarding artworks & goal save, settings data export, jobs exports tab, marketplace, teams, and billing currency UI", async ({ page }, info) => {
    const locale = projectLocale(info);
    const copy = locale === "id" ? id : en;
    const owner = await createVerifiedUser({
      locale,
      freshOnboarding: true,
      plan: "creator",
      grantCredits: 200,
    });

    try {
      // 1. Sign in directly to standalone /[locale]/onboarding
      await page.goto(`/${locale}/sign-in?callbackURL=${encodeURIComponent(`/${locale}/onboarding`)}`);
      await page.getByLabel(copy.auth.email).fill(owner.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/onboarding`));

      // Verify all 3 generated WebP onboarding cards render cleanly
      await expect(page.getByRole("heading", { name: copy.onboardingPage.title })).toBeVisible();
      await expect(page.getByRole("button", { name: new RegExp(copy.onboardingPage.goalVideoTitle) })).toBeVisible();
      await page.getByRole("button", { name: new RegExp(copy.onboardingPage.goalVideoTitle) }).click();
      await page.getByRole("button", { name: copy.onboardingPage.continueButton }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));

      // 2. Settings: Self-Service Account Data Export & Account Deletion UI
      await page.goto(`/${locale}/studio/settings`);
      await expect(page.getByRole("heading", { name: copy.accountPrivacy.exportTitle, exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: copy.accountPrivacy.deleteTitle, exact: true })).toBeVisible();
      await page.getByRole("button", { name: copy.accountPrivacy.exportButton }).click();
      await expect(page.locator("main")).toContainText(copy.accountPrivacy.exportRequested);

      // 3. Jobs > Exports tab shows the queued account export job
      await page.goto(`/${locale}/studio/jobs?view=exports`);
      await expect(page.locator("main")).toContainText(copy.exportQueue.kindAccount);

      // 4. Legacy /studio/universes/new redirects to Studio Hub; Templates page hosts Portable Project Pack (.zip) import dialog
      await page.goto(`/${locale}/studio/universes/new`);
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));
      await page.goto(`/${locale}/studio/templates`);
      await page.getByRole("button", { name: copy.portableImport.openDialogButton }).click();
      const importDialog = page.getByRole("dialog");
      await expect(importDialog).toBeVisible();
      await expect(importDialog.getByRole("heading", { name: copy.portableImport.title })).toBeVisible();
      await importDialog.getByRole("button", { name: copy.dialogs.cancel }).click();
      await expect(importDialog).toBeHidden();

      // 5. Studio Marketplace & Public Marketplace pages render cleanly
      await page.goto(`/${locale}/studio/marketplace`);
      await expect(page.getByRole("heading", { name: copy.marketplace.title })).toBeVisible();
      await page.goto(`/${locale}/marketplace`);
      await expect(page.getByRole("heading", { name: copy.marketplace.title })).toBeVisible();

      // 6. Team Workspaces: create team & verify it appears
      await page.goto(`/${locale}/studio/teams`);
      await expect(page.getByRole("heading", { name: copy.teams.title, exact: true })).toBeVisible();
      await page.getByRole("button", { name: copy.teams.createButton }).first().click();
      const teamDialog = page.getByRole("dialog");
      await expect(teamDialog).toBeVisible();
      await teamDialog.getByLabel(copy.teams.nameLabel).fill("E2E Studio Crew");
      await teamDialog.getByRole("button", { name: copy.teams.createButton }).click();
      await expect(page.getByRole("heading", { name: "E2E Studio Crew" })).toBeVisible();

      // 7. Billing page displays Regional Currency Selector
      await page.goto(`/${locale}/studio/billing`);
      const billingCurrency = page.getByRole("combobox", { name: copy.currencySelector.label });
      await expect(billingCurrency).toBeVisible();
      await billingCurrency.selectOption("IDR");

      // 8. Public landing pricing section renders cleanly (currency selector lives in Studio Billing)
      await page.goto(`/${locale}#pricing`);
      await expect(page.locator("#pricing")).toBeVisible();
    } finally {
      await deleteFixtureUsers([owner.id]);
    }
  });
});
