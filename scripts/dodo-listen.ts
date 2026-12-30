import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type ListenEnv = Partial<NodeJS.ProcessEnv>;

export type DodoListenConfig = {
  webhookUrl: string;
  childEnv: ListenEnv;
  warnings: string[];
};

export function resolveDodoListenConfig(
  env: ListenEnv = process.env,
  explicitUrl?: string,
): DodoListenConfig {
  const rawAppUrl = env.APP_URL?.trim() || "http://localhost:3000";
  const appUrl = rawAppUrl.replace(/\/+$/, "");
  const webhookUrl = explicitUrl?.trim() || `${appUrl}/api/webhooks/payment`;

  const warnings: string[] = [];
  const paymentMode = env.PAYMENT_PROVIDER_MODE?.trim() || "mock";
  if (paymentMode !== "test") {
    warnings.push(
      `PAYMENT_PROVIDER_MODE is "${paymentMode}". Set PAYMENT_PROVIDER_MODE=test in env/.env.development so ${webhookUrl} accepts Dodo test webhooks.`,
    );
  }
  if (!env.DODO_PAYMENTS_WEBHOOK_KEY_TEST?.trim()) {
    warnings.push(
      "DODO_PAYMENTS_WEBHOOK_KEY_TEST is empty in env/.env.development; webhook signature verification will fail until it is configured.",
    );
  }

  const childEnv: ListenEnv = { ...env };
  const explicitCliKey = env.DODO_PAYMENTS_API_KEY?.trim();
  const testApiKey = env.DODO_PAYMENTS_API_KEY_TEST?.trim();
  if (!explicitCliKey && testApiKey) {
    childEnv.DODO_PAYMENTS_API_KEY = testApiKey;
    childEnv.DODO_PAYMENTS_ENVIRONMENT = "test_mode";
  }

  return { webhookUrl, childEnv, warnings };
}

async function main() {
  const { webhookUrl, childEnv, warnings } = resolveDodoListenConfig(process.env, process.argv[2]);
  for (const warning of warnings) {
    console.warn(`[dodo:listen] Warning: ${warning}`);
  }
  console.log(`[dodo:listen] Forwarding Dodo Test Mode webhooks to ${webhookUrl}`);

  const child = spawn("dodo", ["wh", "listen", webhookUrl], {
    stdio: "inherit",
    env: { ...childEnv, NODE_ENV: childEnv.NODE_ENV ?? process.env.NODE_ENV },
  });

  const forwardSignal = (signal: NodeJS.Signals) => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill(signal);
    }
  };
  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));

  child.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      console.error(
        "[dodo:listen] Dodo CLI (`dodo`) not found in PATH. Install it with: bun install -g dodopayments-cli (or curl -fsSL https://dodopayments.com/install.sh | sh)",
      );
    } else {
      console.error(`[dodo:listen] Failed to start dodo CLI: ${error.message}`);
    }
    process.exit(1);
  });

  child.on("exit", (code, signal) => {
    if (signal) {
      process.exit(0);
    }
    process.exit(code ?? 0);
  });
}

const isDirectRun = process.argv[1]
  ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  : false;

if (isDirectRun) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
