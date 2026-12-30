import { randomUUID } from "node:crypto";
import aiEn from "@/messages/ai-studio-en.json";
import aiId from "@/messages/ai-studio-id.json";
import { expect, test } from "@playwright/test";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { createVerifiedUser, deleteFixtureUsers, projectLocale } from "./fixtures";

test("onboarding choice, durable scene generation and reviewed commit", async ({ page }, info) => {
  const locale = projectLocale(info);
  const copy = locale === "id" ? id : en;
  const ai = locale === "id" ? aiId : aiEn;
  const owner = await createVerifiedUser({ locale, freshOnboarding: true, plan: "creator", grantCredits: 50 });
  try {
    await page.goto(`/${locale}/sign-in`);
    await page.getByLabel(copy.auth.email).fill(owner.email);
    await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
    await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/onboarding$`));
    await page.getByRole("button", { name: copy.onboardingPage.continueButton }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio$`));
    const projectLink = page.locator("main a[href*='/studio/universes/']").first();
    await expect(projectLink).toBeVisible();
    const projectHref = (await projectLink.getAttribute("href")) ?? "";
    const universeId = new URL(projectHref, page.url()).pathname.split("/").at(-1)!;
    const headers = { Origin: new URL(page.url()).origin };
    const created = await page.request.post(`/api/v1/universes/${universeId}/stories`, {
      headers, data: { title: "A new episode", synopsis: "A traveler crosses a bridge." },
    });
    expect(created.ok()).toBeTruthy();
    const { data: story } = await created.json();
    const quoteResponse = await page.request.post(`/api/v1/stories/${story.id}/generate-scene/quote`, {
      headers, data: {
        prompt: "A traveler crosses a bridge, then enters a library", shotCount: 3, language: locale,
        includeDialogue: false, modelCode: "llm-qwen-flash",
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
    await page.getByLabel(ai.scene.episodeLabel).selectOption(story.id);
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

test("AI estimate expires when the visible asset title changes", async ({ page }, info) => {
  test.setTimeout(150_000);
  const locale = projectLocale(info);
  const copy = locale === "id" ? id : en;
  const ai = locale === "id" ? aiId : aiEn;
  const owner = await createVerifiedUser({ locale, plan: "creator", grantCredits: 100, skipWelcomeSample: true });
  try {
    await page.goto(`/${locale}/sign-in`);
    await page.getByLabel(copy.auth.email).fill(owner.email);
    await page.getByLabel(copy.auth.password).and(page.locator("input")).fill(owner.password);
    await page.getByRole("button", { name: copy.auth.pages["sign-in"].submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/studio`), { timeout: 60_000 });
    const created = await page.request.post("/api/v1/universes", {
      headers: { Origin: new URL(page.url()).origin },
      data: { name: "Estimate regression", projectLanguage: locale, template: "blank" },
    });
    expect(created.status()).toBe(201);
    const { data: { id: universeId } } = (await created.json()) as { data: { id: string } };
    await page.route("**/api/v1/generation/quote", async (route) => {
      await route.fulfill({ json: { data: {
        quoteId: randomUUID(), expiresAt: new Date(Date.now() + 60_000).toISOString(),
        creditAmount: 1, availableCredits: 100, canGenerate: true, prompt: "A test prompt",
        modelCode: "image-draft",
        warnings: [{ id: "a".repeat(64), code: "referenceComposition", acknowledged: false }],
      } } });
    });
    await page.goto(`/${locale}/studio/universes/${universeId}/ai?tab=image`);
    await expect(page.getByLabel(ai.promptLabel)).toBeEnabled({ timeout: 60_000 });
    await page.getByLabel(ai.promptLabel).fill("A test image");
    await expect(page.getByLabel(ai.promptLabel)).toHaveValue("A test image");
    const title = page.getByLabel(ai.outputTitleLabel);
    await title.fill("Original title");
    await page.getByRole("button", { name: ai.estimateAndGenerate }).click();
    const confirm = page.getByRole("button", { name: ai.confirmGenerate });
    await expect(confirm).toBeVisible();
    await expect(page.getByText(copy.generation.warnings.referenceComposition)).toBeVisible();
    await expect(confirm).toBeDisabled();
    await page.getByRole("checkbox", { name: copy.generation.acknowledge }).check();
    await expect(confirm).toBeEnabled();
    await title.fill("Updated title");
    await expect(page.getByRole("button", { name: ai.confirmGenerate })).toHaveCount(0);
  } finally {
    await deleteFixtureUsers([owner.id]);
  }
});
