import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedAdmin, createVerifiedUser, deleteFixtureUsers } from "./fixtures";

const SERIOUS_IMPACTS = new Set(["serious", "critical"]);

async function assertNoSeriousA11yViolations(page: Page, routeLabel: string) {
  await page.evaluate(async () => {
    const running = document.getAnimations().filter((a) => {
      const timing = a.effect?.getComputedTiming();
      return timing?.iterations !== Infinity;
    });
    await Promise.race([
      Promise.allSettled(running.map((a) => a.finished)),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
  });
  const results = await new AxeBuilder({ page }).analyze();
  const severe = results.violations.filter((v) => v.impact && SERIOUS_IMPACTS.has(v.impact));
  if (severe.length > 0) {
    const summary = severe
      .map((v) => {
        const targets = v.nodes
          .slice(0, 5)
          .map((n) => `  - ${n.target.join(" ")} :: ${n.html.slice(0, 180)}`)
          .join("\n");
        return `[${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} nodes)\n${targets}`;
      })
      .join("\n");
    console.error(`Serious/critical accessibility violations on ${routeLabel}:\n${summary}`);
    throw new Error(`Serious/critical accessibility violations on ${routeLabel}:\n${summary}`);
  }
}

async function signIn(page: Page, locale: "en" | "id", email: string, password: string) {
  const copy = locale === "id" ? id : en;
  await page.goto(`/${locale}/sign-in`);
  await page.getByLabel(copy.auth.email).fill(email);
  await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(password);
  await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
}

test.describe("accessibility checks on main routes (serious/critical gate)", () => {
  test("audits public, studio, billing, and admin pages for both locales", async ({ page }, info) => {
    test.skip(!["en-desktop", "id-desktop"].includes(info.project.name), "Run axe desktop audit once per locale");
    const locale = info.project.name.startsWith("id") ? "id" : "en";
    const owner = await createVerifiedUser({ locale });
    const admin = await createVerifiedAdmin({ locale });
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    try {
      await page.goto(`/${locale}`);
      await assertNoSeriousA11yViolations(page, `/${locale}`);

      await page.goto(`/${locale}/sign-in`);
      await assertNoSeriousA11yViolations(page, `/${locale}/sign-in`);

      await signIn(page, locale, owner.email, owner.password);
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));
      await assertNoSeriousA11yViolations(page, `/${locale}/studio`);

      const projectLink = page.locator("main a[href*='/studio/universes/']").first();
      await expect(projectLink).toBeVisible();
      const projectPath = new URL((await projectLink.getAttribute("href")) ?? "", page.url()).pathname;
      await page.goto(projectPath);
      await assertNoSeriousA11yViolations(page, projectPath);

      await page.goto(`/${locale}/studio/billing`);
      await assertNoSeriousA11yViolations(page, `/${locale}/studio/billing`);

      // Switch to admin session and audit admin console
      await page.context().clearCookies();
      await signIn(page, locale, admin.email, admin.password);
      await expect(page).toHaveURL(new RegExp(`/${locale}/admin$`));
      await assertNoSeriousA11yViolations(page, `/${locale}/admin`);

      expect(consoleErrors, consoleErrors.join("\n")).toEqual([]);
    } finally {
      await deleteFixtureUsers([owner.id, admin.id]);
    }
  });
});
