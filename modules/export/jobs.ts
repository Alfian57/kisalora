import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { ZipFile } from "yazl";
import { z } from "zod";
import type { Database } from "@/db/connect";
import {
  auditLogs,
  characters,
  characterVersions,
  creditGrants,
  creditLedger,
  dialogueLines,
  exportJobs,
  locations,
  locationVersions,
  mcpTokens,
  mockSubscriptions,
  plans,
  referrals,
  scenes,
  shots,
  storedImages,
  stories,
  storyTimelines,
  supportTickets,
  universes,
  user,
  voiceProfiles,
  voiceProfileVersions,
  worldRecords,
  worldRecordVersions,
  type ExportJobKind,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getStorageBackend } from "@/lib/config";
import { createLogger } from "@/lib/logger";
import { createScratchFilePath } from "@/modules/asset/storage";
import {
  exportArchiveObjectKey,
  getAssetStorage,
  userMediaObjectKey,
} from "@/modules/asset/storage-adapter";

const log = createLogger("export-jobs");

const EXPORT_TTL_MS = 24 * 3_600_000;
const EXPORT_TIMEOUT_MS = 20 * 60_000;
const MAX_ATTEMPTS = 3;
const MAX_EXPORT_TOTAL_BYTES = 1_000_000_000; // 1 GB
const MAX_ACTIVE_EXPORTS_PER_USER = 3;
const MAX_EXPORTS_PER_HOUR = 12;

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
};

export const createUniverseExportJobInput = z.strictObject({
  kind: z.enum(["portable_pack", "assets_zip"]),
  assetIds: z.array(z.uuid()).max(200).optional(),
});

function safeFileName(raw: string, fallback: string): string {
  const cleaned = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
    .slice(0, 64);
  return cleaned || fallback;
}

export async function enqueueExportJob(
  db: Database,
  ownerId: string,
  input: {
    kind: ExportJobKind;
    universeId?: string | null;
    assetIds?: string[];
    idempotencyKey: string;
  },
  now = new Date(),
) {
  const normalizedAssetIds = [...new Set(input.assetIds ?? [])].sort();
  const spec = {
    universeId: input.universeId ?? null,
    assetIds: normalizedAssetIds,
  };

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(exportJobs)
      .where(and(eq(exportJobs.ownerUserId, ownerId), eq(exportJobs.idempotencyKey, input.idempotencyKey)))
      .limit(1);
    if (existing) {
      if (existing.kind !== input.kind || existing.universeId !== (input.universeId ?? null)) {
        throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "errors.idempotencyConflict");
      }
      return existing;
    }

    if (input.kind !== "account_export") {
      if (!input.universeId) throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
      const [project] = await tx
        .select({ id: universes.id, ownerUserId: universes.ownerUserId })
        .from(universes)
        .where(
          and(
            eq(universes.id, input.universeId),
            isNull(universes.deletedAt),
            or(
              eq(universes.ownerUserId, ownerId),
              sql`EXISTS (SELECT 1 FROM universe_members m WHERE m.universe_id = ${universes.id} AND m.user_id = ${ownerId})`,
              sql`(${universes.organizationId} IS NOT NULL AND EXISTS (SELECT 1 FROM organization_members om WHERE om.organization_id = ${universes.organizationId} AND om.user_id = ${ownerId}))`,
            ),
          ),
        )
        .limit(1);
      if (!project) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }

    const [{ activeCount }] = await tx
      .select({ activeCount: count() })
      .from(exportJobs)
      .where(and(eq(exportJobs.ownerUserId, ownerId), inArray(exportJobs.status, ["QUEUED", "PROCESSING"])));
    if (activeCount >= MAX_ACTIVE_EXPORTS_PER_USER) {
      throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 15);
    }

    const hourAgo = new Date(now.getTime() - 3_600_000);
    const [{ hourlyCount }] = await tx
      .select({ hourlyCount: count() })
      .from(exportJobs)
      .where(and(eq(exportJobs.ownerUserId, ownerId), gte(exportJobs.createdAt, hourAgo)));
    if (hourlyCount >= MAX_EXPORTS_PER_HOUR) {
      throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 60);
    }

    const [created] = await tx
      .insert(exportJobs)
      .values({
        ownerUserId: ownerId,
        universeId: input.universeId ?? null,
        kind: input.kind,
        status: "QUEUED",
        idempotencyKey: input.idempotencyKey,
        spec,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return created!;
  });
}

