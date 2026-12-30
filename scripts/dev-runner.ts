import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

export type RunnerMode = "dev" | "start";

const DEV_ENV_FILE = "env/.env.development";

export type RunnerEnv = Partial<NodeJS.ProcessEnv>;

export type ResolvedRunnerConfig = {
  runtimeEnv: RunnerEnv;
  effective: {
    kisaloraEnv: string;
    appUrl: string;
    mailpitPort: string;
    aiProviderMode: string;
    aiLlmProviderMode: string;
    paymentProviderMode: string;
    webhookUrl: string;
  };
};

export function parseEnvContent(content: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const normalized = line.startsWith("export ") ? line.slice("export ".length).trim() : line;
    const eqIndex = normalized.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = normalized.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = normalized.slice(eqIndex + 1).trim();
    if (
      (value.startsWith("\"") && value.endsWith("\"") && value.length >= 2)
      || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }
  return parsed;
}

export function loadDevEnvFile(envFilePath: string): Record<string, string> {
  if (!existsSync(envFilePath)) return {};
  return parseEnvContent(readFileSync(envFilePath, "utf8"));
}

export function resolveRuntimeConfig(
  mode: RunnerMode,
  devEnv: Record<string, string>,
  baseEnv: RunnerEnv = process.env,
  cwd: string = process.cwd(),
): ResolvedRunnerConfig {
  const effectiveOf = (key: string): string | undefined => {
    const fromShell = baseEnv[key]?.trim();
    if (fromShell) return fromShell;
    const fromFile = devEnv[key]?.trim();
    return fromFile || undefined;
  };

  const runtimeEnv: RunnerEnv = { ...baseEnv };
  const configuredKisaloraEnv = effectiveOf("KISALORA_ENV") ?? "development";

  if (mode === "start") {
    // Next.js production builds (`next build` / `next start`) enforce NODE_ENV=production,
    // where `lib/config.ts` rejects KISALORA_ENV=development and blank local STORAGE_ROOT.
    // Respect configured provider/URL/mail values from env/.env.development and only add
    // minimal local-preview compatibility defaults when unset or incompatible.
    if (configuredKisaloraEnv === "development") {
      runtimeEnv.KISALORA_ENV = "staging";
    }
    if (!effectiveOf("APP_URL")) {
      runtimeEnv.APP_URL = "http://localhost:3000";
    }
    if ((effectiveOf("STORAGE_BACKEND") ?? "local") === "local" && !effectiveOf("STORAGE_ROOT")) {
      runtimeEnv.STORAGE_ROOT = path.resolve(cwd, ".local/storage");
    }
    if (!effectiveOf("LOCAL_MEDIA_ACCEL_REDIRECT")) {
      runtimeEnv.LOCAL_MEDIA_ACCEL_REDIRECT = "false";
    }
    if (!effectiveOf("MAIL_TRANSPORT")) {
      runtimeEnv.MAIL_TRANSPORT = "smtp";
    }
    if (!effectiveOf("AI_PROVIDER_MODE")) {
      runtimeEnv.AI_PROVIDER_MODE = "mock";
    }
    if (!effectiveOf("PAYMENT_PROVIDER_MODE")) {
      runtimeEnv.PAYMENT_PROVIDER_MODE = "mock";
    }
  }

  const finalOf = (key: string, fallback: string): string => {
    const fromRuntime = runtimeEnv[key]?.trim();
    if (fromRuntime) return fromRuntime;
    const fromFile = devEnv[key]?.trim();
    return fromFile || fallback;
  };

  const kisaloraEnv = finalOf("KISALORA_ENV", mode === "start" ? "staging" : "development");
  const appUrl = finalOf("APP_URL", "http://localhost:3000").replace(/\/+$/, "");
  const mailpitPort = finalOf("MAILPIT_UI_PORT", "8025");
  const aiProviderMode = finalOf("AI_PROVIDER_MODE", "mock");
  const aiLlmProviderMode = finalOf("AI_LLM_PROVIDER_MODE", "mock");
  const paymentProviderMode = finalOf("PAYMENT_PROVIDER_MODE", "mock");

  return {
    runtimeEnv,
    effective: {
      kisaloraEnv,
      appUrl,
      mailpitPort,
      aiProviderMode,
      aiLlmProviderMode,
      paymentProviderMode,
      webhookUrl: `${appUrl}/api/webhooks/payment`,
    },
  };
}

