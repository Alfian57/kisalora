import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { PassThrough, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { ZipFile } from "yazl";
import { z } from "zod";
import type { Database, Transaction } from "@/db/connect";
import {
  accountBanAppeals,
  accountBans,
  auditLogs,
  characters,
  characterVersions,
  characterReferenceSlots,
  characterRelationships,
  creditGrants,
  creditLedger,
  dialogueLines,
  exportJobs,
  locations,
  locationVersions,
  locationConnections,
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
import { getImportPortableMaxBytes, getStorageBackend, shouldUseLocalAccelRedirect } from "@/lib/config";
import { createLogger } from "@/lib/logger";
import { createScratchFilePath } from "@/modules/asset/storage";
import {
  exportArchiveObjectKey,
  getAssetStorage,
  userMediaObjectKey,
} from "@/modules/asset/storage-adapter";

import { portableManifestSchema } from "./portable-manifest";
import { PORTABLE_MAX_ENTRIES } from "./zip-reader";
import { portableAssetReferences, type PortableOmission } from "./portable-coverage";
import { universeAccessCondition } from "@/modules/universe/access";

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
  partialKey: z.string().regex(/^[a-f0-9]{64}$/).optional(),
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
    partialKey?: string;
    idempotencyKey: string;
  },
  now = new Date(),
) {
  const normalizedAssetIds = [...new Set(input.assetIds ?? [])].sort();
  const spec = {
    universeId: input.universeId ?? null,
    assetIds: normalizedAssetIds,
    partialKey: input.partialKey ?? null,
  };

  // Pre-validate access & run S3/storage HEAD checks BEFORE opening the owner-locked transaction.
  if (input.kind !== "account_export") {
    if (!input.universeId) throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
    const [preProject] = await db
      .select({ id: universes.id })
      .from(universes)
      .where(and(eq(universes.id, input.universeId), isNull(universes.deletedAt), universeAccessCondition(ownerId)))
      .limit(1);
    if (!preProject) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (input.kind === "portable_pack") {
      const prepared = await prepareUniverseExport(db, { universeId: preProject.id, kind: input.kind, spec });
      if (prepared.omissions.length > 0 && input.partialKey !== prepared.partialKey) {
        throw new ApiError(409, "PORTABLE_PARTIAL_REQUIRED", "errors.validation");
      }
    }
  }

  return db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update");
    const [existing] = await tx
      .select()
      .from(exportJobs)
      .where(and(eq(exportJobs.ownerUserId, ownerId), eq(exportJobs.idempotencyKey, input.idempotencyKey)))
      .limit(1);
    if (existing) {
      if (existing.kind !== input.kind || existing.universeId !== (input.universeId ?? null)
        || JSON.stringify(existing.spec.assetIds ?? []) !== JSON.stringify(normalizedAssetIds)
        || (existing.spec.partialKey ?? null) !== spec.partialKey) {
        throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "errors.idempotencyConflict");
      }
      return existing;
    }

    if (input.kind !== "account_export" && input.universeId) {
      const [project] = await tx
        .select({ id: universes.id })
        .from(universes)
        .where(and(eq(universes.id, input.universeId), isNull(universes.deletedAt), universeAccessCondition(ownerId)))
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

export async function cancelExportJob(
  db: Database,
  ownerId: string,
  jobId: string,
  now = new Date(),
) {
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(exportJobs)
      .where(and(eq(exportJobs.id, jobId), eq(exportJobs.ownerUserId, ownerId)))
      .for("update");
    if (!locked) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (locked.status === "COMPLETED") {
      throw new ApiError(409, "INVALID_JOB_STATE", "errors.conflict");
    }
    if (locked.status === "FAILED" || locked.status === "EXPIRED") {
      return locked;
    }
    const [updated] = await tx
      .update(exportJobs)
      .set({
        status: "EXPIRED",
        errorCode: "CANCELLED",
        attemptToken: null,
        storageKey: null,
        updatedAt: now,
      })
      .where(and(eq(exportJobs.id, jobId), inArray(exportJobs.status, ["QUEUED", "PROCESSING"])))
      .returning();
    return updated ?? locked;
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

export async function listExportJobsPage(
  db: Database,
  ownerId: string,
  options: { universeId?: string; page?: number; limit?: number } = {},
) {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const where = and(
    eq(exportJobs.ownerUserId, ownerId),
    options.universeId ? eq(exportJobs.universeId, options.universeId) : undefined,
  );
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(exportJobs)
    .where(where);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const currentPage = Math.min(Math.max(1, options.page ?? 1), totalPages);
  const items = await db
    .select()
    .from(exportJobs)
    .where(where)
    .orderBy(desc(exportJobs.createdAt), desc(exportJobs.id))
    .limit(limit)
    .offset((currentPage - 1) * limit);
  return { items, total, page: currentPage, totalPages, limit };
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
    moderation,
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
    db.select({
      id: accountBans.id, reason: accountBans.reason, createdAt: accountBans.createdAt,
      expiresAt: accountBans.expiresAt, liftedAt: accountBans.liftedAt, liftReason: accountBans.liftReason,
      appeal: { message: accountBanAppeals.message, status: accountBanAppeals.status,
        createdAt: accountBanAppeals.createdAt, reviewedAt: accountBanAppeals.reviewedAt, decisionNote: accountBanAppeals.decisionNote },
    }).from(accountBans).leftJoin(accountBanAppeals, eq(accountBanAppeals.banId, accountBans.id))
      .where(eq(accountBans.userId, ownerId)).orderBy(desc(accountBans.createdAt)),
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
    zip.addBuffer(jsonBuf(moderation), "account-moderation.json");
  }, scratchPath);

  return { bytes, sha256, fileName: `kisalora-account-export-${ownerId.slice(0, 8)}.zip` };
}

