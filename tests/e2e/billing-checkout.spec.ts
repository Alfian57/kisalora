import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedUser, deleteFixtureUsers, projectLocale } from "./fixtures";

test.describe("T-11: Billing mock checkout UI, voucher preview, and subscription renewal/cancel", () => {
  test("completes mock subscription checkout with voucher preview and confirms cancellation UI", async ({ page }, info) => {
    const locale = projectLocale(info);
    const copy = locale === "id" ? id : en;
    const owner = await createVerifiedUser({ locale, skipWelcomeSample: true, grantCredits: 30 });

    try {
      await page.goto(`/${locale}/sign-in?callbackURL=${encodeURIComponent(`/${locale}/studio/billing?plan=starter`)}`);
      await page.getByLabel(copy.auth.email).fill(owner.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio/billing\\?plan=starter`));

      // B-31d: Starter card is highlighted via data-selected="true"
      const starterCard = page.locator("article[data-selected='true']").first();
      await expect(starterCard).toBeVisible();

      // Preview voucher KISALORA10 on the selected Starter card
      const voucherInput = starterCard.locator("input[type='text'], input[name*='voucher' i]").first();
      await expect(voucherInput).toBeVisible();
      await voucherInput.fill("KISALORA10");
      const applyBtn = starterCard.getByRole("button", { name: /^(apply|pakai|gunakan|terapkan)$/i }).first();
      await applyBtn.click();
      await expect(starterCard).toContainText(/KISALORA10|discount|diskon|save|hemat|\$8\.10/i);

      // Start mock checkout and confirm
      await starterCard.getByRole("button", { name: copy.billing.startCheckout }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio/billing/checkout/`));
      await page.getByRole("button", { name: copy.billing.pay }).click();
      await expect(page.locator("main")).toContainText(copy.billing.status.PAID);

      // Return to billing -> plan upgraded and cancel button visible
      await page.goto(`/${locale}/studio/billing`);
      await expect(page.getByRole("button", { name: copy.billing.cancelSubscription })).toBeVisible();
      await page.getByRole("button", { name: copy.billing.cancelSubscription }).click();
      const confirmDialog = page.getByRole("dialog");
      await expect(confirmDialog).toBeVisible();
      await confirmDialog.getByRole("button", { name: copy.billing.cancelSubscription }).click();
      await expect(page.locator("main")).toContainText(copy.billing.cancelsAtEnd);
    } finally {
      await deleteFixtureUsers([owner.id]);
    }
  });
});