export function buildStartupLines(
  mode: RunnerMode,
  effective: ResolvedRunnerConfig["effective"],
): string[] {
  const lines = [
    `Mode: ${mode} (${DEV_ENV_FILE}) | KISALORA_ENV=${effective.kisaloraEnv} | AI=${effective.aiProviderMode} | LLM=${effective.aiLlmProviderMode} | PAYMENT=${effective.paymentProviderMode}`,
    `Web: ${effective.appUrl} | Mailpit: http://127.0.0.1:${effective.mailpitPort}`,
  ];

  if (effective.paymentProviderMode === "test") {
    lines.push(
      "Dodo Test Mode is enabled. To test Dodo webhooks locally, run in another terminal:",
      "  bun run dodo:listen",
      `  (or directly: dodo wh listen ${effective.webhookUrl})`,
    );
  }

  return lines;
}

function logRunner(lines: string[]) {
  const prefix = process.stdout.isTTY ? "\x1b[36m[runner]\x1b[0m " : "[runner] ";
  for (const line of lines) {
    process.stdout.write(`${prefix}${line}\n`);
  }
}

function toProcessEnv(env: RunnerEnv): NodeJS.ProcessEnv {
  return { ...env, NODE_ENV: env.NODE_ENV ?? process.env.NODE_ENV };
}

function runStep(command: string, args: string[], env: RunnerEnv = process.env): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env: toProcessEnv(env) });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Command "${command} ${args.join(" ")}" exited with ${signal ?? code ?? 1}`));
    });
  });
}

function pipePrefixed(stream: NodeJS.ReadableStream | null, label: string, colorCode: string, target: NodeJS.WriteStream) {
  if (!stream) return;
  const prefix = process.stdout.isTTY ? `\x1b[${colorCode}m[${label}]\x1b[0m ` : `[${label}] `;
  const rl = readline.createInterface({ input: stream });
  rl.on("line", (line) => {
    target.write(`${prefix}${line}\n`);
  });
}

function startService(label: string, colorCode: string, command: string, args: string[], env: RunnerEnv): ChildProcess {
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], env: toProcessEnv(env) });
  pipePrefixed(child.stdout, label, colorCode, process.stdout);
  pipePrefixed(child.stderr, label, colorCode, process.stderr);
  return child;
}

async function main() {
  const modeArg = process.argv[2];
  if (modeArg !== "dev" && modeArg !== "start") {
    console.error("Usage: bun scripts/dev-runner.ts <dev|start>");
    process.exit(1);
  }
  const mode: RunnerMode = modeArg;

  const devEnv = loadDevEnvFile(path.resolve(process.cwd(), DEV_ENV_FILE));
  const { runtimeEnv, effective } = resolveRuntimeConfig(mode, devEnv, process.env, process.cwd());

  await runStep("bun", ["run", "dev:setup"]);
  await runStep("bun", ["run", "worker:build"]);
  if (mode === "start") {
    await runStep("bun", [`--env-file=${DEV_ENV_FILE}`, "run", "build"], runtimeEnv);
  }

  logRunner(buildStartupLines(mode, effective));

  const webArgs = mode === "start"
    ? [`--env-file=${DEV_ENV_FILE}`, "run", "next", "start", "--hostname", "127.0.0.1"]
    : [`--env-file=${DEV_ENV_FILE}`, "run", "next", "dev", "--hostname", "127.0.0.1"];

  const web = startService("web", "32", "bun", webArgs, runtimeEnv);
  const worker = startService(
    "worker",
    "33",
    "node",
    [`--env-file=${DEV_ENV_FILE}`, "build/worker/index.mjs"],
    runtimeEnv,
  );

  const children = [web, worker];
  let shuttingDown = false;
  let exitCode = 0;

  function shutdown(signal: NodeJS.Signals, code = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    exitCode = code;
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill(signal);
      }
    }
    const timer = setTimeout(() => {
      for (const child of children) {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
        }
      }
    }, 5_000);
    timer.unref();
  }

  process.on("SIGINT", () => shutdown("SIGINT", 0));
  process.on("SIGTERM", () => shutdown("SIGTERM", 0));

  const watchChild = (name: string, child: ChildProcess) =>
    new Promise<void>((resolve) => {
      child.on("error", (error) => {
        console.error(`[${name}] Failed to start:`, error.message);
        shutdown("SIGTERM", 1);
        resolve();
      });
      child.on("exit", (code, signal) => {
        if (!shuttingDown) {
          const failed = code !== 0 && signal === null;
          console.error(`[${name}] Exited unexpectedly (${signal ?? code ?? 0}). Stopping remaining processes...`);
          shutdown("SIGTERM", failed ? (code ?? 1) : 0);
        }
        resolve();
      });
    });

  await Promise.all([watchChild("web", web), watchChild("worker", worker)]);
  process.exit(exitCode);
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
