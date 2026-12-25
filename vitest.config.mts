import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    include: ["tests/integration/**/*.test.ts"],
    fileParallelism: false,
    hookTimeout: 20_000,
    testTimeout: 20_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "json-summary"],
      reportsDirectory: "coverage/integration",
      include: ["modules/**/*.ts", "lib/**/*.ts", "app/api/**/*.ts", "proxy.ts", "workers/**/*.ts"],
      exclude: ["**/*.d.ts", "**/*.test.ts"],
      thresholds: {
        statements: 68,
        branches: 52,
        lines: 72,
        "modules/credit/**/*.ts": {
          statements: 85,
          branches: 75,
        },
        "modules/billing/**/*.ts": {
          statements: 65,
          branches: 55,
        },
        "lib/auth/**/*.ts": {
          statements: 58,
          branches: 42,
        },
        "modules/generation/**/*.ts": {
          statements: 58,
          branches: 45,
        },
        "modules/asset/**/*.ts": {
          statements: 40,
          branches: 32,
        },
      },
    },
  },
});