export async function prepareUniverseExport(
  db: Database | Transaction,
  job: Pick<typeof exportJobs.$inferSelect, "universeId" | "kind" | "spec">,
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
        job.kind === "portable_pack" ? undefined : specAssetIds.length > 0 ? inArray(storedImages.id, specAssetIds) : isNull(storedImages.archivedAt),
      ),
    )
    .orderBy(asc(storedImages.createdAt), asc(storedImages.id));

  const totalAssetBytes = assetRows.reduce((sum, row) => sum + row.bytes, 0);
  if (job.kind !== "portable_pack" && totalAssetBytes > MAX_EXPORT_TOTAL_BYTES) {
    throw new Error("Export bundle exceeds maximum 1 GB archive size.");
  }

  const storage = getAssetStorage();
  const stagedAssets: Array<{ asset: typeof storedImages.$inferSelect; objectKey: string; archivePath: string }> = [];
  const usedPaths = new Set<string>();
  const omissions: PortableOmission[] = [];
  function omit(asset: typeof storedImages.$inferSelect, reason: PortableOmission["reason"]) {
    omissions.push({ assetId: asset.id, title: asset.title || asset.originalName || asset.id, reason, references: [] });
  }
  const maxSingleEntryBytes = getImportPortableMaxBytes();
  for (const asset of assetRows) {
    const objectKey = userMediaObjectKey(universe.ownerUserId, universe.id, asset.assetType, asset.id);
    if (job.kind === "portable_pack" && specAssetIds.length && !specAssetIds.includes(asset.id)) {
      omit(asset, "selection");
      continue;
    }
    if (job.kind === "portable_pack" && asset.bytes > maxSingleEntryBytes) {
      omit(asset, "limit");
      continue;
    }
    if (!(await storage.exists(objectKey))) {
      if (job.kind !== "portable_pack") throw new Error("Export media is missing.");
      omit(asset, "missing");
      continue;
    }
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
        timeline: timelinesByStory.has(story.id) ? { composition: timelinesByStory.get(story.id)!.composition } : null,
        scenes: storyScenes,
      };
    });

    // Emit pure copy-paste per-shot prompt files + production guides when ZIP entry budget permits
    const entryBudgetForShotPrompts = Math.max(
      0,
      PORTABLE_MAX_ENTRIES - stagedAssets.length - promptFiles.length - 12,
    );
    let addedShotFiles = 0;
    const storyPrefixMultiple = structuredStories.length > 1;
    for (const [stIdx, story] of structuredStories.entries()) {
      for (const scene of story.scenes) {
        const scCode = String(scene.position).padStart(2, "0");
        const folder = storyPrefixMultiple
          ? `prompts/ep-${String(stIdx + 1).padStart(2, "0")}-scene-${scCode}`
          : `prompts/scene-${scCode}`;
        for (const shot of scene.shots) {
          if (addedShotFiles + 2 > entryBudgetForShotPrompts) break;
          const shCode = String(shot.position).padStart(2, "0");
          const purePrompt = (shot.visualPrompt?.trim() || shot.action || shot.title).trim();
          const guideLines = [
            `# S${scCode}-${shCode} · ${shot.title}`,
            `- **Scene**: ${scene.title}`,
            `- **Duration**: ${(shot.durationMs / 1000).toFixed(1)}s`,
            `- **Camera**: ${shot.camera || shot.production.cameraAngle || "auto"}`,
            ...(shot.production.characterPosture ? [`- **Posture**: ${shot.production.characterPosture}`] : []),
            ...(shot.production.scaleAnchorNote ? [`- **Scale Anchor**: ${shot.production.scaleAnchorNote}`] : []),
            ...(shot.production.audioMode ? [`- **Audio Mode**: ${shot.production.audioMode}`] : []),
            ...(shot.production.pictureId ? [`- **Keyframe Asset**: media/${shot.production.pictureId}`] : []),
            ...(shot.production.videoId ? [`- **Video Asset**: media/${shot.production.videoId}`] : []),
            ...(shot.production.multiAnglePlan?.length
              ? [
                  "",
                  "## Multi-Angle Cut Plan",
                  ...shot.production.multiAnglePlan.map(
                    (seg) => `- [${seg.startSec}s–${seg.endSec}s] ${seg.cameraAngle ?? "auto"}: ${seg.action}`,
                  ),
                ]
              : []),
            ...(shot.dialogue.length
              ? [
                  "",
                  "## Dialogue",
                  ...shot.dialogue.map(
                    (d) => `- [${(d.startMs / 1000).toFixed(1)}s–${(d.endMs / 1000).toFixed(1)}s] **${d.speaker}** (${d.spokenLanguage}): "${d.text}"`,
                  ),
                ]
              : []),
            "",
            "## Copy-Paste Prompt",
            "```text",
            purePrompt,
            "```",
          ].join("\n");
          promptFiles.push(
            { path: `${folder}/s${scCode}-${shCode}-prompt.txt`, content: Buffer.from(`${purePrompt}\n`, "utf8") },
            { path: `${folder}/s${scCode}-${shCode}-guide.md`, content: Buffer.from(`${guideLines}\n`, "utf8") },
          );
          addedShotFiles += 2;
        }
      }
    }

    const [relationships, connections, slots] = await Promise.all([
      db.select().from(characterRelationships).where(eq(characterRelationships.universeId, universe.id)),
      db.select().from(locationConnections).where(eq(locationConnections.universeId, universe.id)),
      charVers.length ? db.select().from(characterReferenceSlots).where(inArray(characterReferenceSlots.versionId, charVers.map((version) => version.id))) : [],
    ]);
    const project = {
        schemaVersion: 2,
        universe: {
          id: universe.id,
          name: universe.name,
          description: universe.description,
          genre: universe.genre,
          projectLanguage: universe.projectLanguage,
          creativeConfig: universe.creativeConfig,
          coverAssetId: universe.coverAssetId,
          sourceTemplateOrigin: universe.sourceTemplateOrigin,
          sourceTemplateId: universe.sourceTemplateId,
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
        relationships, connections, slots,
    };
    const references = portableAssetReferences(project);
    const availableIds = new Set(assetRows.map((asset) => asset.id));
    for (const asset of assetRows) {
      if (asset.parentAssetId) {
        const paths = references.get(asset.parentAssetId) ?? [];
        paths.push(`media (${asset.title || asset.id}).parentAssetId`);
        references.set(asset.parentAssetId, paths);
      }
    }
    for (const [assetId, paths] of references) {
      if (!availableIds.has(assetId)) omissions.push({ assetId, title: assetId, reason: "missing", references: paths });
    }
    // Reserve ZIP structural overhead conservatively; entries are stored without compression.
    const maxBytes = getImportPortableMaxBytes();
    const zipOverhead = (path: string) => 256 + 2 * Buffer.byteLength(path);
    const fixedBytes = promptFiles.reduce((sum, file) => sum + file.content.length + zipOverhead(file.path), 64 + zipOverhead("manifest.json"));
    const manifestForSelection = () => ({
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      complete: omissions.length === 0,
      omissions: omissions.map((item) => ({ ...item, references: references.get(item.assetId) ?? item.references })),
      project,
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
        archived: Boolean(asset.archivedAt),
        renderSource: asset.renderSource,
        parentAssetId: asset.parentAssetId,
        originPrompt: asset.originPrompt,
        originProvider: asset.originProvider,
        path: archivePath,
      })),
    });
    while (stagedAssets.length && stagedAssets.length + promptFiles.length + 1 > PORTABLE_MAX_ENTRIES) {
      omit(stagedAssets.pop()!.asset, "limit");
    }
    let mediaBytes = stagedAssets.reduce((sum, item) => sum + item.asset.bytes + zipOverhead(item.archivePath), 0);
    while (true) {
      manifestBuffer = Buffer.from(JSON.stringify(manifestForSelection()), "utf8");
      if (stagedAssets.length + promptFiles.length + 1 <= PORTABLE_MAX_ENTRIES
        && fixedBytes + mediaBytes + manifestBuffer.length <= maxBytes) break;
      const removed = stagedAssets.pop();
      if (!removed) throw new ApiError(413, "PORTABLE_METADATA_TOO_LARGE", "errors.validation");
      mediaBytes -= removed.asset.bytes + zipOverhead(removed.archivePath);
      omit(removed.asset, "limit");
    }
    for (const item of omissions) item.references = references.get(item.assetId) ?? item.references;
    const checkedManifest = portableManifestSchema.safeParse(JSON.parse(manifestBuffer.toString("utf8")) as unknown);
    if (!checkedManifest.success) {
      throw new ApiError(400, "INVALID_MANIFEST", "errors.validation");
    }
  } else if (specAssetIds.length && stagedAssets.length !== specAssetIds.length) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }
  const partialKey = createHash("sha256").update(JSON.stringify({
    files: stagedAssets.map(({ asset }) => [asset.id, asset.sha256, asset.bytes]),
    omissions: omissions.slice().sort((a, b) => a.assetId.localeCompare(b.assetId)).map((item) => ({ ...item, references: item.references.slice().sort() })),
  })).digest("hex");
  return { universe, stagedAssets, manifestBuffer, promptFiles, omissions, partialKey };
}

