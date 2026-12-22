import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";

test("navigate the localized landing page and open a FAQ with the keyboard", async ({ page }, info) => {
  const mobile = info.project.name === "id-mobile";
  const locale = mobile ? "id" : "en";
  const otherLocale = mobile ? "en" : "id";
  const copy = mobile ? id : en;

  await page.goto(`/${locale}`);
  await expect(page.getByRole("heading", { level: 1, name: "Kisalora" })).toBeVisible();
  const hero = page.getByRole("region", { name: "Kisalora", exact: true });
  await expect(hero.getByText(copy.hero.description)).toBeVisible();
  await expect(hero.getByRole("link")).toHaveCount(1);
  const statement = copy.landing.opening.title.replace(/<\/?em>/g, "");
  await expect(page.getByRole("heading", { level: 2, name: statement })).toBeVisible();

  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: copy.navigation.skipToContent })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();

  if (mobile) {
    const menu = page.getByText(copy.navigation.menu, { exact: true });
    await menu.focus();
    await page.keyboard.press("Enter");
  }
  const nav = page.getByRole("navigation", { name: copy.navigation.primary });
  await nav.getByRole("link", { name: copy.navigation.features }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}#features$`));
  await expect(page.locator("html")).toHaveCSS("scroll-behavior", "smooth");

  const film = page.getByRole("region", { name: copy.landing.film.title });
  await expect(film.getByRole("listitem")).toHaveCount(3);
  await expect(film.getByText("The Verdant Archive", { exact: true })).toHaveCount(0);
  await expect(film.getByRole("navigation")).toHaveCount(0);
  await page.getByRole("navigation", { name: copy.landing.film.indexLabel })
    .getByRole("link", { name: copy.landing.film.shots.s02.title }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}#film-s02$`));
  await expect(film.getByRole("listitem").nth(1)).toHaveAttribute("aria-current", "step");
  await expect(film.getByRole("heading", { name: copy.landing.film.title })).toBeInViewport();
  await expect(film.getByText(copy.landing.film.description, { exact: true })).toBeInViewport();

  const faq = copy.landing.faq.items[0];
  const question = page.getByText(faq.question, { exact: true });
  const answer = page.getByText(faq.answer, { exact: true });
  await expect(answer).toBeHidden();
  await question.focus();
  await page.keyboard.press("Enter");
  await expect(answer).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(answer).toBeHidden();

  await expect(page.getByRole("link", { name: copy.hero.start, exact: true }).first())
    .toHaveAttribute("href", `/${locale}/sign-up`);
  await page.getByRole("contentinfo").getByRole("link", { name: copy.navigation.pricing }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}#pricing$`));
  const pricing = page.getByRole("region", { name: copy.landing.plans.title });
  const plans = pricing.getByRole("article");
  await expect(plans.getByRole("heading")).toHaveText(["Explorer", "Starter", "Creator", "Studio"]);
  await expect(pricing.getByRole("link", { name: copy.pricing.openAccount }))
    .toHaveAttribute("href", `/${locale}/sign-up`);
  const starter = plans.filter({ has: page.getByRole("heading", { name: "Starter", exact: true }) });
  await expect(starter).toContainText(copy.landing.plans.recommended);
  await expect(pricing.getByText(copy.landing.plans.recommended, { exact: true })).toHaveCount(1);
  await expect(starter).toContainText("720p");
  await expect(plans.filter({ has: page.getByRole("heading", { name: "Creator", exact: true }) })).toContainText("1080p");
  await pricing.getByText(copy.publicInfo.comparison, { exact: true }).click();
  const table = pricing.getByRole("table");
  await expect(table).toBeVisible();
  await expect(table.getByRole("rowheader", { name: copy.publicInfo.features.standardVideo })).toBeVisible();
  const checks = table.getByRole("row").filter({ hasText: copy.publicInfo.features.advancedContinuity });
  await expect(checks.getByRole("cell")).toHaveText([
    copy.landing.plans.basic, copy.landing.plans.basic, copy.landing.plans.advanced, copy.landing.plans.advanced,
  ]);
  await page.goto(`/${locale}/pricing`);
  await expect(page).toHaveURL(new RegExp(`/${locale}#pricing$`));

  await page.goto(`/${locale}`);
  const languages = page.getByRole("navigation", { name: copy.navigation.language });
  await languages.getByRole("link", { name: mobile ? "English" : "Bahasa Indonesia" }).click();
  await expect(page).toHaveURL(new RegExp(`/${otherLocale}$`));
  await expect(page.locator("html")).toHaveAttribute("lang", otherLocale);
});

