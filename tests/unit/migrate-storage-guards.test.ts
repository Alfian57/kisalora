import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const tempDirs: string[] = [];

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), "kisalora-migrate-guard-"));
  tempDirs.push(dir);
  return dir;
}

function runMigrate(args: string[], extraEnv: Record<string, string>) {
  return spawnSync("bun", ["scripts/ops/migrate-storage.ts", ...args], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      NODE_ENV: "test",
      ...extraEnv,
    } as NodeJS.ProcessEnv,
  });
}

describe("scripts/ops/migrate-storage.ts fail-closed guards", () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("rejects missing or unknown CLI phase arguments", () => {
    const res = runMigrate(["delete-all"], {});
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("Usage: bun scripts/ops/migrate-storage.ts <copy|verify>");
  });

  it("refuses to run when STORAGE_BACKEND is not s3", () => {
    const res = runMigrate(["verify"], { STORAGE_BACKEND: "local" });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("Set STORAGE_BACKEND=s3");
  });

  it("refuses to run when KISALORA_STORAGE_MIGRATION_QUIESCED is not YES", () => {
    const res = runMigrate(["copy"], {
      STORAGE_BACKEND: "s3",
      KISALORA_STORAGE_MIGRATION_QUIESCED: "NO",
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("KISALORA_STORAGE_MIGRATION_QUIESCED=YES");
  });

  it("refuses to run when MAINTENANCE_GATE_FILE is missing or not CLOSED", () => {
    const dir = makeTempDir();
    const openGate = join(dir, "maintenance.gate");
    writeFileSync(openGate, "OPEN\n");

    const missingGateRes = runMigrate(["copy"], {
      STORAGE_BACKEND: "s3",
      KISALORA_STORAGE_MIGRATION_QUIESCED: "YES",
    });
    expect(missingGateRes.status).not.toBe(0);
    expect(missingGateRes.stderr).toContain("MAINTENANCE_GATE_FILE");

    const openGateRes = runMigrate(["copy"], {
      STORAGE_BACKEND: "s3",
      KISALORA_STORAGE_MIGRATION_QUIESCED: "YES",
      MAINTENANCE_GATE_FILE: openGate,
    });
    expect(openGateRes.status).not.toBe(0);
    expect(openGateRes.stderr).toContain("MAINTENANCE_GATE_FILE");
  });
});
