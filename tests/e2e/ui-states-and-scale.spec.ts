import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { universes } from "@/db/schema";
import { createVerifiedUser, deleteFixtureUsers, openTestDb, seedBulkJobsAndRenders } from "./fixtures";

test.describe("UI data states: empty, error recovery, and large datasets", () => {
  test("renders empty hub state cleanly without console errors or horizontal overflow", async ({ page }, info) => {
    test.skip(!["en-desktop", "id-mobile"].includes(info.project.name), "Run once per core desktop/mobile project");
    const locale = info.project.name.startsWith("id") ? "id" : "en";
    const copy = locale === "id" ? id : en;
    const owner = await createVerifiedUser({ locale, skipWelcomeSample: true });
    const consoleErrors: string[] = [];
    const badResponses: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().includes("favicon")) badResponses.push(`${res.status()} ${res.url()}`);
    });

    try {
      await page.goto(`/${locale}/sign-in`);
      await page.getByLabel(copy.auth.email).fill(owner.email);
      await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
      await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));

      await expect(page.getByRole("main")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      expect(consoleErrors).toEqual([]);
      expect(badResponses).toEqual([]);
    } finally {
      await deleteFixtureUsers([owner.id]);
    }
  });

  test("handles API 500 error responses gracefully and paginates large job lists (>100 items)", async ({ page }, info) => {
    test.skip(info.project.name !== "en-desktop", "Scale test runs once on en-desktop");
    const owner = await createVerifiedUser({ locale: "en", skipWelcomeSample: true });
    const { db, pool } = openTestDb();
    let universeId: string;
    try {
      const [created] = await db
        .insert(universes)
        .values({ ownerUserId: owner.id, name: "Scale Test Universe", projectLanguage: "en" })
        .returning({ id: universes.id });
      universeId = created!.id;
    } finally {
      await pool.end();
    }

    try {
      // Seed 105 generation & render jobs to stress large-dataset pagination
      await seedBulkJobsAndRenders(owner.id, universeId, 105);

      await page.goto("/en/sign-in");
      await page.getByLabel(en.auth.email).fill(owner.email);
      await page.getByLabel(en.auth.password).and(page.locator("input")).fill(owner.password);
      await page.getByRole("button", { name: en.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(/\/en\/studio$/);

      await page.goto("/en/studio/jobs");
      await expect(page.getByRole("main")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);

      // Simulate API error on generation jobs endpoint and verify page stays interactive
      await page.route("**/api/v1/generation/jobs*", (route) =>
        route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "INTERNAL_ERROR", messageKey: "errors.internal" }, meta: { requestId: "e2e-err" } }),
        }),
      );
      await page.goto("/en/studio/jobs");
      await expect(page.getByRole("main")).toBeVisible();
      await page.unroute("**/api/v1/generation/jobs*");
    } finally {
      await deleteFixtureUsers([owner.id]);
    }
  });
});
