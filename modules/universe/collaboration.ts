import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, count, eq, gt, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { universeInvitations, universeMembers, universes, user } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { getActiveAccountBan } from "@/modules/account/moderation";
import { userAvatarUrl } from "@/modules/asset/avatar";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { getUniverse } from "./service";

const inviteInput = z.strictObject({
  email: z.string().trim().email().max(320).transform((value) => value.toLowerCase()),
  role: z.enum(["editor", "reviewer"]),
});

function notFound() {
  return new ApiError(404, "NOT_FOUND", "errors.notFound");
}

function tokenDigest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function uniqueViolation(error: unknown) {
  let current = error;
  for (let depth = 0; depth < 3; depth += 1) {
    if (!current || typeof current !== "object") return false;
    if ("code" in current && current.code === "23505") return true;
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
}

export async function listCollaborators(ownerId: string, universeId: string) {
  const project = await getUniverse(ownerId, universeId);
  if (project.ownerUserId !== ownerId) throw notFound();
  const db = getDatabase();
  const [owner, members, invitations] = await Promise.all([
    db.select({ userId: user.id, name: user.name, image: user.image }).from(user).where(eq(user.id, ownerId)).limit(1),
    db.select({ userId: universeMembers.userId, name: user.name, image: user.image, role: universeMembers.role, joinedAt: universeMembers.joinedAt })
      .from(universeMembers).innerJoin(user, eq(user.id, universeMembers.userId))
      .where(eq(universeMembers.universeId, universeId)).orderBy(asc(universeMembers.joinedAt)),
    db.select({ id: universeInvitations.id, email: universeInvitations.email, role: universeInvitations.role,
      expiresAt: universeInvitations.expiresAt, createdAt: universeInvitations.createdAt })
      .from(universeInvitations).where(and(eq(universeInvitations.universeId, universeId),
        isNull(universeInvitations.acceptedAt), isNull(universeInvitations.revokedAt), gt(universeInvitations.expiresAt, new Date())))
      .orderBy(asc(universeInvitations.createdAt)),
  ]);
  const ownerRow = owner[0]!;
  return {
    owner: { userId: ownerRow.userId, name: ownerRow.name, avatarUrl: userAvatarUrl(ownerRow.userId, ownerRow.image) },
    members: members.map(({ image, ...m }) => ({ ...m, avatarUrl: userAvatarUrl(m.userId, image) })),
    invitations,
  };
}

export async function createInvitation(ownerId: string, universeId: string, value: unknown, locale: "en" | "id") {
  const input = inviteInput.parse(value);
  const project = await getUniverse(ownerId, universeId);
  if (project.ownerUserId !== ownerId) throw notFound();
  const [owner] = await getDatabase().select({ email: user.email }).from(user).where(eq(user.id, ownerId)).limit(1);
  if (!owner || input.email === owner.email.toLowerCase()) {
    throw new ApiError(409, "ALREADY_MEMBER", "collaboration.alreadyMember");
  }

  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  try {
    const result = await getDatabase().transaction(async (tx) => {
      await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update");
      const [projectState] = await tx.select({ ownerUserId: universes.ownerUserId, archivedAt: universes.archivedAt,
        deletedAt: universes.deletedAt }).from(universes).where(eq(universes.id, universeId)).for("update");
      if (!projectState || projectState.ownerUserId !== ownerId || projectState.archivedAt || projectState.deletedAt) throw notFound();
      const effectivePlan = await readEffectivePlan(tx, ownerId, now);
      const maxCollaborators = effectivePlan.limits.collaborators ?? 0;
      if (maxCollaborators <= 0) {
        throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
      }
      const [{ recent }] = await tx.select({ recent: count() }).from(universeInvitations).where(and(
        eq(universeInvitations.invitedBy, ownerId), gt(universeInvitations.createdAt, new Date(now.getTime() - 60 * 60_000)),
      ));
      if (recent >= 10) throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 3600);
      const [[{ memberCount }], [{ pendingInviteCount }]] = await Promise.all([
        tx.select({ memberCount: count() }).from(universeMembers).where(eq(universeMembers.universeId, universeId)),
        tx.select({ pendingInviteCount: count() }).from(universeInvitations).where(and(
          eq(universeInvitations.universeId, universeId),
          ne(universeInvitations.email, input.email),
          isNull(universeInvitations.acceptedAt),
          isNull(universeInvitations.revokedAt),
          gt(universeInvitations.expiresAt, now),
        )),
      ]);
      if (Number(memberCount) + Number(pendingInviteCount) >= maxCollaborators) {
        throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
      }
      const [invitee] = await tx.select({ id: user.id }).from(user).where(eq(user.email, input.email)).limit(1);
      if (invitee) {
        const [member] = await tx.select({ userId: universeMembers.userId }).from(universeMembers).where(and(
          eq(universeMembers.universeId, universeId), eq(universeMembers.userId, invitee.id),
        )).limit(1);
        if (member) throw new ApiError(409, "ALREADY_MEMBER", "collaboration.alreadyMember");
      }
      await tx.update(universeInvitations).set({ revokedAt: now }).where(and(
        eq(universeInvitations.universeId, universeId), eq(universeInvitations.email, input.email),
        isNull(universeInvitations.acceptedAt), isNull(universeInvitations.revokedAt),
      ));
      const [created] = await tx.insert(universeInvitations).values({
        universeId, email: input.email, role: input.role, tokenHash: tokenDigest(token), invitedBy: ownerId, expiresAt, createdAt: now,
      }).returning({ id: universeInvitations.id, email: universeInvitations.email, role: universeInvitations.role,
        expiresAt: universeInvitations.expiresAt, createdAt: universeInvitations.createdAt });
      return created!;
    });
    return { ...result, invitePath: `/${locale}/invitations/${token}` };
  } catch (error) {
    if (uniqueViolation(error)) throw new ApiError(409, "INVITATION_EXISTS", "collaboration.invitationExists");
    throw error;
  }
}

