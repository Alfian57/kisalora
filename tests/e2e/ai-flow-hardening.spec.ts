import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedUser, deleteFixtureUsers, projectLocale } from "./fixtures";

test("onboarding choice, durable scene generation and reviewed commit", async ({ page }, info) => {
  const locale = projectLocale(info);
  const copy = locale === "id" ? id : en;
  const owner = await createVerifiedUser({ locale, freshOnboarding: true, plan: "creator", grantCredits: 50 });
  try {
    await page.goto(`/${locale}/sign-in`);
    await page.getByLabel(copy.auth.email).fill(owner.email);
    await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
    await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/onboarding$`));
    await page.getByLabel(copy.onboardingPage.starterBlank).check();
    await page.getByPlaceholder(copy.onboardingPage.projectNamePlaceholder).fill("Flow check");
    await page.getByRole("button", { name: copy.onboardingPage.continueButton }).click();
    await expect(page).toHaveURL(/\/studio\/universes\/[a-f0-9-]{36}$/);
    const universeId = new URL(page.url()).pathname.split("/").at(-1)!;
    const headers = { Origin: new URL(page.url()).origin };
    const created = await page.request.post(`/api/v1/universes/${universeId}/stories`, {
      headers, data: { title: "A new episode", synopsis: "A traveler crosses a bridge." },
    });
    expect(created.ok()).toBeTruthy();
    const { data: story } = await created.json();
    const quoteResponse = await page.request.post(`/api/v1/stories/${story.id}/generate-scene/quote`, {
      headers, data: {
        prompt: "A traveler crosses a bridge, then enters a library", shotCount: 3, language: locale,
        includeDialogue: false, modelCode: "llm-deepseek-v3",
      },
    });
    expect(quoteResponse.ok()).toBeTruthy();
    const { data: quote } = await quoteResponse.json();
    const acceptedResponse = await page.request.post(`/api/v1/stories/${story.id}/generate-scene/preview`, {
      headers: { ...headers, "Idempotency-Key": "e2e-scene-flow" }, data: { quoteId: quote.quoteId },
    });
    expect(acceptedResponse.status()).toBe(202);
    const { data: accepted } = await acceptedResponse.json();
    const jobUrl = `/api/v1/generation/jobs/${accepted.jobId}`;
    await expect.poll(async () => {
      const response = await page.request.get(jobUrl);
      return (await response.json()).data.status;
    }, { timeout: 40000 }).toBe("COMPLETED");
    await page.goto(`/${locale}/studio/universes/${universeId}/ai?tab=scene`);
    await page.reload();
    await expect(page.getByRole("heading", { name: locale === "id" ? "Riwayat draft" : "Draft history" })).toBeVisible();
    await page.getByRole("button", { name: new RegExp(accepted.jobId.slice(0, 8)) }).click();
    const result = (await (await page.request.get(jobUrl)).json()).data.result;
    expect(result.blueprint.shots).toHaveLength(3);
    const commit = await page.request.post(`/api/v1/stories/${story.id}/generate-scene/commit`, {
      headers, data: { jobId: accepted.jobId, blueprint: result.blueprint },
    });
    expect(commit.status()).toBe(201);
    const first = (await commit.json()).data;
    const repeat = await page.request.post(`/api/v1/stories/${story.id}/generate-scene/commit`, {
      headers, data: { jobId: accepted.jobId, blueprint: result.blueprint },
    });
    expect((await repeat.json()).data.sceneId).toBe(first.sceneId);
  } finally {
    await deleteFixtureUsers([owner.id]);
  }
});
