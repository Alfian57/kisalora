import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { TestInfo } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { eq, inArray, or } from "drizzle-orm";
import { connectDatabase } from "@/db/connect";
import {
  account,
  creditGrants,
  creditLedger,
  generationJobs,
  generationQuotes,
  mockSubscriptions,
  plans,
  portfolioEntries,
  creatorProfiles,
  renderJobs,
  storedImages,
  universes,
  user,
} from "@/db/schema";
import { emptyComposition } from "@/modules/timeline/composition";
import { tourIds, type UserTourState } from "@/modules/universe/tours";

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ??
  "postgresql://kisalora_test:kisalora-test-local@127.0.0.1:55432/kisalora_test";

export function projectLocale(info: Pick<TestInfo, "project">): "en" | "id" {
  return info.project.name.startsWith("id") ? "id" : "en";
}

export function isMobileProject(info: Pick<TestInfo, "project">): boolean {
  return info.project.name.includes("mobile");
}

const COMPLETED_TOURS: UserTourState = Object.fromEntries(
  tourIds.map((id) => [id, { status: "completed" as const, updatedAt: "2026-01-01T00:00:00.000Z" }]),
);

export function openTestDb() {
  return connectDatabase(4, TEST_DB_URL);
}

export async function createVerifiedUser({
  email = `e2e-${randomUUID()}@example.test`,
  password = "TestPassword123!",
  name = "E2E Creator",
  role = "user",
  locale = "en",
  mustChangePassword = false,
  skipWelcomeSample = false,
  freshOnboarding = false,
  tourState = COMPLETED_TOURS,
  grantCredits = 0,
  plan,
  oauthOnly = false,
}: {
  email?: string;
  password?: string;
  name?: string;
  role?: "user" | "admin";
  locale?: "en" | "id";
  mustChangePassword?: boolean;
  skipWelcomeSample?: boolean;
  freshOnboarding?: boolean;
  tourState?: UserTourState;
  grantCredits?: number;
  plan?: "starter" | "creator" | "studio";
  oauthOnly?: boolean;
} = {}) {
  const { db, pool } = openTestDb();
  try {
    const [created] = await db
      .insert(user)
      .values({
        name,
        email,
        role,
        locale,
        emailVerified: true,
        mustChangePassword,
        sampleProjectSeededAt: skipWelcomeSample ? new Date() : null,
        tourState,
      })
      .returning();

    if (oauthOnly) {
      await db.insert(account).values({
        accountId: `google-${randomUUID()}`,
        providerId: "google",
        userId: created!.id,
      });
    } else {
      await db.insert(account).values({
        accountId: created!.id,
        providerId: "credential",
        userId: created!.id,
        password: await hashPassword(password),
      });
    }

    if (plan) {
      const [planRow] = await db.select({ id: plans.id }).from(plans).where(eq(plans.code, plan)).limit(1);
      if (planRow) {
        await db.insert(mockSubscriptions).values({
          ownerUserId: created!.id,
          planId: planRow.id,
          paymentMode: "mock",
          billingInterval: "month",
          periodStart: new Date(Date.now() - 60_000),
          periodEnd: new Date(Date.now() + 30 * 86_400_000),
        });
      }
    }

    if (grantCredits > 0) {
      const [grant] = await db
        .insert(creditGrants)
        .values({
          ownerUserId: created!.id,
          mode: "mock",
          source: "WELCOME",
          totalCredits: grantCredits,
          sourceEvent: `e2e-grant:${created!.id}:${randomUUID()}`,
        })
        .returning({ id: creditGrants.id });
      await db.insert(creditLedger).values({
        grantId: grant!.id,
        ownerUserId: created!.id,
        type: "GRANT",
        availableDelta: grantCredits,
        reservedDelta: 0,
        eventKey: `e2e-ledger:${grant!.id}`,
      });
    }

    if (!freshOnboarding && !skipWelcomeSample && role === "user" && !mustChangePassword) {
      const { seedWelcomeSampleProject } = await import("@/modules/universe/sample-seed");
      await seedWelcomeSampleProject(db, created.id, locale);
    }
    return { id: created!.id, email, password, name, role, locale };
  } finally {
    await pool.end();
  }
}

export async function createVerifiedAdmin(options: Omit<Parameters<typeof createVerifiedUser>[0], "role"> = {}) {
  return createVerifiedUser({ name: "E2E Admin", ...options, role: "admin" });
}

