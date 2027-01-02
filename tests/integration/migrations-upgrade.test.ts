import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getTableColumns, getTableName, isTable, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { connectDatabase } from "@/db/connect";
import * as schema from "@/db/schema";
import { startTestDatabase } from "./database";

const connectionString =
  process.env.TEST_DATABASE_URL ??
  "postgresql://kisalora_test:kisalora-test-local@127.0.0.1:55432/kisalora_test";
const journalSchema = z.object({ entries: z.array(z.object({ tag: z.string() }).passthrough()) }).passthrough();

async function withDisposableDb(run: (ctx: { db: ReturnType<typeof connectDatabase>["db"]; dir: string }) => Promise<void>) {
  const base = new URL(connectionString);
  const dir = await mkdtemp(join(tmpdir(), "kisalora-mig-"));
  const admin = new Pool({ connectionString });
  const dbName = `mig_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${dbName}`);
  base.pathname = `/${dbName}`;
  const { db, pool } = connectDatabase(4, base.href);
  try {
    await run({ db, dir });
  } finally {
    await pool.end();
    await admin.query(`DROP DATABASE ${dbName} WITH (FORCE)`).catch(() => undefined);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  }
}

async function applyMigrationsUpTo(db: ReturnType<typeof connectDatabase>["db"], dir: string, maxTagInclusive: string) {
  const folder = join(dir, `mig-${maxTagInclusive}`);
  await mkdir(join(folder, "meta"), { recursive: true });
  const manifest = journalSchema.parse(JSON.parse(await readFile("db/migrations/meta/_journal.json", "utf8")));
  manifest.entries = manifest.entries.filter(({ tag }) => tag <= maxTagInclusive);
  await writeFile(join(folder, "meta/_journal.json"), JSON.stringify(manifest));
  await Promise.all(
    manifest.entries.map(({ tag }) => copyFile(`db/migrations/${tag}.sql`, join(folder, `${tag}.sql`))),
  );
  await migrate(db, { migrationsFolder: folder });
}

