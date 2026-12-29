import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { vi } from "vitest";
import { z } from "zod";
import { connectDatabase, type Database } from "@/db/connect";
import { mockSubscriptions, plans, universes, user } from "@/db/schema";
import { clearLocalCacheForTests } from "@/lib/cache/cache-service";
import { closeRedis, resetRedisStateForTests } from "@/lib/cache/redis";
import { plansCatalog, type PlanCode } from "@/modules/plans/catalog";

const connectionString = process.env.TEST_DATABASE_URL
  ?? "postgresql://kisalora_test:kisalora-test-local@127.0.0.1:55432/kisalora_test";
const journal = z.object({ entries: z.array(z.object({ tag: z.string() }).passthrough()) }).passthrough();

export async function startTestDatabase(upgrade = false) {
  const base = new URL(connectionString);
  if (!["127.0.0.1", "localhost"].includes(base.hostname) || base.pathname !== "/kisalora_test") {
    throw new Error("Use a disposable PostgreSQL instance with a local kisalora_test database.");
  }
  const root = await mkdtemp(join(tmpdir(), "kisalora-integration-"));
  vi.stubEnv("KISALORA_ENV", "test");
  vi.stubEnv("AI_PROVIDER_MODE", "mock");
  vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
  vi.stubEnv("STORAGE_ROOT", root);
  const admin = new Pool({ connectionString });
  const databaseName = `integration_${randomUUID().replaceAll("-", "")}`;
  clearLocalCacheForTests();
  resetRedisStateForTests();
  vi.stubEnv("REDIS_KEY_PREFIX", `kisalora:test:${databaseName}`);
  await admin.query(`CREATE DATABASE ${databaseName}`);
  base.pathname = `/${databaseName}`;
  const { db, pool } = connectDatabase(6, base.href);

  async function close() {
    clearLocalCacheForTests();
    await closeRedis().catch(() => undefined);
    resetRedisStateForTests();
    await pool.end();
    try {
      await admin.query(`DROP DATABASE ${databaseName} WITH (FORCE)`);
    } finally {
      await admin.end();
      await rm(root, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  }

  try {
    let legacy: undefined | { account: { id: string; email: string }; project: { id: string; name: string; ownerUserId: string } };
    if (upgrade) {
      const folder = join(root, "legacy-migrations");
      await mkdir(join(folder, "meta"), { recursive: true });
      const manifest = journal.parse(JSON.parse(await readFile("db/migrations/meta/_journal.json", "utf8")));
      manifest.entries = manifest.entries.filter(({ tag }) => tag < "0006");
      await writeFile(join(folder, "meta/_journal.json"), JSON.stringify(manifest));
      await Promise.all(manifest.entries.map(({ tag }) => copyFile(`db/migrations/${tag}.sql`, join(folder, `${tag}.sql`))));
      await migrate(db, { migrationsFolder: folder });
      legacy = await legacyFixture(db);
    }
    await migrate(db, { migrationsFolder: "db/migrations" });
    await db.insert(plans).values([...plansCatalog]);
    return { db, pool, url: base.href, root, legacy, close };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function fixture(db: Database, verified = true) {
  const [account] = await db.insert(user).values({
    name: "Integration creator", email: `${randomUUID()}@example.test`, emailVerified: verified,
  }).returning({ id: user.id, email: user.email });
  const [project] = await db.insert(universes).values({
    name: "A private universe", projectLanguage: "en", ownerUserId: account.id,
  }).returning();
  return { account, project };
}

export async function grantPlan(db: Database, ownerUserId: string, code: Exclude<PlanCode, "explorer">, now = new Date()) {
  const [plan] = await db.select({ id: plans.id }).from(plans).where(eq(plans.code, code)).limit(1);
  if (!plan) throw new Error(`Missing plan ${code} in test database.`);
  await db.insert(mockSubscriptions).values({
    ownerUserId,
    planId: plan.id,
    paymentMode: "mock",
    billingInterval: "month",
    periodStart: new Date(now.getTime() - 60_000),
    periodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
  });
}

async function legacyFixture(db: Database) {
  const account = { id: randomUUID(), email: `${randomUUID()}@example.test` };
  await db.execute(sql`
    INSERT INTO users (id, name, email, email_verified)
    VALUES (${account.id}, 'Integration creator', ${account.email}, true)
  `);
  const project = { id: randomUUID(), name: "A private universe", ownerUserId: account.id };
  // This fixture runs before the latest migrations. Insert only columns from
  // the original schema so newer Drizzle fields do not leak into the upgrade path.
  await db.execute(sql`
    INSERT INTO universes (id, owner_user_id, name, project_language)
    VALUES (${project.id}, ${account.id}, ${project.name}, 'en')
  `);
  return { account, project };
}