export async function listExportJobs(db: Database, ownerId: string, universeId?: string) {
  return db
    .select()
    .from(exportJobs)
    .where(and(eq(exportJobs.ownerUserId, ownerId), universeId ? eq(exportJobs.universeId, universeId) : undefined))
    .orderBy(desc(exportJobs.createdAt))
    .limit(30);
}

export async function getExportJob(db: Database, ownerId: string, jobId: string) {
  const [job] = await db
    .select()
    .from(exportJobs)
    .where(and(eq(exportJobs.id, jobId), eq(exportJobs.ownerUserId, ownerId)))
    .limit(1);
  if (!job) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return job;
}

async function writeZipToScratch(
  build: (zip: ZipFile) => Promise<void> | void,
  scratchPath: string,
): Promise<{ bytes: number; sha256: string }> {
  const zip = new ZipFile();
  const hash = createHash("sha256");
  const meter = new PassThrough();
  meter.on("data", (chunk: Buffer) => hash.update(chunk));
  zip.on("error", (err: unknown) => {
    meter.destroy(err instanceof Error ? err : new Error("ZIP assembly error."));
  });

  const writePromise = pipeline(zip.outputStream, meter, createWriteStream(scratchPath, { flags: "wx", mode: 0o640 }));
  await build(zip);
  zip.end();
  await writePromise;
  const info = await stat(scratchPath);
  return { bytes: info.size, sha256: hash.digest("hex") };
}

