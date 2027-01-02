import "server-only";
import { verifyPassword } from "better-auth/crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  account,
  accountBans,
  auditLogs,
  billingReviews,
  creatorProfiles,
  exportJobs,
  generationJobs,
  communityTemplateListings,
  communityTemplateUnlocks,
  mcpTokens,
  mockSubscriptions,
  organizationMembers,
  organizations,
  plans,
  portfolioEntries,
  projectTemplates,
  renderJobs,
  session,
  storedImages,
  universeMembers,
  universes,
  user,
  verification,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { purgeBetterAuthUserSessions } from "@/lib/auth/better-auth-storage";
import { invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { createLogger } from "@/lib/logger";
import { removeTemplateStorage, removeUserAllStorage } from "@/modules/asset/storage";
import { dodoClient } from "@/modules/billing/dodo-provider";
import { enqueueExportJob } from "@/modules/export/jobs";
import { releaseGeneration } from "@/modules/generation/service";

const log = createLogger("account-privacy");

export const deleteAccountInput = z.strictObject({
  confirmationText: z.literal("DELETE MY ACCOUNT"),
  password: z.string().min(1).max(200).optional(),
  acknowledgeSubscriptionCancellation: z.boolean().optional(),
});

export async function requestAccountDataExport(ownerId: string, idempotencyKey: string) {
  const db = getDatabase();
  const job = await enqueueExportJob(db, ownerId, {
    kind: "account_export",
    idempotencyKey,
  });
  await db.insert(auditLogs).values({
    actorUserId: ownerId,
    action: "account.export_requested",
    entityType: "export_job",
    entityId: job.id,
    details: { kind: "account_export" },
  });
  return job;
}

export async function deleteUserAccount(
  ownerId: string,
  input: z.infer<typeof deleteAccountInput>,
) {
  const db = getDatabase();
  const now = new Date();

  // Step 1: Verify user, re-authenticate password if credential account, block open reviews & admins.
  const [accountRow] = await db
    .select({
      id: user.id,
      email: user.email,
      role: user.role,
      deletedAt: user.deletedAt,
    })
    .from(user)
    .where(eq(user.id, ownerId))
    .limit(1);

  if (!accountRow || accountRow.deletedAt) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }
  if (accountRow.role === "admin") {
    throw new ApiError(403, "ADMIN_SELF_DELETE_BLOCKED", "errors.forbidden");
  }

  const [credential] = await db
    .select({ password: account.password })
    .from(account)
    .where(and(eq(account.userId, ownerId), eq(account.providerId, "credential")))
    .limit(1);

  if (credential?.password) {
    if (!input.password) {
      throw new ApiError(401, "REAUTH_REQUIRED", "errors.reauthRequired");
    }
    const valid = await verifyPassword({ hash: credential.password, password: input.password });
    if (!valid) {
      throw new ApiError(401, "INVALID_PASSWORD", "errors.invalidPassword");
    }
  } else {
    // OAuth-only account: enforce fresh session authentication within last 30 minutes if sessions exist.
    const [latestSession] = await db
      .select({ createdAt: session.createdAt })
      .from(session)
      .where(eq(session.userId, ownerId))
      .orderBy(desc(session.createdAt))
      .limit(1);
    if (latestSession && now.getTime() - latestSession.createdAt.getTime() > 30 * 60_000) {
      throw new ApiError(401, "REAUTH_REQUIRED", "errors.reauthRequired");
    }
  }

  const [openReview] = await db
    .select({ id: billingReviews.id })
    .from(billingReviews)
    .where(and(eq(billingReviews.ownerUserId, ownerId), isNull(billingReviews.resolvedAt)))
    .limit(1);
  if (openReview) {
    throw new ApiError(409, "BILLING_REVIEW_OPEN", "errors.billingReview");
  }

  // Step 2: Best-effort cancel any active Dodo subscriptions before scrubbing DB state.
  const activeSubs = await db
    .select({
      paymentMode: mockSubscriptions.paymentMode,
      providerSubscriptionId: mockSubscriptions.providerSubscriptionId,
      endedAt: mockSubscriptions.endedAt,
      cancelAtPeriodEnd: mockSubscriptions.cancelAtPeriodEnd,
      planCode: plans.code,
    })
    .from(mockSubscriptions)
    .innerJoin(plans, eq(plans.id, mockSubscriptions.planId))
    .where(and(eq(mockSubscriptions.ownerUserId, ownerId), isNull(mockSubscriptions.endedAt)));

  const hasActivePaidSubscription = activeSubs.some(
    (sub) => sub.planCode !== "explorer" && !sub.cancelAtPeriodEnd,
  );
  if (hasActivePaidSubscription && input.acknowledgeSubscriptionCancellation !== true) {
    throw new ApiError(409, "SUBSCRIPTION_CANCELLATION_ACK_REQUIRED", "errors.conflict");
  }

  const currentPayMode = getPaymentProviderMode();
  const failedRemoteCancels: Array<{ subscriptionId: string; paymentMode: "test" | "live"; error: string }> = [];
  for (const sub of activeSubs) {
    if (
      sub.providerSubscriptionId
      && !sub.cancelAtPeriodEnd
      && paymentAvailable()
      && (sub.paymentMode === "test" || sub.paymentMode === "live")
      && sub.paymentMode === currentPayMode
    ) {
      try {
        await dodoClient(sub.paymentMode).subscriptions.update(sub.providerSubscriptionId, {
          cancel_at_next_billing_date: true,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
        failedRemoteCancels.push({
          subscriptionId: sub.providerSubscriptionId,
          paymentMode: sub.paymentMode,
          error: message,
        });
        log.warn("Could not schedule remote Dodo subscription cancel during account deletion", {
          ownerId,
          subscriptionId: sub.providerSubscriptionId,
          error: message,
        });
      }
    }
  }

  // Step 3: Transactional DB scrub preserving append-only ledger, intents, audit logs, and buyer-purchased templateLibrary templates.
  const cleanupInfo = await db.transaction(async (tx) => {
    const [existingProfile] = await tx
      .select({ id: creatorProfiles.id, slug: creatorProfiles.slug })
      .from(creatorProfiles)
      .where(eq(creatorProfiles.ownerUserId, ownerId))
      .limit(1);
    const entrySlugs = existingProfile
      ? (
          await tx
            .select({ slug: portfolioEntries.slug })
            .from(portfolioEntries)
            .where(eq(portfolioEntries.profileId, existingProfile.id))
        ).map((e) => e.slug)
      : [];

    const ownedTemplates = await tx
      .select({ id: projectTemplates.id })
      .from(projectTemplates)
      .where(and(eq(projectTemplates.ownerUserId, ownerId), eq(projectTemplates.scope, "personal")))
      .for("update");
    const personalTemplateIds = ownedTemplates.map((t) => t.id);

    // Lock seller's templateLibrary listings FOR UPDATE so no concurrent purchase can commit before delete/unpublish.
    let hadListings = false;
    if (personalTemplateIds.length > 0) {
      const lockedListings = await tx
        .select({ id: communityTemplateListings.id })
        .from(communityTemplateListings)
        .where(inArray(communityTemplateListings.templateId, personalTemplateIds))
        .for("update");
      hadListings = lockedListings.length > 0;
    }
    const purchasedTemplateIds = personalTemplateIds.length > 0
      ? new Set(
          (
            await tx
              .selectDistinct({ templateId: communityTemplateListings.templateId })
              .from(communityTemplateUnlocks)
              .innerJoin(communityTemplateListings, eq(communityTemplateListings.id, communityTemplateUnlocks.listingId))
              .where(inArray(communityTemplateListings.templateId, personalTemplateIds))
          ).map((row) => row.templateId),
        )
      : new Set<string>();
    const removable = personalTemplateIds.filter((tplId) => !purchasedTemplateIds.has(tplId));
    const preserved = personalTemplateIds.filter((tplId) => purchasedTemplateIds.has(tplId));

    const activeGenJobs = await tx
      .select({ id: generationJobs.id })
      .from(generationJobs)
      .where(
        and(
          eq(generationJobs.ownerUserId, ownerId),
          inArray(generationJobs.status, ["QUEUED", "PROCESSING", "SAVING"]),
        ),
      );
    for (const job of activeGenJobs) {
      await releaseGeneration(tx, ownerId, job.id, "CANCELLED", now, "ACCOUNT_DELETED");
    }

    const cancelledRenders = await tx
      .update(renderJobs)
      .set({ status: "FAILED", errorCode: "ACCOUNT_DELETED", updatedAt: now })
      .where(and(eq(renderJobs.ownerUserId, ownerId), inArray(renderJobs.status, ["QUEUED", "PROCESSING"])))
      .returning({ outputAssetId: renderJobs.outputAssetId });
    if (cancelledRenders.length > 0) {
      await tx
        .update(storedImages)
        .set({ bytes: 1 })
        .where(
          and(
            inArray(storedImages.id, cancelledRenders.map((r) => r.outputAssetId)),
            isNull(storedImages.readyAt),
          ),
        );
    }

    await tx
      .update(exportJobs)
      .set({ status: "EXPIRED", storageKey: null, updatedAt: now })
      .where(eq(exportJobs.ownerUserId, ownerId));

    await tx
      .update(mockSubscriptions)
      .set({ cancelAtPeriodEnd: true, updatedAt: now })
      .where(and(eq(mockSubscriptions.ownerUserId, ownerId), isNull(mockSubscriptions.endedAt)));

    if (failedRemoteCancels.length > 0) {
      await tx.insert(billingReviews).values(
        failedRemoteCancels.map((fc) => ({
          ownerUserId: ownerId,
          providerPaymentId: fc.subscriptionId.slice(0, 80),
          paymentMode: fc.paymentMode,
          reasonCode: "ACCOUNT_DELETE_CANCEL_FAILED",
        })),
      ).onConflictDoNothing();
    }

    await tx
      .update(universes)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)));

    if (preserved.length > 0) {
      await tx
        .update(communityTemplateListings)
        .set({ status: "UNPUBLISHED", updatedAt: now })
        .where(inArray(communityTemplateListings.templateId, preserved));
      // Keep scope='personal' and ownerUserId referencing the anonymized "Deleted User" row
      // to satisfy project_templates_scope_owner_check without leaking paid templates into Admin Global Templates.
      await tx
        .update(projectTemplates)
        .set({ published: false, updatedAt: now })
        .where(inArray(projectTemplates.id, preserved));
    }
    if (removable.length > 0) {
      await tx
        .delete(projectTemplates)
        .where(and(eq(projectTemplates.ownerUserId, ownerId), inArray(projectTemplates.id, removable)));
    }
    await tx.delete(creatorProfiles).where(eq(creatorProfiles.ownerUserId, ownerId));
    await tx.delete(mcpTokens).where(eq(mcpTokens.userId, ownerId));
    await tx.delete(universeMembers).where(eq(universeMembers.userId, ownerId));
    await tx.delete(organizationMembers).where(eq(organizationMembers.userId, ownerId));
    await tx.delete(organizations).where(eq(organizations.ownerUserId, ownerId));
    const deletedSessions = await tx
      .select({ token: session.token })
      .from(session)
      .where(eq(session.userId, ownerId));
    await tx.delete(session).where(eq(session.userId, ownerId));
    await tx.delete(account).where(eq(account.userId, ownerId));
    await tx.delete(verification).where(eq(verification.identifier, accountRow.email));

    await tx
      .update(user)
      .set({
        name: "Deleted User",
        email: `deleted-${ownerId}@deleted.kisalora.invalid`,
        emailVerified: false,
        image: null,
        deletedAt: now,
        updatedAt: now,
      })
      .where(eq(user.id, ownerId));

    // Free-text ban and appeal records can contain personal information. The
    // audit log retains the moderation actions after these records are removed.
    await tx.delete(accountBans).where(eq(accountBans.userId, ownerId));

    await tx.insert(auditLogs).values({
      actorUserId: ownerId,
      action: "account.deleted",
      entityType: "user",
      entityId: ownerId,
      details: {
        anonymized: true,
        ...(failedRemoteCancels.length > 0
          ? { failedRemoteCancels: failedRemoteCancels.map((fc) => fc.subscriptionId).join(",") }
          : {}),
      },
    });

    return {
      removable,
      sessionTokens: deletedSessions.map((row) => row.token),
      profileSlug: existingProfile?.slug ?? null,
      entrySlugs,
      hadListings,
    };
  });

  // Step 4: Purge Redis cached Better Auth sessions, user media, export archives, and unpurchased personal template objects.
  await Promise.allSettled([
    purgeBetterAuthUserSessions(ownerId, { extraTokens: cleanupInfo.sessionTokens }),
    removeUserAllStorage(ownerId),
    ...cleanupInfo.removable.map((tplId) => removeTemplateStorage(tplId)),
  ]);

  // Step 5: Invalidate public portfolio & templateLibrary caches so deleted profiles/listings stop serving immediately.
  const tagsToInvalidate: string[] = [];
  if (cleanupInfo.profileSlug) {
    tagsToInvalidate.push(CacheTag.portfolioCreator(cleanupInfo.profileSlug));
    for (const entrySlug of cleanupInfo.entrySlugs) {
      tagsToInvalidate.push(CacheTag.portfolioEntry(cleanupInfo.profileSlug, entrySlug));
    }
  }
  if (cleanupInfo.hadListings) {
    tagsToInvalidate.push(CacheTag.templateLibrary);
  }
  if (tagsToInvalidate.length > 0) {
    await invalidateCacheTags(tagsToInvalidate, { revalidateNext: true }).catch(() => undefined);
  }

  log.info("Account deleted and anonymized", { ownerId });
  return { deleted: true };
}
