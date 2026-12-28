import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedAdmin, createVerifiedUser, deleteFixtureUsers, projectLocale, seedBulkAccounts } from "./fixtures";

test.describe("P0 & P1 Admin console, search, directory, vouchers, audit logs, and responsiveness", () => {
  test("supports global search, directory pagination, vouchers, audit logs, and supportChatMode persistence", async ({ page }, info) => {
    const locale = projectLocale(info);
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
    let originalMode = "catalog";

    try {
      await page.goto(`/${locale}/sign-in`);
      await page.getByLabel(copy.auth.email).fill(admin.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(admin.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/admin$`));

      await page.goto(`/${locale}/admin/accounts`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const rows = page.locator("main a[href*='/admin/accounts?account=']");
      await expect(rows.first()).toBeVisible();
      expect(await rows.count()).toBeLessThanOrEqual(20);

      const dirInput = page.locator("main input[type='search'], main input[name='q']").first();
      await expect(dirInput).toBeVisible();
      await dirInput.fill(targetName);
      await dirInput.press("Enter");
      await expect(page.locator("main").getByText(targetName)).toBeVisible();
      expect(page.url()).not.toContain("SearchTarget");

      await page.goto(`/${locale}/admin/accounts?account=00000000-0000-0000-0000-000000000099`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

      await page.goto(`/${locale}/admin/accounts?account=${target.id}`);
      await expect(page.getByRole("heading", { level: 1, name: targetName })).toBeVisible();

      const grantBtn = page.getByRole("button", { name: copy.admin.adjustmentSubmit });
      await expect(grantBtn).toBeVisible();
      await page.locator("input[name='credits']").fill("15");
      await page.locator("textarea[name='reason']").fill("Automated E2E verification adjustment");
      await page.locator("input[name='confirm']").check();
      await grantBtn.click();
      const confirmDialog = page.getByRole("dialog");
      await expect(confirmDialog).toBeVisible();
      await confirmDialog.getByRole("button", { name: copy.dialogs.cancel }).click();
      await expect(confirmDialog).toHaveCount(0);

      await page.goto(`/${locale}/admin/vouchers`);
      await expect(page.getByText(/KISALORA10/)).toBeVisible();

      await page.goto(`/${locale}/admin/plans`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const plansOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(plansOverflow).toBeLessThanOrEqual(1);

      await page.goto(`/${locale}/admin/models`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const supportChatCard = page.locator("[data-support-chat-admin-card]");
      await expect(supportChatCard).toBeVisible();
      const modeSelect = supportChatCard.locator("select[name='supportChatMode']");
      originalMode = await modeSelect.inputValue();
      const nextMode = originalMode === "rag_only" ? "catalog" : "rag_only";
      await modeSelect.selectOption(nextMode);
      const [patchRes] = await Promise.all([
        page.waitForResponse((res) => res.url().includes("/api/v1/admin/support-chat") && res.request().method() === "PATCH"),
        supportChatCard.locator("button[type='submit']").click(),
      ]);
      expect(patchRes.status()).toBe(200);
      await expect(modeSelect).toHaveValue(nextMode);

      await page.goto(`/${locale}/admin/audit-logs`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

      // Multi-provider AI Providers console + legacy /admin/elevenlabs-keys redirect + step-up re-auth
      await page.goto(`/${locale}/admin/elevenlabs-keys`);
      await expect(page).toHaveURL(new RegExp(`/${locale}/admin/ai-providers$`));
      await expect(page.getByRole("tab", { name: /ElevenLabs Creator/i })).toBeVisible();
      await expect(page.getByRole("tab", { name: /Google Vertex AI/i })).toBeVisible();
      await expect(page.getByRole("tab", { name: /Alibaba Cloud Model Studio/i })).toBeVisible();

      await page.getByRole("tab", { name: /Google Vertex AI/i }).click();
      await expect(page.getByText(/GCP Project ID/i)).toBeVisible();

      await page.getByRole("tab", { name: /Alibaba Cloud Model Studio/i }).click();
      await page.getByRole("button", { name: locale === "id" ? /Buka Akses Sensitif/i : /Unlock Sensitive Controls/i }).click();
      const reauthDialog = page.getByRole("dialog");
      await expect(reauthDialog).toBeVisible();
      await reauthDialog.locator("input[name='adminReauthPassword']").fill(admin.password);
      const [reauthRes] = await Promise.all([
        page.waitForResponse((res) => res.url().includes("/api/v1/admin/reauth") && res.request().method() === "POST"),
        reauthDialog.locator("button[type='submit']").click(),
      ]);
      expect(reauthRes.status()).toBe(200);
      await expect(reauthDialog).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: locale === "id" ? /Sesi Sensitif Terbuka/i : /Sensitive Controls Unlocked/i }),
      ).toBeVisible();

      await page.goto(`/${locale}/admin/moderation?tab=comments`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    } finally {
      // Restore supportChatMode directly in PostgreSQL so mid-test UI failures cannot pollute subsequent tests
      const { eq, sql } = await import("drizzle-orm");
      const { openTestDb } = await import("./fixtures");
      const { appSettings } = await import("@/db/schema");
      const { SUPPORT_CHAT_SETTING_KEY } = await import("@/modules/support/settings-contract");
      const { db, pool } = openTestDb();
      const restoredMode = originalMode === "rag_only" ? "rag_only" : "catalog";
      try {
        await db
          .update(appSettings)
          .set({ value: sql`jsonb_set(${appSettings.value}, '{mode}', to_jsonb(${restoredMode}::text), true)` })
          .where(eq(appSettings.key, SUPPORT_CHAT_SETTING_KEY));
      } finally {
        await pool.end();
      }
      await deleteFixtureUsers([admin.id, target.id, ...bulkIds]);
    }
  });
});