async function buildAccountExportArchive(db: Database, ownerId: string, scratchPath: string) {
  const [
    [profile],
    ownedUniverses,
    grants,
    ledger,
    subs,
    audits,
    tokens,
    tickets,
    refRows,
  ] = await Promise.all([
    db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
        locale: user.locale,
        onboardingGoal: user.onboardingGoal,
        onboardingCompletedAt: user.onboardingCompletedAt,
        createdAt: user.createdAt,
      })
      .from(user)
      .where(eq(user.id, ownerId))
      .limit(1),
    db
      .select({
        id: universes.id,
        name: universes.name,
        description: universes.description,
        genre: universes.genre,
        projectLanguage: universes.projectLanguage,
        archivedAt: universes.archivedAt,
        createdAt: universes.createdAt,
      })
      .from(universes)
      .where(and(eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt))),
    db
      .select({
        id: creditGrants.id,
        source: creditGrants.source,
        mode: creditGrants.mode,
        totalCredits: creditGrants.totalCredits,
        expiresAt: creditGrants.expiresAt,
        createdAt: creditGrants.createdAt,
      })
      .from(creditGrants)
      .where(eq(creditGrants.ownerUserId, ownerId))
      .orderBy(desc(creditGrants.createdAt)),
    db
      .select({
        id: creditLedger.id,
        grantId: creditLedger.grantId,
        type: creditLedger.type,
        availableDelta: creditLedger.availableDelta,
        reservedDelta: creditLedger.reservedDelta,
        createdAt: creditLedger.createdAt,
      })
      .from(creditLedger)
      .where(eq(creditLedger.ownerUserId, ownerId))
      .orderBy(desc(creditLedger.createdAt))
      .limit(5000),
    db
      .select({
        planCode: plans.code,
        billingInterval: mockSubscriptions.billingInterval,
        paymentMode: mockSubscriptions.paymentMode,
        periodStart: mockSubscriptions.periodStart,
        periodEnd: mockSubscriptions.periodEnd,
        cancelAtPeriodEnd: mockSubscriptions.cancelAtPeriodEnd,
        endedAt: mockSubscriptions.endedAt,
      })
      .from(mockSubscriptions)
      .innerJoin(plans, eq(plans.id, mockSubscriptions.planId))
      .where(eq(mockSubscriptions.ownerUserId, ownerId)),
    db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(eq(auditLogs.actorUserId, ownerId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(1000),
    db
      .select({
        id: mcpTokens.id,
        name: mcpTokens.name,
        tokenPrefix: mcpTokens.tokenPrefix,
        scopes: mcpTokens.scopes,
        lastUsedAt: mcpTokens.lastUsedAt,
        revokedAt: mcpTokens.revokedAt,
        createdAt: mcpTokens.createdAt,
      })
      .from(mcpTokens)
      .where(eq(mcpTokens.userId, ownerId)),
    db
      .select({
        id: supportTickets.id,
        ticketNumber: supportTickets.ticketNumber,
        subject: supportTickets.subject,
        category: supportTickets.category,
        status: supportTickets.status,
        createdAt: supportTickets.createdAt,
      })
      .from(supportTickets)
      .where(eq(supportTickets.userId, ownerId)),
    db
      .select({
        id: referrals.id,
        codeUsed: referrals.codeUsed,
        status: referrals.status,
        referrerCredits: referrals.referrerCredits,
        refereeCredits: referrals.refereeCredits,
        createdAt: referrals.createdAt,
      })
      .from(referrals)
      .where(or(eq(referrals.referrerUserId, ownerId), eq(referrals.refereeUserId, ownerId))),
  ]);

  const jsonBuf = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2), "utf8");
  const { bytes, sha256 } = await writeZipToScratch((zip) => {
    zip.addBuffer(jsonBuf({ exportedAt: new Date().toISOString(), schemaVersion: 1, profile: profile ?? null }), "profile.json");
    zip.addBuffer(jsonBuf(ownedUniverses), "universes.json");
    zip.addBuffer(jsonBuf({ grants, ledger }), "credit-ledger.json");
    zip.addBuffer(jsonBuf(subs), "subscriptions.json");
    zip.addBuffer(jsonBuf(audits), "audit-logs.json");
    zip.addBuffer(jsonBuf(tokens), "mcp-tokens-metadata.json");
    zip.addBuffer(jsonBuf(tickets), "support-tickets.json");
    zip.addBuffer(jsonBuf(refRows), "referrals.json");
  }, scratchPath);

  return { bytes, sha256, fileName: `kisalora-account-export-${ownerId.slice(0, 8)}.zip` };
}

