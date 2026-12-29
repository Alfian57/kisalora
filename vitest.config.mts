import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const isShardCollect = process.env.VITEST_SHARD_COLLECT === "1";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    include: ["tests/integration/**/*.test.ts"],
    fileParallelism: false,
    hookTimeout: 20_000,
    testTimeout: 20_000,
    coverage: {
      provider: "v8",
      reporter: isShardCollect ? [] : ["text", "html", "json-summary"],
      reportsDirectory: "coverage/integration",
      include: ["modules/**/*.ts", "lib/**/*.ts", "app/api/**/*.ts", "proxy.ts", "workers/**/*.ts"],
      exclude: ["**/*.d.ts", "**/*.test.ts"],
      ...(isShardCollect
        ? {}
        : {
            thresholds: {
              statements: 65,
              branches: 50,
              lines: 69,
              "modules/credit/**/*.ts": {
                statements: 85,
                branches: 75,
              },
              "modules/billing/**/*.ts": {
                statements: 65,
                branches: 55,
              },
              "lib/auth/**/*.ts": {
                statements: 56,
                branches: 38,
              },
              "modules/generation/**/*.ts": {
                statements: 56,
                branches: 45,
              },
              "modules/asset/**/*.ts": {
                statements: 40,
                branches: 32,
              },
            },
          }),
    },
  },
});
