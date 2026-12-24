import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedAdmin, createVerifiedUser, deleteFixtureUsers } from "./fixtures";

const ADMIN_SECTIONS = [
  "accounts",
  "plans",
  "templates",
  "models",
  "vouchers",
  "billing-reviews",
  "moderation",
  "audit-logs",
];

test.describe("P0 Admin authorization, all sections, and mustChangePassword enforcement", () => {
  test("verifies admin, regular user, and guest access across overview and all 8 subpages", async ({ page }, info) => {
    const locale = info.project.name === "id-mobile" ? "id" : "en";
    const copy = locale === "en" ? en : id;
    const admin = await createVerifiedAdmin({ locale });
    const regular = await createVerifiedUser({ locale, skipWelcomeSample: true });

    try {
      // Guest redirected to sign-in & APIs 401
      await page.goto(`/${locale}/admin`);
      await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
      expect((await page.request.get("/api/v1/admin/overview")).status()).toBe(401);

      // Regular user redirected to studio & APIs 403
      await page.goto(`/${locale}/sign-in`);
      await page.getByLabel(copy.auth.email).fill(regular.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(regular.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio`));
      await page.goto(`/${locale}/admin/accounts`);
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio`));
      expect((await page.request.get("/api/v1/admin/overview")).status()).toBe(403);

      // Admin sees overview + all 8 subpages with exactly 1 active nav link
      await page.context().clearCookies();
      await page.goto(`/${locale}/sign-in`);
      await page.getByLabel(copy.auth.email).fill(admin.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(admin.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/admin$`));

      for (const section of ADMIN_SECTIONS) {
        await page.goto(`/${locale}/admin/${section}`);
        await expect(page).toHaveURL(new RegExp(`/${locale}/admin/${section}$`));
        if (info.project.name === "en-desktop") {
          await expect(page.locator("aside nav a[aria-current='page']:visible")).toHaveCount(1);
        } else {
          await expect(page.locator(`nav a[aria-current='page'][href='/${locale}/admin/${section}']`).first()).toBeAttached();
        }
      }

      // Admin visiting Studio routes redirects to Admin & Studio API returns 403
      await page.goto(`/${locale}/studio/jobs`);
      await expect(page).toHaveURL(new RegExp(`/${locale}/admin$`));
      await page.goto(`/${locale}/studio/portfolio`);
      await expect(page).toHaveURL(new RegExp(`/${locale}/admin$`));
      expect((await page.request.get("/api/v1/universes")).status()).toBe(403);
      expect((await page.request.get("/api/v1/admin/overview")).status()).toBe(200);
      // Support chatbot launcher must NOT render on Admin
      await expect(page.locator("[data-support-chat-launcher]")).toHaveCount(0);
    } finally {
      await deleteFixtureUsers([admin.id, regular.id]);
    }
  });

  test("locks restricted admin with mustChangePassword and leaks zero private data", async ({ page }, info) => {
    const locale = info.project.name === "id-mobile" ? "id" : "en";
    const copy = locale === "en" ? en : id;
    const admin = await createVerifiedAdmin({ locale, mustChangePassword: true });

    try {
      await page.goto(`/${locale}/sign-in`);
      await page.getByLabel(copy.auth.email).fill(admin.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(admin.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/admin$`));

      const dialog = page.getByRole("dialog", { name: copy.passwordChange.title });
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeVisible();

      const res = await page.request.get("/api/v1/admin/overview");
      expect(res.status()).toBe(403);
      expect(await res.json()).toMatchObject({ error: { code: "PASSWORD_CHANGE_REQUIRED" } });
    } finally {
      await deleteFixtureUsers([admin.id]);
    }
  });
});