async function buildUniverseExportArchive(
  db: Database,
  job: typeof exportJobs.$inferSelect,
  scratchPath: string,
) {
  if (!job.universeId) throw new Error("Export job is missing universeId.");
  const [universe] = await db
    .select()
    .from(universes)
    .where(and(eq(universes.id, job.universeId), isNull(universes.deletedAt)))
    .limit(1);
  if (!universe) throw new Error("Universe no longer exists.");

  const specAssetIds = Array.isArray(job.spec?.assetIds)
    ? job.spec.assetIds.filter((v): v is string => typeof v === "string")
    : [];

  const assetRows = await db
    .select()
    .from(storedImages)
    .where(
      and(
        eq(storedImages.ownerUserId, universe.ownerUserId),
        eq(storedImages.universeId, universe.id),
        isNotNull(storedImages.readyAt),
        specAssetIds.length > 0 ? inArray(storedImages.id, specAssetIds) : isNull(storedImages.archivedAt),
      ),
    )
    .orderBy(asc(storedImages.createdAt))
    .limit(200);

  const totalAssetBytes = assetRows.reduce((sum, row) => sum + row.bytes, 0);
  if (totalAssetBytes > MAX_EXPORT_TOTAL_BYTES) {
    throw new Error("Export bundle exceeds maximum 1 GB archive size.");
  }

  const storage = getAssetStorage();
  const stagedAssets: Array<{ asset: typeof storedImages.$inferSelect; objectKey: string; archivePath: string }> = [];
  const usedPaths = new Set<string>();
  for (const asset of assetRows) {
    const objectKey = userMediaObjectKey(universe.ownerUserId, universe.id, asset.assetType, asset.id);
    if (!(await storage.exists(objectKey))) continue;
    const ext = EXTENSIONS[asset.mime ?? ""] ?? "bin";
    let archivePath: string;
    if (job.kind === "portable_pack") {
      archivePath = `media/${asset.id}.${ext}`;
    } else {
      const base = safeFileName(asset.title || asset.originalName || asset.id, `asset-${asset.id.slice(0, 8)}`);
      let candidate = `${base}.${ext}`;
      let suffix = 2;
      while (usedPaths.has(candidate.toLowerCase())) {
        candidate = `${base}-${suffix}.${ext}`;
        suffix += 1;
      }
      usedPaths.add(candidate.toLowerCase());
      archivePath = candidate;
    }
    stagedAssets.push({ asset, objectKey, archivePath });
  }

  let manifestBuffer: Buffer | null = null;
  const promptFiles: Array<{ path: string; content: Buffer }> = [];

  if (job.kind === "portable_pack") {
    const [charRows, locRows, worldRows, storyRows, voiceRows] = await Promise.all([
      db.select().from(characters).where(eq(characters.universeId, universe.id)),
      db.select().from(locations).where(eq(locations.universeId, universe.id)),
      db.select().from(worldRecords).where(eq(worldRecords.universeId, universe.id)),
      db.select().from(stories).where(and(eq(stories.universeId, universe.id), isNull(stories.deletedAt))),
      db.select().from(voiceProfiles).where(eq(voiceProfiles.universeId, universe.id)),
    ]);

    const charIds = charRows.map((c) => c.id);
    const locIds = locRows.map((l) => l.id);
    const worldIds = worldRows.map((w) => w.id);
    const storyIds = storyRows.map((s) => s.id);
    const voiceIds = voiceRows.map((v) => v.id);

    const [charVers, locVers, worldVers, sceneRows, timelineRows, voiceVers] = await Promise.all([
      charIds.length ? db.select().from(characterVersions).where(inArray(characterVersions.characterId, charIds)) : [],
      locIds.length ? db.select().from(locationVersions).where(inArray(locationVersions.locationId, locIds)) : [],
      worldIds.length ? db.select().from(worldRecordVersions).where(inArray(worldRecordVersions.recordId, worldIds)) : [],
      storyIds.length ? db.select().from(scenes).where(and(inArray(scenes.storyId, storyIds), isNull(scenes.deletedAt))).orderBy(scenes.position) : [],
      storyIds.length ? db.select().from(storyTimelines).where(inArray(storyTimelines.storyId, storyIds)) : [],
      voiceIds.length ? db.select().from(voiceProfileVersions).where(inArray(voiceProfileVersions.profileId, voiceIds)) : [],
    ]);

    const sceneIds = sceneRows.map((s) => s.id);
    const [shotRows, dialogueRows] = await Promise.all([
      sceneIds.length ? db.select().from(shots).where(and(inArray(shots.sceneId, sceneIds), isNull(shots.deletedAt))).orderBy(shots.position) : [],
      storyIds.length ? db.select().from(dialogueLines).where(inArray(dialogueLines.storyId, storyIds)).orderBy(dialogueLines.startMs) : [],
    ]);

    const scenesByStory = Map.groupBy(sceneRows, (s) => s.storyId);
    const shotsByScene = Map.groupBy(shotRows, (s) => s.sceneId);
    const dialogueByShot = Map.groupBy(dialogueRows, (d) => d.shotId);
    const timelinesByStory = new Map(timelineRows.map((t) => [t.storyId, t]));

    const structuredStories = storyRows.map((story) => {
      const storyScenes = (scenesByStory.get(story.id) ?? []).map((scene) => ({
        ...scene,
        shots: (shotsByScene.get(scene.id) ?? []).map((shot) => ({
          ...shot,
          dialogue: dialogueByShot.get(shot.id) ?? [],
        })),
      }));
      const text = [
        story.title,
        ...storyScenes.flatMap((scene) => [
          scene.title,
          ...scene.shots.flatMap((shot) => [
            `${shot.title}\n${shot.visualPrompt || shot.action}`,
            ...shot.dialogue.map(
              (line) => `[${line.startMs}-${line.endMs}ms] ${line.speaker} (${line.spokenLanguage}): ${line.text}`,
            ),
          ]),
        ]),
      ].join("\n\n");
      promptFiles.push({ path: `prompts/${story.id}.txt`, content: Buffer.from(text, "utf8") });
      return {
        ...story,
        timeline: timelinesByStory.get(story.id) ?? null,
        scenes: storyScenes,
      };
    });

    const manifest = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      project: {
        schemaVersion: 1,
        universe: {
          id: universe.id,
          name: universe.name,
          description: universe.description,
          genre: universe.genre,
          projectLanguage: universe.projectLanguage,
          creativeConfig: universe.creativeConfig,
          coverAssetId: universe.coverAssetId,
        },
        characters: charRows.map((c) => ({
          ...c,
          versions: charVers.filter((v) => v.characterId === c.id),
        })),
        locations: locRows.map((l) => ({
          ...l,
          versions: locVers.filter((v) => v.locationId === l.id),
        })),
        world: worldRows.map((w) => ({
          ...w,
          versions: worldVers.filter((v) => v.recordId === w.id),
        })),
        voiceProfiles: voiceRows.map((vp) => ({
          ...vp,
          versions: voiceVers.filter((v) => v.profileId === vp.id),
        })),
        stories: structuredStories,
      },
      assets: stagedAssets.map(({ asset, archivePath }) => ({
        id: asset.id,
        name: asset.originalName,
        title: asset.title,
        folder: asset.folder,
        tags: asset.tags,
        type: asset.assetType,
        mime: asset.mime,
        bytes: asset.bytes,
        width: asset.width,
        height: asset.height,
        durationMs: asset.durationMs,
        sha256: asset.sha256,
        approved: Boolean(asset.approvedAt),
        path: archivePath,
      })),
    };
    manifestBuffer = Buffer.from(JSON.stringify(manifest, null, 2), "utf8");
  }

  const { bytes, sha256 } = await writeZipToScratch((zip) => {
    if (manifestBuffer) {
      zip.addBuffer(manifestBuffer, "manifest.json");
    }
    for (const file of promptFiles) {
      zip.addBuffer(file.content, file.path);
    }
    for (const item of stagedAssets) {
      zip.addReadStreamLazy(item.archivePath, { compress: false, size: item.asset.bytes }, (callback) => {
        void storage
          .get(item.objectKey)
          .then((stream) => callback(null, stream))
          .catch((error: unknown) => {
            callback(error instanceof Error ? error : new Error("Failed reading stored media."), new PassThrough());
          });
      });
    }
  }, scratchPath);

  const slug = safeFileName(universe.name, "project");
  const fileName = job.kind === "portable_pack" ? `${slug}-portable.zip` : `${slug}-assets.zip`;
  return { bytes, sha256, fileName };
}