export async function seedBulkAccounts(count: number, prefix: string) {
  const { db, pool } = openTestDb();
  const ids: string[] = [];
  try {
    const baseTime = new Date("2026-05-01T10:00:00.000Z");
    const rows = await db
      .insert(user)
      .values(
        Array.from({ length: count }, (_, idx) => ({
          name: `${prefix} User ${String(idx).padStart(2, "0")}`,
          email: `${prefix.toLowerCase()}-${String(idx).padStart(2, "0")}-${randomUUID().slice(0, 6)}@example.test`,
          role: "user" as const,
          emailVerified: idx % 2 === 0,
          createdAt: idx < 5 ? baseTime : new Date(baseTime.getTime() - idx * 60_000),
        })),
      )
      .returning({ id: user.id });
    for (const r of rows) ids.push(r.id);
    return ids;
  } finally {
    await pool.end();
  }
}

export async function seedBulkJobsAndRenders(ownerId: string, universeId: string, count = 22) {
  const { db, pool } = openTestDb();
  try {
    const shared = new Date("2026-06-15T12:00:00.000Z");
    for (let i = 0; i < count; i += 1) {
      await db.insert(generationQuotes).values({
        ownerUserId: ownerId,
        universeId,
        kind: "image",
        modelCode: "image-draft",
        modelVersion: 1,
        credits: 4,
        prompt: `E2E Prompt ${i}`,
        parameters: { prompt: `E2E Prompt ${i}` },
        estimatedStorageBytes: 100_000,
        expiresAt: new Date(shared.getTime() + 600_000),
      }).returning({ id: generationQuotes.id }).then(async ([quote]) => {
        await db.insert(generationJobs).values({
          ownerUserId: ownerId,
          universeId,
          quoteId: quote!.id,
          idempotencyKey: `e2e-gen-${i}-${randomUUID()}`,
          status: i === 0 ? "QUEUED" : i === 1 ? "PROCESSING" : "COMPLETED",
          createdAt: i < 2 ? shared : new Date(shared.getTime() - i * 1_000),
        });
      });
      const [asset] = await db.insert(storedImages).values({
        ownerUserId: ownerId,
        universeId,
        assetType: "video",
        originalName: i === 0 ? null : `e2e-render-${i}.mp4`,
        mime: "video/mp4",
        bytes: 1024,
        sha256: i === 0 ? null : "a".repeat(64),
        width: i === 0 ? null : 1280,
        height: i === 0 ? null : 720,
        durationMs: i === 0 ? null : 1000,
        readyAt: i === 0 ? null : shared,
      }).returning({ id: storedImages.id });
      await db.insert(renderJobs).values({
        ownerUserId: ownerId,
        universeId,
        outputAssetId: asset!.id,
        idempotencyKey: `e2e-rnd-${i}-${randomUUID()}`,
        status: i === 0 ? "FAILED" : "COMPLETED",
        errorCode: i === 0 ? "RENDER_FAILED" : null,
        manifest: {
          schemaVersion: 2,
          storyId: randomUUID(),
          revision: 1,
          range: { startMs: 0, endMs: 1000 },
          width: 1280,
          height: 720,
          durationMs: 1000,
          composition: emptyComposition(),
        },
        createdAt: i < 2 ? shared : new Date(shared.getTime() - i * 1_000),
      });
    }
  } finally {
    await pool.end();
  }
}

export async function seedBulkPortfolioProjects(ownerId: string, slug: string, count = 24) {
  const { db, pool } = openTestDb();
  try {
    const [profile] = await db
      .insert(creatorProfiles)
      .values({ ownerUserId: ownerId, slug, displayName: `Creator ${slug}`, bio: "E2E portfolio bio", isPublic: false })
      .returning({ id: creatorProfiles.id });
    const rows = await db
      .insert(universes)
      .values(
        Array.from({ length: count }, (_, idx) => ({
          ownerUserId: ownerId,
          name: `Portfolio Project ${String(idx).padStart(2, "0")}`,
          projectLanguage: "en",
          genre: "Fantasy",
        })),
      )
      .returning({ id: universes.id, name: universes.name });
    await db.insert(portfolioEntries).values(
      rows.slice(0, 2).map((row, idx) => ({
        profileId: profile!.id,
        universeId: row.id,
        slug: `${slug}-entry-${idx}`,
        title: `Public Entry ${idx}`,
        preview: `Safe public preview ${idx}`,
        published: idx === 0,
      })),
    );
    return { profileId: profile!.id, universeIds: rows.map((r) => r.id) };
  } finally {
    await pool.end();
  }
}

