import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { aiProviderLogs } from "@/db/schema";
import en from "@/messages/en.json";
import { createVerifiedAdmin, deleteFixtureUsers, openTestDb } from "./fixtures";

test.describe("Admin AI Provider Usage Logs UI", () => {
  test("displays KPI metrics, filters, provider shortcut, metadata detail dialog, and Indonesian locale", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const admin = await createVerifiedAdmin({ locale: "en" });
    const marker = `e2e-req-${Date.now()}`;
    const insertedIds: string[] = [];

    const { db, pool } = openTestDb();
    try {
      const now = new Date();
      const rows = await db
        .insert(aiProviderLogs)
        .values([
          {
            provider: "vertex",
            providerMode: "live",
            category: "llm",
            operation: "vertex_llm",
            feature: "keyframe_qa",
            modelCode: "llm-gemini-flash",
            providerModelId: "gemini-3.8-flash",
            endpoint: "vertex/llm/gemini-3.8-flash",
            status: "SUCCESS",
            httpStatus: 200,
            responseTimeMs: 842,
            startedAt: new Date(now.getTime() - 1_500),
            completedAt: new Date(now.getTime() - 658),
            keyLabelSnapshot: "Vertex Primary",
            keyPrefixSnapshot: "sa:svc***@gcp",
            failoverAttempts: 1,
            ownerUserId: admin.id,
            providerRequestId: `${marker}-vertex`,
            inputTokens: 640,
            outputTokens: 180,
            cachedTokens: 120,
            estimatedCostMicroUsd: 18_000,
            actualCostMicroUsd: 12_500,
            metadata: {
              region: "global",
              authSource: "db_pool",
              processSource: "web",
            },
            createdAt: now,
          },
          {
            provider: "alibaba",
            providerMode: "mock",
            category: "media",
            operation: "alibaba_image",
            feature: "character",
            modelCode: "image-draft",
            providerModelId: "z-image-turbo",
            endpoint: "alibaba/image/z-image-turbo",
            status: "ERROR",
            httpStatus: 429,
            responseTimeMs: 1_520,
            startedAt: new Date(now.getTime() - 3_000),
            completedAt: new Date(now.getTime() - 1_480),
            keyLabelSnapshot: "Mock",
            failoverAttempts: 0,
            ownerUserId: admin.id,
            providerRequestId: `${marker}-alibaba`,
            errorCode: "ALIBABA_RATE_LIMIT",
            errorCategory: "RATE_LIMIT",
            errorMessage: "Rate limit exceeded in synthetic test",
            metadata: {
              authSource: "mock",
              processSource: "worker",
            },
            createdAt: new Date(now.getTime() - 500),
          },
        ])
        .returning({ id: aiProviderLogs.id });
      insertedIds.push(...rows.map((r) => r.id));
    } finally {
      await pool.end();
    }

    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await page.goto("/en/sign-in");
      await page.getByLabel(en.auth.email).fill(admin.email);
      await page.getByLabel(en.auth.password).and(page.locator("input")).fill(admin.password);
      await page.getByRole("button", { name: en.auth.pages["sign-in"].submit }).click();
      await expect(page).toHaveURL(/\/en\/admin$/);

      // 1. Open AI Providers -> Manage Providers is default -> click Vertex tab -> View Logs shortcut
      await page.goto("/en/admin/ai-providers");
      await page.getByRole("tab", { name: /Google Vertex AI/i }).click();
      await page.getByRole("button", { name: /View Logs/i }).click();

      await expect(page).toHaveURL(/\/en\/admin\/ai-providers\?/);
      await expect(page).toHaveURL(/[?&]tab=logs(&|$)/);
      await expect(page).toHaveURL(/[?&]provider=vertex(&|$)/);
      await expect(page.getByText("P95: 842 ms")).toBeVisible();
      await expect(page.getByRole("cell", { name: "842 ms" }).first()).toBeVisible();
      await expect(page.getByRole("cell", { name: /llm-gemini-flash/ }).first()).toBeVisible();

      // 2. Open metadata inspection dialog & verify fields + Esc close
      await page.getByRole("button", { name: /Inspect Google Vertex AI log/i }).first().click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(`${marker}-vertex`)).toBeVisible();
      await expect(dialog.getByText("Vertex Primary (sa:svc***@gcp)")).toBeVisible();
      await expect(dialog.getByText("640 / 180 (120 cached)")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).not.toBeVisible();

      // 3. Switch provider filter to all, filter by Error status & search marker
      await page.getByRole("combobox", { name: /Filter provider/i }).selectOption("");
      await page.getByRole("combobox", { name: /Filter status/i }).selectOption("ERROR");
      await page.getByRole("searchbox", { name: /Search AI provider logs/i }).fill(`${marker}-alibaba`);
      await expect(page.getByRole("cell", { name: /ALIBABA_RATE_LIMIT/ }).first()).toBeVisible();
      await expect(page.getByRole("cell", { name: "1.52 s" }).first()).toBeVisible();

      // 4. Verify Indonesian locale rendering on /id/admin/ai-providers?tab=logs
      await page.goto("/id/admin/ai-providers?tab=logs");
      await expect(page.getByRole("tab", { name: /Log Penggunaan/i })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByText("Rata-rata Response Time")).toBeVisible();
      await expect(page.getByText("Tingkat Keberhasilan")).toBeVisible();
    } finally {
      await context.close().catch(() => undefined);
      const cleanup = openTestDb();
      try {
        for (const id of insertedIds) {
          await cleanup.db.delete(aiProviderLogs).where(eq(aiProviderLogs.id, id));
        }
      } finally {
        await cleanup.pool.end();
      }
      await deleteFixtureUsers([admin.id]);
    }
  });
});