test("footer links open their localized information pages and policy sections", async ({ page }, info) => {
  const locale = info.project.name === "id-mobile" ? "id" : "en";
  const copy = locale === "id" ? id : en;
  const pages = copy.publicInfo.pages;
  await page.goto(`/${locale}`);
  const footer = page.getByRole("navigation", { name: copy.publicInfo.footer });

  for (const slug of ["about", "support", "privacy", "terms", "acceptable-use"] as const) {
    const { title, heading } = pages[slug];
    await footer.getByRole("link", { name: title, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/${slug}$`));
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expect(footer.getByRole("link", { name: title, exact: true })).toHaveAttribute("aria-current", "page");
    await expect.poll(
      () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      { message: `/${locale}/${slug} fits the viewport` },
    ).toBeLessThanOrEqual(0);

    if (slug === "about") {
      await expect(page.getByRole("link", { name: pages.about.start })).toHaveAttribute("href", `/${locale}/sign-up`);
    } else if (slug === "support") {
      await expect(page.getByRole("link", { name: pages.support.topics.account.action }))
        .toHaveAttribute("href", `/${locale}/forgot-password`);
      const { question, answer } = pages.support.questions[0];
      const summary = page.getByText(question, { exact: true });
      await summary.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByText(answer, { exact: true })).toBeVisible();
    } else {
      await expect(page.getByText(copy.publicInfo.draft, { exact: true })).toBeVisible();
      const [id, section] = Object.entries(pages[slug].sections)[0];
      const index = page.getByRole("navigation", { name: copy.publicInfo.onThisPage });
      await index.getByRole("link", { name: section.heading }).click();
      await expect(page).toHaveURL(new RegExp(`#${id}$`));
      await expect(page.getByRole("heading", { name: section.heading })).toBeInViewport();
    }
  }

  const otherLocale = locale === "id" ? "en" : "id";
  await page.getByRole("link", { name: otherLocale === "en" ? "English" : "Bahasa Indonesia" }).click();
  await expect(page).toHaveURL(new RegExp(`/${otherLocale}/acceptable-use$`));
  const translated = otherLocale === "id" ? id : en;
  await expect(page.getByRole("heading", { level: 1, name: translated.publicInfo.pages["acceptable-use"].heading }))
    .toBeVisible();
});

test("compare Starter preview pricing with a sourced example of separate subscriptions", async ({ page }, info) => {
  const locale = info.project.name === "id-mobile" ? "id" : "en";
  const copy = locale === "id" ? id : en;
  await page.goto(`/${locale}#subscription-comparison`);

  const comparison = page.getByRole("region", { name: copy.landing.subscriptionComparison.title });
  await expect(comparison.getByText(copy.landing.plans.previewLabel)).toBeVisible();
  if (locale === "id") {
    await expect(comparison.getByText(/^Rp\s+153\.000$/)).toBeVisible();
    await expect(comparison.getByText(/^Rp\s+527\.000$/)).toBeVisible();
    await expect(comparison.getByText(/Rp\s+374\.000/)).toBeVisible();
  } else {
    await expect(comparison.getByText(/^USD\s+9$/)).toBeVisible();
    await expect(comparison.getByText(/^USD\s+31$/)).toBeVisible();
    await expect(comparison.getByText(/USD\s+22/)).toBeVisible();
  }
  await expect(comparison.getByRole("link", { name: "Midjourney Basic" }))
    .toHaveAttribute("href", /^https:\/\/docs\.midjourney\.com\//);
  await expect(comparison.getByRole("link", { name: "Runway Standard" }))
    .toHaveAttribute("href", "https://runway.com/pricing");
  await expect(comparison.getByRole("link", { name: "ElevenLabs Starter" }))
    .toHaveAttribute("href", "https://elevenlabs.io/pricing");

  await comparison.getByRole("link", { name: copy.landing.subscriptionComparison.viewPlans }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}#pricing$`));
  await expect(page.getByRole("heading", { name: copy.landing.plans.title })).toBeInViewport();
});

test("production fills the viewport while vertical scrolling advances phases", async ({ page }, info) => {
  const mobile = info.project.name === "id-mobile";
  const copy = mobile ? id : en;
  await page.goto(`/${mobile ? "id" : "en"}#workflow`);

  const workflow = page.getByRole("region", { name: copy.landing.production.title });
  const runway = workflow.locator('[data-pinned="true"]');
  const stage = runway.locator(":scope > div");
  await expect(stage).toBeAttached();
  await expect(workflow.getByRole("group")).toHaveCount(0);
  await runway.evaluate((element) => {
    const stage = element.firstElementChild;
    if (!stage) throw new Error("Missing production stage");
    const distance = element.clientHeight - stage.clientHeight;
    window.scrollBy({ top: element.getBoundingClientRect().top + distance / 2, behavior: "instant" });
  });
  await expect(workflow.getByRole("heading", { name: copy.landing.production.steps[1].title })).toBeInViewport();
  const phases = copy.landing.production.steps;
  const phaseButton = (index: number) => workflow.getByRole("button", { name: phases[index].phase, exact: true });
  await expect(phaseButton(1)).toHaveAttribute("aria-current", "step");
  await phaseButton(2).focus();
  await page.keyboard.press("Enter");
  await expect(phaseButton(2)).toHaveAttribute("aria-current", "step");
  await expect(workflow.getByRole("heading", { name: phases[2].title })).toBeInViewport();
  await expect(workflow.getByRole("heading", { name: phases[1].title })).toHaveCount(0);
  await phaseButton(0).click();
  await expect(phaseButton(0)).toHaveAttribute("aria-current", "step");
  const height = await page.evaluate(() => window.innerHeight);
  expect((await stage.boundingBox())?.height).toBe(height);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(stage).toHaveCount(0);
  await expect(page.locator("html")).toHaveCSS("scroll-behavior", "auto");
  await expect(workflow.getByRole("listitem")).toHaveCount(3);
  await expect(phaseButton(0)).toHaveCount(0);
});

test("hero respects portrait playback and remembers a manual pause after scrolling", async ({ page }, info) => {
  const mobile = info.project.name === "id-mobile";
  const copy = mobile ? id : en;
  await page.goto(mobile ? "/id" : "/en");
  const hero = page.getByRole("region", { name: "Kisalora", exact: true });
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/brand/kisalora-favicon.ico");
  await expect(hero.locator("video")).not.toHaveAttribute("poster");
  const play = hero.getByRole("button", { name: copy.hero.playVideo });
  const pause = hero.getByRole("button", { name: copy.hero.pauseVideo });
  if (mobile) {
    await expect(play).toBeEnabled();
    await expect(hero).toBeInViewport({ ratio: 0.99 });
    await play.tap();
  }
  await expect(pause).toBeVisible();
  await page.locator("#features").scrollIntoViewIfNeeded();
  await expect(play).toBeVisible();
  await hero.scrollIntoViewIfNeeded();
  await pause.click();
  await expect(play).toBeVisible();
  await page.locator("#features").scrollIntoViewIfNeeded();
  await hero.scrollIntoViewIfNeeded();
  await expect(play).toBeVisible();
});

test("the wide hero shows the observatory while the video is unavailable", async ({ page }, info) => {
  test.skip(info.project.name === "id-mobile", "Portrait screens use a separate still.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/marketing/elara-observatory-*.mp4", (route) => route.abort());
  await page.goto("/en");

  const video = page.getByRole("region", { name: "Kisalora", exact: true }).locator("video");
  await expect(video).toHaveCSS("opacity", "0");
  await expect(video.locator("..")).toHaveCSS("background-image", /\/marketing\/elara-observatory-poster\.webp/);
});

test("each landing image and video appears in one placement", async ({ page }, info) => {
  const locale = info.project.name === "id-mobile" ? "id" : "en";
  for (const shot of ["s01", "s02", "s03"]) {
    await page.goto(`/${locale}#film-${shot}`);
    const frame = page.locator(`#film-${shot}`);
    await frame.scrollIntoViewIfNeeded();
    await expect(frame).toBeInViewport({ ratio: 0.9 });
    await expect(page.locator("#example video")).toHaveAttribute("src", `/marketing/films/${shot}.mp4`);

    const duplicates = await page.locator("main :is(img, video, source)").evaluateAll((elements) => {
      const filenames = elements.flatMap((element) =>
        ["src", "poster"].flatMap((attribute) => {
          const source = element.getAttribute(attribute);
          if (!source) return [];
          const url = new URL(source, location.origin);
          const path = url.searchParams.get("url") ?? url.pathname;
          const filename = path.slice(path.lastIndexOf("/") + 1);
          return [path.includes("/_next/static/media/") ? filename.replace(/\.[^.]+(?=\.[^.]+$)/, "") : filename];
        }),
      );
      return filenames.filter((name, index) => filenames.indexOf(name) !== index);
    });
    expect(duplicates).toEqual([]);
  }

  const copy = locale === "id" ? id : en;
  await expect(page.locator("#features video")).toHaveAttribute("src", "/marketing/landing/v01.mp4");
  await expect(page.locator("#workflow video")).toHaveAttribute("src", "/marketing/landing/v02.mp4");
  const closing = page.getByRole("region", { name: copy.landing.start.title });
  await expect(closing.locator("video")).toHaveAttribute("src", "/marketing/landing/v03.mp4");
});

test("landing content fits common viewport widths", async ({ page }, info) => {
  const locale = info.project.name === "id-mobile" ? "id" : "en";
  await page.goto(`/${locale}`);

  const hero = page.getByRole("region", { name: "Kisalora", exact: true });
  const opening = page.locator("#features");
  await expect(opening.getByRole("navigation").getByRole("link")).toHaveCount(3);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const { width, height } of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 667, height: 375 },
    { width: 768, height: 900 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize({ width, height });
    const heroBox = await hero.boundingBox();
    expect(heroBox?.height, `hero at ${width}×${height}`).toBe(height);
    expect(await hero.locator("video").boundingBox()).toEqual(heroBox);
    const openingBox = await opening.boundingBox();
    expect(openingBox?.height, `studio opening at ${width}×${height}`).toBe(height);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow, `/${locale} at ${width}px`).toBe(false);
  }
});
