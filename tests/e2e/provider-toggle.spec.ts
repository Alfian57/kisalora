import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { aiProviderConfigs } from "@/db/schema";
import { invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import aiEn from "@/messages/ai-studio-en.json";
import en from "@/messages/en.json";
import { createVerifiedAdmin, createVerifiedUser, deleteFixtureUsers, openTestDb } from "./fixtures";

async function restoreAllProvidersEnabled() {
  const { db, pool } = openTestDb();
  try {
    for (const provider of ["elevenlabs", "vertex", "alibaba", "nexabot"] as const) {
      await db
        .update(aiProviderConfigs)
        .set({ enabled: provider !== "nexabot", updatedAt: new Date() })
        .where(eq(aiProviderConfigs.provider, provider));
    }
  } finally {
    await pool.end();
  }
  await invalidateCacheTags([
    CacheTag.aiProviders,
    CacheTag.aiProvider("elevenlabs"),
    CacheTag.aiProvider("vertex"),
    CacheTag.aiProvider("alibaba"),
    CacheTag.aiProvider("nexabot"),
    CacheTag.aiModels,
    CacheTag.supportSettings,
    CacheTag.plans,
  ]);
}

test.describe("Dynamic AI provider kill-switch end-to-end (Admin Panel -> Studio UI)", () => {
  test("disabling Vertex AI activates Explorer HappyWan fallback and disabling ElevenLabs cleanly disables Audio Lab & Voice", async ({ browser }) => {
    test.setTimeout(180_000);
    await restoreAllProvidersEnabled();
    const admin = await createVerifiedAdmin({ locale: "en" });
    // Explorer user (no paid plan, 45 welcome credits, with seeded sample universe + approved reference images)
    const explorer = await createVerifiedUser({
      locale: "en",
      name: `Explorer Toggle ${Date.now()}`,
      grantCredits: 45,
      skipWelcomeSample: false,
    });

    const adminContext = await browser.newContext();
    const userContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    const userPage = await userContext.newPage();

    try {
      // 1. Admin signs in and opens /en/admin/ai-providers
      await adminPage.goto("/en/sign-in");
      await adminPage.getByLabel(en.auth.email).fill(admin.email);
      await adminPage.getByLabel(en.auth.password).and(adminPage.locator("input")).fill(admin.password);
      await adminPage.getByRole("button", { name: en.auth.pages["sign-in"].submit }).click();
      await expect(adminPage).toHaveURL(/\/en\/admin$/);

      await adminPage.goto("/en/admin/ai-providers");
      await adminPage.getByRole("tab", { name: /Google Vertex AI/i }).click();

      const vertexToggle = adminPage.getByRole("checkbox", { name: /Enable Google Vertex AI provider/i });
      await expect(vertexToggle).toBeChecked();

      // Clicking the visible toggle switch triggers step-up reauth modal first, then saves PATCH immediately!
      await vertexToggle.locator("..").click();
      const reauthDialog = adminPage.getByRole("dialog");
      await expect(reauthDialog).toBeVisible();
      await reauthDialog.locator("input[name='adminReauthPassword']").fill(admin.password);
      const [reauthRes, disableVertexRes] = await Promise.all([
        adminPage.waitForResponse((res) => res.url().includes("/api/v1/admin/reauth") && res.request().method() === "POST"),
        adminPage.waitForResponse((res) => res.url().includes("/api/v1/admin/ai-providers/vertex") && res.request().method() === "PATCH"),
        reauthDialog.locator("button[type='submit']").click(),
      ]);
      expect(reauthRes.status()).toBe(200);
      expect(disableVertexRes.status()).toBe(200);

      await expect(adminPage.getByText(/Google Vertex AI is currently DISABLED/i)).toBeVisible();
      await expect(adminPage.getByRole("tab", { name: /Google Vertex AI.*0\/9 active/i })).toBeVisible();

      // 2. Verify /en/admin/models shows Provider Off badges + disabled provider banner + locked Gemini in Support Chat
      await adminPage.goto("/en/admin/models");
      await expect(adminPage.getByText(/Disabled AI providers:.*Vertex AI/i)).toBeVisible();
      await expect(adminPage.getByText("Provider Off").first()).toBeVisible();

      const supportCard = adminPage.locator("[data-support-chat-admin-card]");
      await expect(supportCard).toBeVisible();
      await supportCard.getByRole("button", { name: new RegExp(en.admin.supportChatModelLabel, "i") }).click();
      const geminiOption = supportCard.getByRole("option", { name: /Gemini/i }).first();
      await expect(geminiOption).toHaveAttribute("aria-disabled", "true");
      await expect(geminiOption).toContainText("Provider Off");

      // 3. Explorer user signs in and opens Studio AI Video tab -> Vertex Veo hidden, Alibaba HappyWan Draft unlocked (Option B!)
      await userPage.goto("/en/sign-in");
      await userPage.getByLabel(en.auth.email).fill(explorer.email);
      await userPage.getByLabel(en.auth.password).and(userPage.locator("input")).fill(explorer.password);
      await userPage.getByRole("button", { name: en.auth.pages["sign-in"].submit }).click();
      await expect(userPage).toHaveURL(/\/en\/studio/);

      const universeLink = userPage.locator("main a[href*='/studio/universes/']").first();
      await expect(universeLink).toBeVisible();
      const universeHref = (await universeLink.getAttribute("href")) ?? "";
      const universeId = new URL(universeHref, userPage.url()).pathname.split("/").at(-1)!;

      await userPage.goto(`/en/studio/universes/${universeId}/ai?tab=video`);
      const videoModelTrigger = userPage.getByRole("button", { name: /Video Model/i });
      await expect(videoModelTrigger).toBeVisible();
      await expect(videoModelTrigger).toContainText(/HappyWan/i);

      // Open dropdown to confirm Veo models are completely absent and HappyWan is unlocked!
      await videoModelTrigger.click();
      const listbox = userPage.getByRole("listbox", { name: /Video Model/i });
      await expect(listbox).toBeVisible();
      await expect(listbox.getByRole("option", { name: /Veo/i })).toHaveCount(0);
      const happyWanOption = listbox.getByRole("option", { name: /HappyWan/i }).first();
      await expect(happyWanOption).toBeVisible();
      await expect(happyWanOption).not.toHaveAttribute("aria-disabled", "true");
      await happyWanOption.click();

      // Verify duration auto-defaults to 3s for Explorer (30 cr <= 45 welcome credits) and quote succeeds!
      const durationInput = userPage.getByLabel(/Duration \(s\)/i);
      await expect(durationInput).toHaveValue("3");

      // Pick first reference image from ReferenceGalleryPicker and estimate credits
      const firstRefBtn = userPage.locator("button[aria-pressed='false']").first();
      if (await firstRefBtn.isVisible()) {
        await firstRefBtn.click();
      }
      await userPage.getByLabel(aiEn.promptLabel).fill("Slow camera glide across emerald lanterns at dusk");
      const [quoteRes] = await Promise.all([
        userPage.waitForResponse((res) => res.url().includes("/api/v1/generation/quote") && res.request().method() === "POST"),
        userPage.getByRole("button", { name: aiEn.estimateAndGenerate }).click(),
      ]);
      expect(quoteRes.status()).toBe(200);
      const quoteJson = (await quoteRes.json()) as { data: { modelCode: string; creditAmount: number; canGenerate: boolean } };
      expect(quoteJson.data.modelCode).toBe("video-happywan-draft");
      expect(quoteJson.data.creditAmount).toBe(30);
      expect(quoteJson.data.canGenerate).toBe(true);
      await expect(userPage.getByRole("button", { name: aiEn.confirmGenerate })).toBeEnabled();

      // 4. Admin disables ElevenLabs (step-up session is already unlocked!) -> Audio Lab & Voice degrade cleanly
      await adminPage.goto("/en/admin/ai-providers");
      await adminPage.getByRole("tab", { name: /ElevenLabs Creator/i }).click();
      const elevenToggle = adminPage.getByRole("checkbox", { name: /Enable ElevenLabs Creator provider/i });
      await expect(elevenToggle).toBeChecked();
      const [disableElevenRes] = await Promise.all([
        adminPage.waitForResponse((res) => res.url().includes("/api/v1/admin/ai-providers/elevenlabs") && res.request().method() === "PATCH"),
        elevenToggle.locator("..").click(),
      ]);
      expect(disableElevenRes.status()).toBe(200);
      await expect(adminPage.getByText(/ElevenLabs Creator is currently DISABLED/i)).toBeVisible();

      // User visits Audio Lab tab -> clean unavailable empty state
      await userPage.goto(`/en/studio/universes/${universeId}/ai?tab=audioLab`);
      await expect(userPage.getByText(aiEn.providerDisabled)).toBeVisible();

      // User visits Voice tab -> ModelPicker shows empty message & submit button disabled
      await userPage.goto(`/en/studio/universes/${universeId}/ai?tab=voice`);
      await expect(userPage.getByText(/No models are currently available for this category/i)).toBeVisible();
      await expect(userPage.getByRole("button", { name: aiEn.estimateAndGenerate })).toBeDisabled();

      // 5. Admin re-enables Google Vertex AI & ElevenLabs -> models immediately recover in Studio!
      await adminPage.getByRole("checkbox", { name: /Enable ElevenLabs Creator provider/i }).locator("..").click();
      await expect(adminPage.getByText(/ElevenLabs Creator is currently DISABLED/i)).toHaveCount(0);

      await adminPage.getByRole("tab", { name: /Google Vertex AI/i }).click();
      const [reenableVertexRes] = await Promise.all([
        adminPage.waitForResponse((res) => res.url().includes("/api/v1/admin/ai-providers/vertex") && res.request().method() === "PATCH"),
        adminPage.getByRole("checkbox", { name: /Enable Google Vertex AI provider/i }).locator("..").click(),
      ]);
      expect(reenableVertexRes.status()).toBe(200);
      await expect(adminPage.getByText(/Google Vertex AI is currently DISABLED/i)).toHaveCount(0);

      // Explorer returns to Video tab -> Vertex Veo 3.1 Preview is back as default!
      await userPage.goto(`/en/studio/universes/${universeId}/ai?tab=video`);
      await expect(userPage.getByRole("button", { name: /Video Model/i })).toContainText(/Veo 3\.1/i);
    } finally {
      await restoreAllProvidersEnabled();
      await adminContext.close().catch(() => undefined);
      await userContext.close().catch(() => undefined);
      await deleteFixtureUsers([admin.id, explorer.id]);
    }
  });
});
