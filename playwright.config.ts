import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  workers: 1,
  use: {
    baseURL: process.env.KISALORA_E2E_URL ?? "http://127.0.0.1:3107",
    launchOptions: process.env.KISALORA_E2E_CHROME ? { executablePath: process.env.KISALORA_E2E_CHROME } : {},
    trace: "off",
  },
  projects: [
    { name: "en-desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "id-mobile", use: { ...devices["Pixel 7"] } },
  ],
});