export async function revokeInvitation(ownerId: string, universeId: string, invitationId: string) {
  const project = await getUniverse(ownerId, universeId);
  if (project.ownerUserId !== ownerId) throw notFound();
  const [revoked] = await getDatabase().update(universeInvitations).set({ revokedAt: new Date() }).where(and(
    eq(universeInvitations.id, invitationId), eq(universeInvitations.universeId, universeId),
    isNull(universeInvitations.acceptedAt), isNull(universeInvitations.revokedAt),
  )).returning({ id: universeInvitations.id });
  if (!revoked) throw notFound();
  return { id: revoked.id, revoked: true };
}

export const updateCollaboratorRoleInput = z.strictObject({
  role: z.enum(["editor", "reviewer"]),
});

export async function updateCollaboratorRole(
  ownerId: string,
  universeId: string,
  memberId: string,
  value: unknown,
) {
  const input = updateCollaboratorRoleInput.parse(value);
  const project = await getUniverse(ownerId, universeId);
  if (project.ownerUserId !== ownerId || project.archivedAt || memberId === ownerId) throw notFound();
  return getDatabase().transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: universes.id, archivedAt: universes.archivedAt })
      .from(universes)
      .where(eq(universes.id, universeId))
      .for("update");
    if (!locked || locked.archivedAt) throw notFound();
    const [updated] = await tx
      .update(universeMembers)
      .set({ role: input.role })
      .where(and(eq(universeMembers.universeId, universeId), eq(universeMembers.userId, memberId)))
      .returning({ userId: universeMembers.userId, role: universeMembers.role });
    if (!updated) throw notFound();
    return updated;
  });
}

export async function removeCollaborator(actorId: string, universeId: string, memberId: string) {
  const project = await getUniverse(actorId, universeId);
  const isOwnerRemovingOther = project.ownerUserId === actorId && memberId !== actorId;
  const isSelfLeave = actorId === memberId && project.ownerUserId !== actorId;
  if (!isOwnerRemovingOther && !isSelfLeave) throw notFound();
  const result = await getDatabase().transaction(async (tx) => {
    const [locked] = await tx.select({ id: universes.id }).from(universes)
      .where(eq(universes.id, universeId)).for("update");
    if (!locked) throw notFound();
    const [removed] = await tx.delete(universeMembers).where(and(
      eq(universeMembers.universeId, universeId), eq(universeMembers.userId, memberId),
    )).returning({ userId: universeMembers.userId });
    if (!removed) throw notFound();
    return { userId: removed.userId, removed: true };
  });
  await invalidateCacheTags([CacheTag.universeAnalytics(universeId)]).catch(() => undefined);
  return result;
}

export async function acceptInvitation(userId: string, token: string) {
  const digest = tokenDigest(z.string().min(32).max(128).parse(token));
  try {
    const result = await getDatabase().transaction(async (tx) => {
      const [account] = await tx.select({ id: user.id, email: user.email, emailVerified: user.emailVerified }).from(user)
        .where(eq(user.id, userId)).for("update");
      if (!account?.emailVerified) throw new ApiError(403, "EMAIL_UNVERIFIED", "errors.verifyEmail");
      const [invitation] = await tx.select({ invitation: universeInvitations, ownerUserId: universes.ownerUserId })
        .from(universeInvitations).innerJoin(universes, eq(universes.id, universeInvitations.universeId)).where(and(
          eq(universeInvitations.tokenHash, digest), isNull(universeInvitations.acceptedAt),
          isNull(universeInvitations.revokedAt), gt(universeInvitations.expiresAt, new Date()),
          isNull(universes.deletedAt), isNull(universes.archivedAt),
        )).for("update", { of: universeInvitations });
      if (!invitation || invitation.invitation.email !== account.email.toLowerCase() || invitation.ownerUserId === userId) throw notFound();
      const [project] = await tx.select({ id: universes.id, archivedAt: universes.archivedAt, deletedAt: universes.deletedAt })
        .from(universes).where(eq(universes.id, invitation.invitation.universeId)).for("update");
      if (!project || project.deletedAt || project.archivedAt) throw notFound();
      const [owner] = await tx
        .select({ deletedAt: user.deletedAt })
        .from(user)
        .where(eq(user.id, invitation.ownerUserId))
        .limit(1);
      if (!owner || owner.deletedAt || await getActiveAccountBan(invitation.ownerUserId, tx)) {
        throw notFound();
      }
      const { limits } = await readEffectivePlan(tx, invitation.ownerUserId);
      const [{ memberCount }] = await tx
        .select({ memberCount: count() })
        .from(universeMembers)
        .where(eq(universeMembers.universeId, project.id));
      if (Number(memberCount) >= limits.collaborators) {
        throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
      }
      await tx.insert(universeMembers).values({
        universeId: invitation.invitation.universeId, userId, role: invitation.invitation.role,
        invitedBy: invitation.invitation.invitedBy,
      });
      const [accepted] = await tx.update(universeInvitations).set({ acceptedAt: new Date() }).where(and(
        eq(universeInvitations.id, invitation.invitation.id), isNull(universeInvitations.acceptedAt),
      )).returning({ universeId: universeInvitations.universeId, role: universeInvitations.role });
      if (!accepted) throw notFound();
      return { universeId: accepted.universeId, role: accepted.role };
    });
    await invalidateCacheTags([CacheTag.universeAnalytics(result.universeId)]).catch(() => undefined);
    return result;
  } catch (error) {
    if (uniqueViolation(error)) throw new ApiError(409, "CONFLICT", "errors.conflict");
    throw error;
  }
}
