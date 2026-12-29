import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import readline from "node:readline";

type Mode = "dev" | "start";

const modeArg = process.argv[2];
if (modeArg !== "dev" && modeArg !== "start") {
  console.error("Usage: bun scripts/dev-runner.ts <dev|start>");
  process.exit(1);
}
const mode: Mode = modeArg;

const stagingEnv: NodeJS.ProcessEnv = {
  ...process.env,
  TZ: "Asia/Jakarta",
  KISALORA_ENV: "staging",
  APP_URL: "http://localhost:3000",
  AI_PROVIDER_MODE: "mock",
  PAYMENT_PROVIDER_MODE: "mock",
  STORAGE_ROOT: path.resolve(process.cwd(), ".local/storage"),
  LOCAL_MEDIA_ACCEL_REDIRECT: "false",
  MAIL_TRANSPORT: "smtp",
};

function runStep(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env });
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

function startService(label: string, colorCode: string, command: string, args: string[], env: NodeJS.ProcessEnv): ChildProcess {
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], env });
  pipePrefixed(child.stdout, label, colorCode, process.stdout);
  pipePrefixed(child.stderr, label, colorCode, process.stderr);
  return child;
}

async function main() {
  const runtimeEnv = mode === "start" ? stagingEnv : { ...process.env, TZ: "Asia/Jakarta" };

  await runStep("bun", ["run", "dev:setup"]);
  await runStep("bun", ["run", "worker:build"]);
  if (mode === "start") {
    await runStep("bun", ["--env-file=env/.env.development", "run", "build"], runtimeEnv);
  }

  const webArgs = mode === "start"
    ? ["--env-file=env/.env.development", "run", "next", "start", "--hostname", "127.0.0.1"]
    : ["--env-file=env/.env.development", "run", "next", "dev", "--hostname", "127.0.0.1"];

  const web = startService("web", "32", "bun", webArgs, runtimeEnv);
  const worker = startService(
    "worker",
    "33",
    "node",
    ["--env-file=env/.env.development", "build/worker/index.mjs"],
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

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
