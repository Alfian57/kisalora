import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, test } from "@playwright/test";
import { user } from "@/db/schema";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { deleteFixtureUsers, openTestDb, projectLocale } from "./fixtures";
import { verificationCode } from "./mailpit";

test("resumes email verification after login and returns to the intended page", async ({ page }, info) => {
  const locale = projectLocale(info);
  const { auth: copy } = locale === "id" ? id : en;
  const email = "verification-" + randomUUID() + "@example.test";
  const password = "test-" + randomUUID();
  const where = "/" + locale + "/studio/universes/new";
  const app = new URL(info.project.use.baseURL ?? "http://127.0.0.1:3107");
  try {
    await page.goto("/" + locale + "/sign-up");
    await page.getByLabel(copy.name).fill("Verification creator");
    await page.getByLabel(copy.email).fill(email);
    await page.getByLabel(copy.password).and(page.locator("input")).fill(password);
    await page.getByRole("button", { name: copy.pages["sign-up"].submit }).click();

    await expect(page).toHaveURL("/" + locale + "/verify-email");
    await expect(page.locator("input[name=email]:visible")).toHaveCount(0);
    await expect.poll(() => verificationCode(email), { timeout: 15_000, intervals: [200, 500, 1_000] }).toMatch(/^\d{6}$/);
    const code = await verificationCode(email);

    await page.goto(where);
    await expect(page).toHaveURL("/" + locale + "/sign-in");
    await page.goto("/" + locale + "/sign-in?callbackURL=" + encodeURIComponent(where));
    await page.getByLabel(copy.email).fill(email);
    await page.getByLabel(copy.password).and(page.locator("input")).fill(password + "-wrong");
    await page.getByRole("button", { name: copy.pages["sign-in"].submit }).click();
    await expect(page.getByText(copy.invalidSignIn)).toBeVisible();

    await page.getByLabel(copy.password).and(page.locator("input")).fill(password);
    await page.getByRole("button", { name: copy.pages["sign-in"].submit }).click();
    await expect(page).toHaveURL("/" + locale + "/verify-email");
    await page.reload();
    await expect(page.getByLabel(copy.verification.label)).toBeVisible();
    await expect(page.getByRole("button", { name: /resend in|kirim ulang dalam/i })).toBeDisabled();

    const verificationPath = "/api/v1/auth/email-verification/";
    const headers = { origin: app.origin };
    const tooEarly = await page.request.post(verificationPath + "resend", { headers, data: {} });
    expect(tooEarly.status()).toBe(429);
    expect(Number(tooEarly.headers()["retry-after"])).toBeGreaterThan(0);

    await page.getByLabel(copy.verification.label).fill(code === "000000" ? "000001" : "000000");
    await page.getByRole("button", { name: copy.verification.submit }).click();
    await expect(page.getByRole("alert").filter({ hasText: copy.verification.invalid })).toBeVisible();
    await page.getByLabel(copy.verification.label).fill(code);
    await page.getByRole("button", { name: copy.verification.submit }).click();
    await expect(page).toHaveURL(where);

    const replay = await page.request.post(verificationPath + "verify", { headers, data: { otp: code } });
    expect(replay.status()).toBe(401);
  } finally {
    const { db, pool } = openTestDb();
    try {
      const [created] = await db.select({ id: user.id }).from(user).where(eq(user.email, email)).limit(1);
      if (created) await deleteFixtureUsers([created.id]);
    } finally {
      await pool.end();
    }
  }
});
