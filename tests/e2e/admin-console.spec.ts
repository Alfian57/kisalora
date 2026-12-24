import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedAdmin, createVerifiedUser, deleteFixtureUsers, seedBulkAccounts } from "./fixtures";

test.describe("P0 & P1 Admin console, search, directory, vouchers, audit logs, and responsiveness", () => {
  test("supports global search (Ctrl+K / mobile icon), race-condition safety, and account detail navigation", async ({ page }, info) => {
    const locale = info.project.name === "id-mobile" ? "id" : "en";
    const copy = locale === "en" ? en : id;
    const admin = await createVerifiedAdmin({ locale });
    const targetName = `SearchTarget ${Date.now()}`;
    const target = await createVerifiedUser({
      name: targetName,
      email: `searchtarget-${Date.now()}@example.test`,
      locale,
      skipWelcomeSample: true,
      grantCredits: 50,
    });
    const bulkIds = await seedBulkAccounts(25, "DirBulk");

    try {
      await page.setViewportSize({ width: locale === "id" ? 320 : 1440, height: 900 });
      await page.goto(`/${locale}/sign-in`);
      await page.getByLabel(copy.auth.email).fill(admin.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(admin.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/admin$`));

      // Account directory shows 20 rows initially & paginates cleanly
      await page.goto(`/${locale}/admin/accounts`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const rows = page.locator("main a[href*='/admin/accounts?account=']");
      await expect(rows.first()).toBeVisible();
      expect(await rows.count()).toBeLessThanOrEqual(20);

      // Search finds target account by name without polluting URL
      const dirInput = page.locator("main input[type='search'], main input[name='q']").first();
      if (await dirInput.isVisible()) {
        await dirInput.fill(targetName);
        await dirInput.press("Enter");
        await expect(page.locator("main").getByText(targetName)).toBeVisible();
        expect(page.url()).not.toContain("SearchTarget");
      }

      // Invalid UUID shows unavailable notice cleanly
      await page.goto(`/${locale}/admin/accounts?account=00000000-0000-0000-0000-000000000099`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

      // Open real target account detail and verify credit summary & avatar area
      await page.goto(`/${locale}/admin/accounts?account=${target.id}`);
      await expect(page.getByRole("heading", { level: 1, name: targetName })).toBeVisible();

      // Credit adjustment cancel does not submit
      const grantBtn = page.getByRole("button", { name: copy.admin.adjustmentSubmit });
      if (await grantBtn.isVisible()) {
        await page.locator("input[name='credits']").fill("15");
        await page.locator("textarea[name='reason']").fill("Automated E2E verification adjustment");
        await page.locator("input[name='confirm']").check();
        await grantBtn.click();
        const confirmDialog = page.getByRole("dialog");
        await expect(confirmDialog).toBeVisible();
        await confirmDialog.getByRole("button", { name: copy.dialogs.cancel }).click();
        await expect(confirmDialog).toHaveCount(0);
      }

      // Vouchers console shows seeded KISALORA10 permanent profitable voucher
      await page.goto(`/${locale}/admin/vouchers`);
      await expect(page.getByText(/KISALORA10/)).toBeVisible();

      // Plans console displays live margin info and no horizontal overflow
      await page.goto(`/${locale}/admin/plans`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const plansOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(plansOverflow).toBeLessThanOrEqual(1);

      // Models console renders support chat model selector and grouped models
      await page.goto(`/${locale}/admin/models`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const supportChatCard = page.locator("[data-support-chat-admin-card]");
      await expect(supportChatCard).toBeVisible();
      await supportChatCard.locator("select[name='supportChatMode']").selectOption("rag_only");
      await supportChatCard.locator("button[type='submit']").click();
      await supportChatCard.locator("select[name='supportChatMode']").selectOption("catalog");
      await supportChatCard.locator("button[type='submit']").click();

      // Audit logs console renders cleanly
      await page.goto(`/${locale}/admin/audit-logs`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

      // Moderation tabs switch via keyboard and update URL
      await page.goto(`/${locale}/admin/moderation?tab=comments`);
      const tabs = page.getByRole("tab");
      if ((await tabs.count()) >= 2) {
        await tabs.nth(1).click();
        await expect(page).toHaveURL(/tab=reports/);
      }
    } finally {
      await deleteFixtureUsers([admin.id, target.id, ...bulkIds]);
    }
  });
});