export async function processNextExportJob(db: Database, now = new Date()): Promise<boolean> {
  const cutoff = new Date(now.getTime() - EXPORT_TIMEOUT_MS);
  const claim = await db.transaction(async (tx) => {
    const [pending] = await tx
      .select()
      .from(exportJobs)
      .where(
        or(
          eq(exportJobs.status, "QUEUED"),
          and(eq(exportJobs.status, "PROCESSING"), lt(exportJobs.updatedAt, cutoff)),
        ),
      )
      .orderBy(asc(exportJobs.createdAt), asc(exportJobs.id))
      .limit(1)
      .for("update", { skipLocked: true });
    if (!pending) return null;
    if (pending.attempts >= MAX_ATTEMPTS) {
      await tx
        .update(exportJobs)
        .set({ status: "FAILED", errorCode: "EXPORT_FAILED", attemptToken: null, updatedAt: now })
        .where(eq(exportJobs.id, pending.id));
      return null;
    }
    const token = randomUUID();
    const [claimed] = await tx
      .update(exportJobs)
      .set({
        status: "PROCESSING",
        attempts: pending.attempts + 1,
        attemptToken: token,
        updatedAt: now,
      })
      .where(eq(exportJobs.id, pending.id))
      .returning();
    return claimed ?? null;
  });

  if (!claim) return false;
  const scratchPath = await createScratchFilePath(`export-${claim.id}-${claim.attemptToken}.zip`);

  try {
    const built = claim.kind === "account_export"
      ? await buildAccountExportArchive(db, claim.ownerUserId, scratchPath)
      : await buildUniverseExportArchive(db, claim, scratchPath);

    const storageKey = exportArchiveObjectKey(claim.ownerUserId, claim.id);
    await getAssetStorage().putFile(storageKey, scratchPath, built.bytes, built.sha256, "application/zip");

    const finishedAt = new Date();
    await db
      .update(exportJobs)
      .set({
        status: "COMPLETED",
        storageKey,
        fileName: built.fileName,
        bytes: built.bytes,
        sha256: built.sha256,
        attemptToken: null,
        errorCode: null,
        completedAt: finishedAt,
        expiresAt: new Date(finishedAt.getTime() + EXPORT_TTL_MS),
        updatedAt: finishedAt,
      })
      .where(and(eq(exportJobs.id, claim.id), eq(exportJobs.attemptToken, claim.attemptToken!)));

    log.info("Export job completed", {
      jobId: claim.id,
      kind: claim.kind,
      bytes: built.bytes,
      backend: getStorageBackend(),
    });
  } catch (error) {
    const failedAt = new Date();
    const retryable = claim.attempts < MAX_ATTEMPTS;
    await db
      .update(exportJobs)
      .set({
        status: retryable ? "QUEUED" : "FAILED",
        errorCode: retryable ? null : "EXPORT_FAILED",
        attemptToken: null,
        updatedAt: failedAt,
      })
      .where(and(eq(exportJobs.id, claim.id), eq(exportJobs.attemptToken, claim.attemptToken!)));
    log.error("Export job processing error", {
      jobId: claim.id,
      kind: claim.kind,
      attempt: claim.attempts,
      error: error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240),
    });
  } finally {
    await rm(scratchPath, { force: true }).catch(() => undefined);
  }
  return true;
}