export async function getPlanIdByCode(code: "explorer" | "starter" | "creator" | "studio") {
  const { db, pool } = openTestDb();
  try {
    const [row] = await db.select({ id: plans.id }).from(plans).where(eq(plans.code, code)).limit(1);
    return row?.id ?? null;
  } finally {
    await pool.end();
  }
}

export async function deleteFixtureUsers(ids: string[]) {
  const valid = ids.filter(Boolean);
  if (!valid.length) return;
  const { db, pool } = openTestDb();
  try {
    // Delete non-cascading disposable E2E ledger/project rows in dependency order before deleting users.
    // Retry cleanly once if an in-flight Studio onboarding request inserted a sample universe concurrently.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await db.transaction(async (tx) => {
          const {
            billingReviews,
            characterHistory,
            characterReferenceSlots,
            characterRelationships,
            characters,
            characterVersions,
            checkoutIntents,
            creditAllocations,
            creditReservations,
            dialogueLines,
            entityHistory,
            generationOutbox,
            locationConnections,
            locations,
            locationVersions,
            mockPaymentEvents,
            mockSubscriptions: subsTable,
            portfolioEntries,
            referralCodes,
            referralMilestones,
            referrals,
            scenes,
            shots,
            stories,
            storyAcknowledgments,
            storyTimelines,
            timelineCheckpoints,
            universeInvitations,
            universeMembers,
            voucherRedemptions,
            worldRecords,
            worldRecordVersions,
          } = await import("@/db/schema");
          // Lock target users so concurrent onboarding/requests serialize cleanly
          await tx.select({ id: user.id }).from(user).where(inArray(user.id, valid)).for("update");

          const ledgerUsers = new Set(
            (await tx.select({ ownerUserId: creditLedger.ownerUserId }).from(creditLedger)
              .where(inArray(creditLedger.ownerUserId, valid))).map((row) => row.ownerUserId),
          );
          const deletableIds = valid.filter((id) => !ledgerUsers.has(id));
          const userJobRows = deletableIds.length ? await tx.select({ id: generationJobs.id }).from(generationJobs)
            .where(inArray(generationJobs.ownerUserId, deletableIds)) : [];
          const jobIds = userJobRows.map((row) => row.id);
          if (jobIds.length) {
            await tx.update(storedImages).set({ generationJobId: null }).where(inArray(storedImages.generationJobId, jobIds));
            await tx.delete(creditAllocations).where(inArray(creditAllocations.jobId, jobIds));
            await tx.delete(creditReservations).where(inArray(creditReservations.jobId, jobIds));
            await tx.delete(generationOutbox).where(inArray(generationOutbox.jobId, jobIds));
            await tx.delete(generationJobs).where(inArray(generationJobs.id, jobIds));
          }
          if (deletableIds.length) {
            const ownedUniverseRows = await tx
              .select({ id: universes.id })
              .from(universes)
              .where(inArray(universes.ownerUserId, deletableIds));
            const universeIds = ownedUniverseRows.map((r) => r.id);

            await tx.delete(referralMilestones).where(inArray(referralMilestones.referrerUserId, deletableIds));
            await tx.delete(referrals).where(
              or(inArray(referrals.referrerUserId, deletableIds), inArray(referrals.refereeUserId, deletableIds)),
            );
            await tx.delete(referralCodes).where(inArray(referralCodes.userId, deletableIds));
            await tx.delete(renderJobs).where(inArray(renderJobs.ownerUserId, deletableIds));
            await tx.delete(generationQuotes).where(inArray(generationQuotes.ownerUserId, deletableIds));
            await tx.delete(storyAcknowledgments).where(inArray(storyAcknowledgments.ownerId, deletableIds));
            await tx.delete(storyTimelines).where(inArray(storyTimelines.updatedBy, deletableIds));
            await tx.delete(timelineCheckpoints).where(inArray(timelineCheckpoints.createdBy, deletableIds));
            await tx.delete(universeMembers).where(inArray(universeMembers.invitedBy, deletableIds));
            await tx.delete(universeInvitations).where(inArray(universeInvitations.invitedBy, deletableIds));

            if (universeIds.length) {
              await tx.delete(entityHistory).where(inArray(entityHistory.universeId, universeIds));
              await tx.delete(universeMembers).where(inArray(universeMembers.universeId, universeIds));
              await tx.delete(universeInvitations).where(inArray(universeInvitations.universeId, universeIds));
              await tx.delete(portfolioEntries).where(inArray(portfolioEntries.universeId, universeIds));
              await tx.delete(renderJobs).where(inArray(renderJobs.universeId, universeIds));
              await tx.delete(generationQuotes).where(inArray(generationQuotes.universeId, universeIds));

              const storyIds = (await tx.select({ id: stories.id }).from(stories).where(inArray(stories.universeId, universeIds))).map((r) => r.id);
              if (storyIds.length) {
                const sceneIds = (await tx.select({ id: scenes.id }).from(scenes).where(inArray(scenes.storyId, storyIds))).map((r) => r.id);
                if (sceneIds.length) {
                  const shotIds = (await tx.select({ id: shots.id }).from(shots).where(inArray(shots.sceneId, sceneIds))).map((r) => r.id);
                  if (shotIds.length) {
                    await tx.delete(storyAcknowledgments).where(inArray(storyAcknowledgments.shotId, shotIds));
                    await tx.delete(dialogueLines).where(inArray(dialogueLines.shotId, shotIds));
                    await tx.delete(shots).where(inArray(shots.id, shotIds));
                  }
                  await tx.delete(scenes).where(inArray(scenes.id, sceneIds));
                }
                await tx.delete(storyTimelines).where(inArray(storyTimelines.storyId, storyIds));
                await tx.delete(timelineCheckpoints).where(inArray(timelineCheckpoints.storyId, storyIds));
                await tx.delete(stories).where(inArray(stories.id, storyIds));
              }

              await tx.delete(characterRelationships).where(inArray(characterRelationships.universeId, universeIds));
              const charIds = (await tx.select({ id: characters.id }).from(characters).where(inArray(characters.universeId, universeIds))).map((r) => r.id);
              if (charIds.length) {
                await tx.delete(characterHistory).where(inArray(characterHistory.characterId, charIds));
                const verIds = (await tx.select({ id: characterVersions.id }).from(characterVersions).where(inArray(characterVersions.characterId, charIds))).map((r) => r.id);
                if (verIds.length) {
                  await tx.delete(characterReferenceSlots).where(inArray(characterReferenceSlots.versionId, verIds));
                  await tx.delete(characterVersions).where(inArray(characterVersions.id, verIds));
                }
                await tx.delete(characters).where(inArray(characters.id, charIds));
              }

              await tx.delete(locationConnections).where(inArray(locationConnections.universeId, universeIds));
              const locIds = (await tx.select({ id: locations.id }).from(locations).where(inArray(locations.universeId, universeIds))).map((r) => r.id);
              if (locIds.length) {
                await tx.delete(locationVersions).where(inArray(locationVersions.locationId, locIds));
                await tx.delete(locations).where(inArray(locations.id, locIds));
              }

              const recIds = (await tx.select({ id: worldRecords.id }).from(worldRecords).where(inArray(worldRecords.universeId, universeIds))).map((r) => r.id);
              if (recIds.length) {
                await tx.delete(worldRecordVersions).where(inArray(worldRecordVersions.recordId, recIds));
                await tx.delete(worldRecords).where(inArray(worldRecords.id, recIds));
              }

              await tx.update(storedImages).set({ parentAssetId: null }).where(inArray(storedImages.universeId, universeIds));
              await tx.delete(storedImages).where(inArray(storedImages.universeId, universeIds));
              await tx.delete(universes).where(inArray(universes.id, universeIds));
            }

            await tx.delete(subsTable).where(inArray(subsTable.ownerUserId, deletableIds));
            await tx.delete(mockPaymentEvents).where(inArray(mockPaymentEvents.ownerUserId, deletableIds));
            await tx.delete(billingReviews).where(inArray(billingReviews.ownerUserId, deletableIds));
            await tx.delete(voucherRedemptions).where(inArray(voucherRedemptions.ownerUserId, deletableIds));
            await tx.delete(checkoutIntents).where(inArray(checkoutIntents.ownerUserId, deletableIds));
            await tx.delete(creditGrants).where(inArray(creditGrants.ownerUserId, deletableIds));
            await tx.delete(user).where(inArray(user.id, deletableIds));
          }
        });
        break;
      } catch (err) {
        if (attempt === 2) throw err;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  } finally {
    await pool.end();
  }
  const storageRoot = process.env.STORAGE_ROOT || join(process.cwd(), ".local", "test-storage");
  for (const id of valid) {
    await rm(join(storageRoot, "users", id), { recursive: true, force: true });
  }
}
