import { expect, test, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { appSettings } from "@/db/schema";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedAdmin, createVerifiedUser, deleteFixtureUsers, openTestDb, projectLocale } from "./fixtures";

async function signIn(page: Page, locale: string, copy: typeof en, email: string, password: string) {
  await page.goto(`/${locale}/sign-in`);
  await page.getByLabel(copy.auth.email).fill(email);
  await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(password);
  await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
}

test("admin bans a user, reviews their appeal, and changes the disposable email policy", async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  const locale = projectLocale(info);
  const copy = locale === "id" ? id : en;
  const moderation = copy.admin.accountModeration;
  const banCopy = copy.auth.accountBan;
  const admin = await createVerifiedAdmin({ locale });
  const creator = await createVerifiedUser({ locale, name: `Moderation ${Date.now()}`, skipWelcomeSample: true });
  const creatorContext = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: page.viewportSize() ?? undefined });
  const creatorPage = await creatorContext.newPage();
  const settingsKey = "account.registration_policy";
  const { db, pool } = openTestDb();
  const [originalSetting] = await db.select().from(appSettings).where(eq(appSettings.key, settingsKey));
  try {
    await signIn(creatorPage, locale, copy, creator.email, creator.password);
    await expect(creatorPage).toHaveURL(new RegExp(`/${locale}/studio`), { timeout: 90_000 });
    await signIn(page, locale, copy, admin.email, admin.password);
    await expect(page).toHaveURL(new RegExp(`/${locale}/admin$`), { timeout: 90_000 });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.goto(`/${locale}/admin/accounts`);
    await expect(page.getByRole("table")).toBeVisible();
    await expect(page.getByRole("columnheader", { name: moderation.status })).toBeVisible();
    const search = page.getByRole("searchbox");
    await search.fill(creator.name);
    await search.press("Enter");
    const row = page.getByRole("row").filter({ hasText: creator.email });
    await expect(row).toBeVisible();
    expect(page.url()).not.toContain(encodeURIComponent(creator.name));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

    await row.getByRole("button", { name: moderation.manage.replace("{name}", creator.name) }).click();
    await page.getByRole("button", { name: moderation.ban, exact: true }).click();
    const banDialog = page.getByRole("dialog", { name: moderation.ban, exact: true });
    await banDialog.getByLabel(moderation.reason).fill("Account abuse was reported for review");
    await banDialog.getByRole("button", { name: moderation.confirmBan }).click();
    const reauth = page.getByRole("dialog", { name: locale === "id" ? "Konfirmasi Kata Sandi Admin" : "Confirm Admin Password" });
    await expect(reauth).toBeVisible();
    await reauth.locator("input[name='adminReauthPassword']").fill(admin.password);
    await reauth.getByRole("button", { name: locale === "id" ? "Buka Akses Sensitif" : "Unlock Sensitive Controls" }).click();
    await expect(banDialog).toHaveCount(0);
    await expect(row.getByText(moderation.banned, { exact: true })).toBeVisible();
    await page.getByLabel(moderation.status).selectOption("banned");
    await expect(row).toBeVisible();

    await creatorPage.goto(`/${locale}/studio`);
    await expect(creatorPage).toHaveURL(new RegExp(`/${locale}/account-banned$`));
    await expect(creatorPage.getByRole("heading", { name: banCopy.title })).toBeVisible();
    await creatorPage.getByLabel(banCopy.message).fill("Please review my account, I believe this restriction was incorrect.");
    await creatorPage.getByRole("button", { name: banCopy.submit }).click();
    await expect(creatorPage.getByText(banCopy.pending)).toBeVisible();

    await page.getByRole("link", { name: moderation.appeals, exact: true }).click();
    const appealRow = page.getByRole("row").filter({ hasText: creator.email });
    await appealRow.getByRole("button", { name: moderation.review }).click();
    const appealDialog = page.getByRole("dialog", { name: moderation.review });
    await appealDialog.getByLabel(moderation.decisionNote).fill("Appeal reviewed and approved by the admin.");
    await appealDialog.getByRole("button", { name: moderation.approve }).click();
    await expect(appealDialog).toHaveCount(0);
    await expect(appealRow.getByText(moderation.accepted, { exact: true })).toBeVisible();
    await creatorPage.getByRole("button", { name: banCopy.check }).click();
    await expect(creatorPage.getByRole("heading", { name: banCopy.restoredTitle })).toBeVisible();
    await expect(creatorPage.getByText(banCopy.accepted)).toBeVisible();
    await creatorPage.getByRole("button", { name: banCopy.continue }).click();
    await expect(creatorPage).toHaveURL(new RegExp(`/${locale}/studio`));

    await page.getByRole("link", { name: moderation.registrationTab, exact: true }).click();
    const toggle = page.getByRole("switch", { name: moderation.blockDisposable });
    const initialEnabled = await toggle.isChecked();
    await toggle.click();
    await page.getByRole("button", { name: moderation.save }).click();
    await expect(page.getByRole("status").filter({ hasText: moderation.saved })).toBeVisible();
    await page.reload();
    if (initialEnabled) await expect(toggle).not.toBeChecked();
    else await expect(toggle).toBeChecked();
  } finally {
    await creatorContext.close();
    if (originalSetting) await db.insert(appSettings).values(originalSetting).onConflictDoUpdate({ target: appSettings.key, set: originalSetting });
    else await db.delete(appSettings).where(eq(appSettings.key, settingsKey));
    await pool.end();
    await deleteFixtureUsers([creator.id, admin.id]);
  }
});
