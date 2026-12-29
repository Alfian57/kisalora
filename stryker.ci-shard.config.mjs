import { readFileSync } from "node:fs";

const base = JSON.parse(readFileSync(new URL("./stryker.config.json", import.meta.url), "utf8"));
const shard = (process.env.STRYKER_SHARD_NAME ?? "shard").replace(/[^a-z0-9_-]/gi, "-");

const config = {
  ...base,
  reporters: ["progress", "clear-text", "json"],
  jsonReporter: {
    fileName: `reports/mutation/mutation-${shard}.json`,
  },
  thresholds: {
    ...base.thresholds,
    break: null,
  },
};

export default config;
