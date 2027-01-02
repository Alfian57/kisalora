import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]]
    : [["list"]],
  use: {
    baseURL: process.env.KISALORA_E2E_URL ?? "http://127.0.0.1:3107",
    launchOptions: process.env.KISALORA_E2E_CHROME ? { executablePath: process.env.KISALORA_E2E_CHROME } : {},
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "en-desktop", use: { ...devices["Desktop Chrome"] } },
    {
      name: "id-mobile",
      use: { ...devices["Pixel 7"] },
      testIgnore: /(admin-access|admin-console|account-moderation|ai-flow-hardening|auth-password-reset|email-verification|collaborator-invite|password-change-dialog|billing-checkout|provider-toggle|ai-provider-logs)\.spec\.ts/,
    },
    {
      name: "en-mobile",
      use: { ...devices["Pixel 7"] },
      testIgnore: /(admin-access|admin-console|account-moderation|ai-flow-hardening|auth-password-reset|email-verification|collaborator-invite|password-change-dialog|billing-checkout|provider-toggle|ai-provider-logs|studio-power-suite|new-platform-features|project-hub-navigation|studio-workflows)\.spec\.ts/,
    },
    {
      name: "id-desktop",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: /(admin-access|admin-console|account-moderation|ai-flow-hardening|auth-password-reset|email-verification|collaborator-invite|password-change-dialog|billing-checkout|provider-toggle|ai-provider-logs|studio-power-suite|new-platform-features|project-hub-navigation|studio-workflows|jobs-and-portfolio)\.spec\.ts/,
    },
    {
      name: "webkit-mobile-safari",
      use: { ...devices["iPhone 14"] },
      testMatch: /(auth-flows|studio|studio-demo|jobs-and-portfolio)\.spec\.ts/,
    },
    {
      name: "firefox-smoke",
      use: { ...devices["Desktop Firefox"] },
      testMatch: /landing\.spec\.ts/,
    },
  ],
});
