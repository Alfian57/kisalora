import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import hubEn from "@/messages/hub-en.json";
import hubId from "@/messages/hub-id.json";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedUser, deleteFixtureUsers } from "./fixtures";

test("Project Hub categories keep their route and browse state", async ({ page }, info) => {
  page.setDefaultTimeout(10_000);
  page.setDefaultNavigationTimeout(30_000);
  const locale = info.project.name.startsWith("id") ? "id" : "en";
  const copy = locale === "en" ? en : id;
  const hub = locale === "en" ? hubEn : hubId;
  const owner = await createVerifiedUser({ locale, skipWelcomeSample: true });

  try {
    await page.goto(`/${locale}/sign-in`);
    await page.getByLabel(copy.auth.email).fill(owner.email);
    await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
    await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));

    const query = new URLSearchParams({ q: "forest", sort: "byName", layout: "list",
      cursor: randomUUID(), folder: randomUUID() });
    const origin = new URL(page.url()).origin;
    await page.goto(`/${locale}/studio?${query}`);
    const routes = { all: "", favorites: "/favorites", shared: "/shared", archived: "/archived" } as const;
    const navLink = (label: string) =>
      page.getByRole("link", { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\d+$`) });
    for (const [category, path] of Object.entries(routes)) {
      const link = navLink(hub[category as keyof typeof routes]);
      const destination = new URL((await link.getAttribute("href"))!, origin);
      expect(destination.pathname).toBe(`/${locale}/studio${path}`);
      expect(destination.searchParams.get("q")).toBe("forest");
      expect(destination.searchParams.get("sort")).toBe("byName");
      expect(destination.searchParams.get("layout")).toBe("list");
      expect(destination.searchParams.has("cursor")).toBe(false);
      expect(destination.searchParams.has("folder")).toBe(false);
    }

    for (const category of ["favorites", "shared", "archived"] as const) {
      await navLink(hub[category]).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/studio${routes[category]}\\?`));
      await expect(page.getByRole("heading", { level: 2, name: hub[category] })).toBeVisible();
      await expect(page.getByRole("searchbox", { name: hub.search })).toHaveValue("forest");
    }

    await navLink(hub.all).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio\\?`));
    await expect(page).toHaveURL(/q=forest/);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio/archived\\?`));
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio\\?`));
  } finally {
    await deleteFixtureUsers([owner.id]);
  }
});
