import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedUser, deleteFixtureUsers, projectLocale } from "./fixtures";

test.describe("P1 Studio workflows, tours, English project creation, MCP, chatbot, and character refs", () => {
  test("launches guided tour with Next/Back/Skip/Replay, opens English project creation, MCP revoke, chatbot, and character refs", async ({ page }, info) => {
    const locale = projectLocale(info);
    const copy = locale === "en" ? en : id;
    const account = await createVerifiedUser({
      locale,
      tourState: {},
    });

    try {
      await page.goto(`/${locale}/sign-in`);
      await page.getByLabel(copy.auth.email).fill(account.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(account.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));

      const tourDialog = page.locator("[role='dialog'][aria-modal='true']").first();
      await expect(tourDialog).toBeVisible({ timeout: 30_000 });
      await tourDialog.getByRole("button", { name: /Next|Lanjut/i }).click();
      await tourDialog.getByRole("button", { name: /Back|Kembali/i }).click();
      await tourDialog.getByRole("button", { name: /Skip|Lewati/i }).click();
      await expect(tourDialog).toHaveCount(0);

      const replayBtn = page.locator("[data-tour-replay='studio']");
      await expect(replayBtn).toBeVisible();
      await replayBtn.click();
      await expect(tourDialog).toBeVisible();
      await tourDialog.getByRole("button", { name: /Skip|Lewati/i }).click();

      await page.locator("[data-tour='studio-create-project']").click();
      const createDialog = page.getByRole("dialog");
      await expect(createDialog).toBeVisible();
      const langSelect = createDialog.locator("select[name='language']");
      await expect(langSelect).toBeVisible();
      await langSelect.selectOption("en");
      await expect(langSelect).toHaveValue("en");
      await page.keyboard.press("Escape");

      await page.goto(`/${locale}`);
      const chatLauncher = page.locator("[data-support-chat-launcher]");
      await expect(chatLauncher).toBeVisible();
      await expect(chatLauncher).toHaveText("");
      await expect(chatLauncher.locator("svg")).toBeVisible();
      await expect(async () => {
        await page.mouse.move(0, 0);
        await chatLauncher.hover();
        await expect(page.locator("[data-support-chat-tooltip]")).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 20_000 });
      await chatLauncher.click();
      const chatPanel = page.locator("#kisalora-support-chat");
      await expect(chatPanel).toBeVisible();
      await chatPanel.locator("input[type='text']").fill(
        locale === "id" ? "Apa voucher diskon yang aktif?" : "What discount voucher is active?",
      );
      await chatPanel.locator("button[type='submit']").click();
      await expect(chatPanel).toContainText("KISALORA10");

      await chatPanel.locator("input[type='text']").fill(
        locale === "id" ? "Buatkan script Python untuk scraping web" : "Write a Python script for web scraping",
      );
      await chatPanel.locator("button[type='submit']").click();
      await expect(chatPanel).toContainText(/coding/i);
      await page.keyboard.press("Escape");

      // MCP Setup page: create & revoke personal token (B-26: revoked token hides revoke button)
      await page.goto(`/${locale}/studio/mcp`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.getByRole("button", { name: /Create token|Buat token/i }).first().click();
      const tokenDialog = page.getByRole("dialog");
      await expect(tokenDialog).toBeVisible();
      await tokenDialog.getByPlaceholder(/Claude Code/i).fill("E2E Test Agent");
      await tokenDialog.getByRole("button", { name: /Create token|Buat token/i }).click();
      await expect(page.locator("code").filter({ hasText: /^ksl_/ }).first()).toBeVisible();
      await page.getByRole("button", { name: /Revoke token E2E Test Agent|Cabut token E2E Test Agent|Delete token E2E Test Agent|Hapus token E2E Test Agent/i }).click();
      await page.getByRole("dialog").getByRole("button", { name: /^Revoke$|^Cabut$|^Delete$|^Hapus$/i }).click();
      await expect(page.getByRole("button", { name: /Revoke token E2E Test Agent|Cabut token E2E Test Agent|Delete token E2E Test Agent|Hapus token E2E Test Agent/i })).toHaveCount(0);

      await page.goto(`/${locale}/studio/billing`);
      await expect(page.locator("main")).toBeVisible();

      await page.goto(`/${locale}/studio`);
      const projectLink = page.locator("main a[href*='/studio/universes/']").first();
      await projectLink.click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio/universes/[a-f0-9-]{36}$`));
      const projectUrl = new URL(page.url()).pathname;

      await page.goto(`${projectUrl}/characters`);
      await expect(page.getByRole("main")).toContainText(/Elara|Bram|Kaelen/);
    } finally {
      await deleteFixtureUsers([account.id]);
    }
  });
});