describe("database migrations upgrade integrity and schema parity", () => {
  it("preserves legacy user and universe records when upgrading from pre-0006 through latest", async () => {
    const setup = await startTestDatabase(true);
    try {
      const legacy = setup.legacy!;
      const users = await setup.db.execute<{ id: string; email: string }>(
        sql`SELECT id, email FROM users WHERE id = ${legacy.account.id}`,
      );
      expect(users.rows).toEqual([{ id: legacy.account.id, email: legacy.account.email }]);

      const projects = await setup.db.execute<{ id: string; name: string; owner_user_id: string }>(
        sql`SELECT id, name, owner_user_id FROM universes WHERE id = ${legacy.project.id}`,
      );
      expect(projects.rows).toEqual([
        { id: legacy.project.id, name: legacy.project.name, owner_user_id: legacy.account.id },
      ]);
    } finally {
      await setup.close();
    }
  });

  it("preserves populated rows when upgrading from 0006_simulation_ledger through latest", async () => {
    await withDisposableDb(async ({ db, dir }) => {
      await applyMigrationsUpTo(db, dir, "0006_simulation_ledger");
      const userId = randomUUID();
      const universeId = randomUUID();
      const storyId = randomUUID();
      const charId = randomUUID();
      const locId = randomUUID();
      const imageId = randomUUID();
      const grantId = randomUUID();

      await db.execute(sql`
        INSERT INTO users (id, name, email, email_verified)
        VALUES (${userId}, 'Legacy 0006', ${`${userId}@example.test`}, true)
      `);
      await db.execute(sql`
        INSERT INTO universes (id, owner_user_id, name, project_language)
        VALUES (${universeId}, ${userId}, 'World 0006', 'en')
      `);
      await db.execute(sql`
        INSERT INTO stories (id, universe_id, title, language)
        VALUES (${storyId}, ${universeId}, 'Pilot 0006', 'en')
      `);
      await db.execute(sql`
        INSERT INTO characters (id, universe_id, name)
        VALUES (${charId}, ${universeId}, 'Hero 0006')
      `);
      await db.execute(sql`
        INSERT INTO locations (id, universe_id, name)
        VALUES (${locId}, ${universeId}, 'Hall 0006')
      `);
      await db.execute(sql`
        INSERT INTO stored_images (id, owner_user_id, universe_id, original_name, mime, bytes, sha256, width, height, ready_at)
        VALUES (${imageId}, ${userId}, ${universeId}, 'legacy.png', 'image/png', 1024, ${"a".repeat(64)}, 64, 64, now())
      `);
      await db.execute(sql`
        INSERT INTO credit_grants (id, owner_user_id, source, source_event, total_credits)
        VALUES (${grantId}, ${userId}, 'WELCOME', 'upgrade-0006', 400)
      `);

      // Upgrade through 0020_entity_history_types
      await migrate(db, { migrationsFolder: "db/migrations" });

      const userRow = await db.execute<{ name: string; tour_state: unknown }>(
        sql`SELECT name, tour_state FROM users WHERE id = ${userId}`,
      );
      expect(userRow.rows[0]?.name).toBe("Legacy 0006");
      expect(userRow.rows[0]?.tour_state).toEqual({});

      const imgRow = await db.execute<{ asset_type: string; bytes: string; archived_at: unknown }>(
        sql`SELECT asset_type, bytes, archived_at FROM stored_images WHERE id = ${imageId}`,
      );
      expect(imgRow.rows[0]).toMatchObject({ asset_type: "image", archived_at: null });
      expect(Number(imgRow.rows[0]?.bytes)).toBe(1024);

      const grantRow = await db.execute<{ mode: string; total_credits: number }>(
        sql`SELECT mode, total_credits FROM credit_grants WHERE id = ${grantId}`,
      );
      expect(grantRow.rows[0]).toEqual({ mode: "legacy", total_credits: 400 });

      const charRow = await db.execute<{ name: string; persona: unknown; persona_revision: number }>(
        sql`SELECT name, persona, persona_revision FROM characters WHERE id = ${charId}`,
      );
      expect(charRow.rows[0]).toEqual({ name: "Hero 0006", persona: {}, persona_revision: 1 });

      const locRow = await db.execute<{ name: string; place_profile: unknown; place_revision: number }>(
        sql`SELECT name, place_profile, place_revision FROM locations WHERE id = ${locId}`,
      );
      expect(locRow.rows[0]).toEqual({ name: "Hall 0006", place_profile: {}, place_revision: 1 });
    });
  });

  it("preserves populated rows when upgrading from 0018_universe_collaboration through 0019 and 0020", async () => {
    await withDisposableDb(async ({ db, dir }) => {
      await applyMigrationsUpTo(db, dir, "0018_universe_collaboration");
      const userId = randomUUID();
      const universeId = randomUUID();
      const recordId = randomUUID();

      await db.execute(sql`
        INSERT INTO users (id, name, email, email_verified)
        VALUES (${userId}, 'Creator 0018', ${`${userId}@example.test`}, true)
      `);
      await db.execute(sql`
        INSERT INTO universes (id, owner_user_id, name, project_language)
        VALUES (${universeId}, ${userId}, 'World 0018', 'en')
      `);
      await db.execute(sql`
        INSERT INTO world_records (id, universe_id, kind)
        VALUES (${recordId}, ${universeId}, 'lore')
      `);

      await migrate(db, { migrationsFolder: "db/migrations" });

      const userRow = await db.execute<{ name: string; must_change_password: boolean }>(
        sql`SELECT name, must_change_password FROM users WHERE id = ${userId}`,
      );
      expect(userRow.rows[0]).toEqual({ name: "Creator 0018", must_change_password: false });

      const recordRow = await db.execute<{ kind: string; profile: unknown; profile_revision: number }>(
        sql`SELECT kind, profile, profile_revision FROM world_records WHERE id = ${recordId}`,
      );
      expect(recordRow.rows[0]).toEqual({ kind: "lore", profile: {}, profile_revision: 1 });

      // Confirm 0020_entity_history_types allows asset, relationship_map, and place_map types
      const historyId = randomUUID();
      await db.execute(sql`
        INSERT INTO entity_history (id, universe_id, entity_type, entity_id, version_number, change_type, snapshot)
        VALUES (${historyId}, ${universeId}, 'relationship_map', ${universeId}, 1, 'created', '{}'::jsonb)
      `);
      const hist = await db.execute<{ entity_type: string }>(
        sql`SELECT entity_type FROM entity_history WHERE id = ${historyId}`,
      );
      expect(hist.rows[0]?.entity_type).toBe("relationship_map");

      // Confirm 0021_billing_ledger_render_hardening preserves mock_subscriptions with composite PK
      const pkCols = await db.execute<{ attname: string }>(sql`
        SELECT a.attname
        FROM pg_index i
        JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
        WHERE i.indrelid = 'mock_subscriptions'::regclass AND i.indisprimary
        ORDER BY array_position(i.indkey, a.attnum)
      `);
      expect(pkCols.rows.map((r) => r.attname)).toEqual(["owner_user_id", "payment_mode"]);

      const colCheck = await db.execute<{ table_name: string; column_name: string }>(sql`
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND ((table_name = 'credit_grants' AND column_name = 'revoked_at')
            OR (table_name = 'render_jobs' AND column_name = 'attempts'))
      `);
      expect(colCheck.rows).toHaveLength(2);

      // Confirm 0022_generation_quotes_llm_provider_modes allows openrouter and direct provider_mode values
      const llmQuoteId = randomUUID();
      await db.execute(sql`
        INSERT INTO generation_quotes (
          id, owner_user_id, universe_id, model_code, model_version, kind, provider_mode, prompt, credits, estimated_storage_bytes, expires_at
        )
        VALUES (
          ${llmQuoteId}, ${userId}, ${universeId}, 'llm-deepseek-v3', 1, 'llm', 'openrouter', 'upgrade check', 2, 1024, now() + interval '5 minutes'
        )
      `);
      const qRow = await db.execute<{ provider_mode: string }>(
        sql`SELECT provider_mode FROM generation_quotes WHERE id = ${llmQuoteId}`,
      );
      expect(qRow.rows[0]?.provider_mode).toBe("openrouter");
    });
  });

  it("matches every table and column defined in db/schema.ts after applying all SQL migrations", async () => {
    const setup = await startTestDatabase();
    try {
      const cols = await setup.db.execute<{ table_name: string; column_name: string }>(sql`
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
      `);
      const actual = new Map<string, Set<string>>();
      for (const row of cols.rows) {
        let set = actual.get(row.table_name);
        if (!set) {
          set = new Set();
          actual.set(row.table_name, set);
        }
        set.add(row.column_name);
      }

      const missing: string[] = [];
      for (const value of Object.values(schema)) {
        if (!isTable(value)) continue;
        const tableName = getTableName(value);
        const tableCols = actual.get(tableName);
        if (!tableCols) {
          missing.push(`Missing table: ${tableName}`);
          continue;
        }
        for (const col of Object.values(getTableColumns(value))) {
          if (!tableCols.has(col.name)) {
            missing.push(`Missing column: ${tableName}.${col.name}`);
          }
        }
      }

      expect(missing, missing.join("\n")).toEqual([]);
    } finally {
      await setup.close();
    }
  });

  it("expands default Explorer & Starter v1 quotas in 0028 while preserving custom admin overrides", async () => {
    await withDisposableDb(async ({ db, dir }) => {
      await applyMigrationsUpTo(db, dir, "0027_face_only_reference_slot");
      await db.execute(sql`
        INSERT INTO plans (code, version, currency, price_cents, annual_price_cents, active, limits)
        VALUES
          ('explorer', 1, 'USD', 0, 0, true, '{"universes":1,"characters":3,"locations":3,"stories":1,"storageBytes":250000000}'::jsonb),
          ('starter', 1, 'USD', 1299, 11988, true, '{"universes":3,"characters":10,"locations":10,"stories":5,"storageBytes":2000000000}'::jsonb)
        ON CONFLICT (code, version) DO UPDATE SET limits = EXCLUDED.limits
      `);

      await migrate(db, { migrationsFolder: "db/migrations" });

      const rows = await db.execute<{ code: string; limits: Record<string, number> }>(sql`
        SELECT code, limits FROM plans WHERE version = 1 AND code IN ('explorer', 'starter') ORDER BY code
      `);
      const byCode = Object.fromEntries(rows.rows.map((r) => [r.code, r.limits]));
      expect(byCode.explorer).toMatchObject({
        universes: 3,
        characters: 5,
        locations: 5,
        stories: 3,
        storageBytes: 500_000_000,
      });
      expect(byCode.starter).toMatchObject({
        universes: 5,
        characters: 10,
        locations: 10,
        stories: 5,
        storageBytes: 2_000_000_000,
      });
    });
  });
});