export async function openExportJobDownload(db: Database, ownerId: string, jobId: string) {
  const job = await getExportJob(db, ownerId, jobId);
  if (job.status !== "COMPLETED" || !job.storageKey) {
    throw new ApiError(409, "EXPORT_NOT_READY", "errors.notFound");
  }
  if (job.expiresAt && job.expiresAt <= new Date()) {
    throw new ApiError(410, "EXPORT_EXPIRED", "errors.notFound");
  }

  const fileName = (job.fileName || `export-${job.id.slice(0, 8)}.zip`).replace(/["\r\n]/g, "");
  const commonHeaders: Record<string, string> = {
    "content-type": "application/zip",
    "content-disposition": `attachment; filename="${fileName}"`,
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  };
  if (job.bytes) commonHeaders["content-length"] = String(job.bytes);

  const storage = getAssetStorage();
  if (!(await storage.exists(job.storageKey))) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }

  if (
    process.env.NODE_ENV === "production"
    && process.env.KISALORA_ENV !== "test"
    && getStorageBackend() === "local"
  ) {
    const relativeExport = job.storageKey.replace(/^exports\//, "");
    return new Response(null, {
      status: 200,
      headers: {
        ...commonHeaders,
        "x-accel-redirect": `/_private_exports/${relativeExport}`,
      },
    });
  }

  const stream = await storage.getWebStream(job.storageKey);
  return new Response(stream, { status: 200, headers: commonHeaders });
}