export async function previewPortableExport(db: Database, ownerId: string, universeId: string) {
  const [universe] = await db.select({ id: universes.id }).from(universes).where(and(
    eq(universes.id, universeId), isNull(universes.deletedAt), universeAccessCondition(ownerId),
  ));
  if (!universe) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const { omissions, partialKey, stagedAssets } = await prepareUniverseExport(db, {
    universeId, kind: "portable_pack", spec: {},
  });
  return { omissions, partialKey, includedAssets: stagedAssets.length };
}

export async function buildUniverseExportArchive(db: Database, job: Pick<typeof exportJobs.$inferSelect, "universeId" | "kind" | "spec">, scratchPath: string) {
  const { universe, stagedAssets, manifestBuffer, promptFiles, omissions, partialKey } = await prepareUniverseExport(db, job);
  if (omissions.length && job.spec.partialKey !== partialKey) {
    throw new ApiError(409, "PORTABLE_PARTIAL_REQUIRED", "errors.validation");
  }
  const storage = getAssetStorage();
  const { bytes, sha256 } = await writeZipToScratch((zip) => {
    if (manifestBuffer) {
      zip.addBuffer(manifestBuffer, "manifest.json", { compress: false });
    }
    for (const file of promptFiles) {
      zip.addBuffer(file.content, file.path, { compress: false });
    }
    for (const item of stagedAssets) {
      zip.addReadStreamLazy(item.archivePath, { compress: false, size: item.asset.bytes }, (callback) => {
        void storage
          .get(item.objectKey)
          .then((stream) => {
            if (job.kind !== "portable_pack" || !item.asset.sha256) {
              callback(null, stream);
              return;
            }
            // Stream-verify SHA-256 on the fly instead of loading the entire ZIP into RAM.
            const verifier = createHash("sha256");
            const expectedHash = item.asset.sha256;
            const checkStream = new Transform({
              transform(chunk: Buffer, _enc, done) {
                verifier.update(chunk);
                done(null, chunk);
              },
              flush(done) {
                const actualHash = verifier.digest("hex");
                if (actualHash !== expectedHash) {
                  done(new Error("Export media checksum mismatch."));
                } else {
                  done();
                }
              },
            });
            stream.on("error", (err) => checkStream.destroy(err));
            callback(null, stream.pipe(checkStream));
          })
          .catch((error: unknown) => {
            callback(error instanceof Error ? error : new Error("Failed reading stored media."), new PassThrough());
          });
      });
    }
  }, scratchPath);

  if (job.kind === "portable_pack" && bytes > getImportPortableMaxBytes()) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
  }
  const slug = safeFileName(universe.name, "project");
  const fileName = job.kind === "portable_pack" ? `${slug}-portable${omissions.length ? "-partial" : ""}.zip` : `${slug}-assets.zip`;
  return { bytes, sha256, fileName, omissions };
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
    // Re-verify collaborator access & universe survival before generating non-account archives.
    if (claim.kind !== "account_export" && claim.universeId) {
      const [accessible] = await db
        .select({ id: universes.id })
        .from(universes)
        .where(and(eq(universes.id, claim.universeId), isNull(universes.deletedAt), universeAccessCondition(claim.ownerUserId)))
        .limit(1);
      if (!accessible) {
        await db
          .update(exportJobs)
          .set({ status: "EXPIRED", storageKey: null, errorCode: "ACCESS_REVOKED", attemptToken: null, updatedAt: new Date() })
          .where(and(eq(exportJobs.id, claim.id), eq(exportJobs.attemptToken, claim.attemptToken!)));
        return true;
      }
    }

    const built = claim.kind === "account_export"
      ? await buildAccountExportArchive(db, claim.ownerUserId, scratchPath)
      : await buildUniverseExportArchive(db, claim, scratchPath);

    const storageKey = exportArchiveObjectKey(claim.ownerUserId, claim.id);
    await getAssetStorage().putFile(storageKey, scratchPath, built.bytes, built.sha256, "application/zip");

    const finishedAt = new Date();
    const [updated] = await db
      .update(exportJobs)
      .set({
        status: "COMPLETED",
        storageKey,
        spec: { ...claim.spec, omissions: "omissions" in built ? built.omissions : [] },
        fileName: built.fileName,
        bytes: built.bytes,
        sha256: built.sha256,
        attemptToken: null,
        errorCode: null,
        completedAt: finishedAt,
        expiresAt: new Date(finishedAt.getTime() + EXPORT_TTL_MS),
        updatedAt: finishedAt,
      })
      .where(and(eq(exportJobs.id, claim.id), eq(exportJobs.attemptToken, claim.attemptToken!)))
      .returning({ id: exportJobs.id });

    if (!updated) {
      await getAssetStorage().delete(storageKey).catch(() => undefined);
      log.warn("Discarded orphaned export archive after concurrent expiry or reclaim", { jobId: claim.id });
      return true;
    }

    log.info("Export job completed", {
      jobId: claim.id,
      kind: claim.kind,
      bytes: built.bytes,
      backend: getStorageBackend(),
    });
  } catch (error) {
    const failedAt = new Date();
    const retryable = !(error instanceof ApiError) && claim.attempts < MAX_ATTEMPTS;
    await db
      .update(exportJobs)
      .set({
        status: retryable ? "QUEUED" : "FAILED",
        errorCode: retryable ? null : error instanceof ApiError ? error.code : "EXPORT_FAILED",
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
  if (job.kind !== "account_export" && job.universeId) {
    const [accessible] = await db
      .select({ id: universes.id })
      .from(universes)
      .where(and(eq(universes.id, job.universeId), isNull(universes.deletedAt), universeAccessCondition(ownerId)))
      .limit(1);
    if (!accessible) {
      throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
    }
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

  if (shouldUseLocalAccelRedirect()) {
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
