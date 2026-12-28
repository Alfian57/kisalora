import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  auditLogs,
  organizationInvitations,
  organizationMembers,
  organizations,
  universes,
  user,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import { readEffectivePlan } from "@/modules/plans/entitlements";

const INVITE_TTL_MS = 7 * 24 * 3_600_000; // 7 days

export const createTeamInput = z.strictObject({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).default(""),
});

export const updateTeamInput = z.strictObject({
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(500).optional(),
});

export const inviteTeamMemberInput = z.strictObject({
  email: z.string().trim().email().max(320),
  role: z.enum(["admin", "editor", "reviewer"]).default("editor"),
});

export const acceptTeamInviteInput = z.strictObject({
  token: z.string().trim().min(16).max(128),
});

export const assignUniverseTeamInput = z.strictObject({
  organizationId: z.uuid().nullable(),
});

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function makeSlug(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${base || "team"}-${randomBytes(3).toString("hex")}`;
}

export async function listUserTeams(userId: string) {
  const db = getDatabase();
  const memberships = await db
    .select({
      organization: organizations,
      myRole: organizationMembers.role,
    })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
    .where(eq(organizationMembers.userId, userId))
    .orderBy(desc(organizations.createdAt));

  if (!memberships.length) return [];
  const orgIds = memberships.map((m) => m.organization.id);

  const [allMembers, linkedUniverses] = await Promise.all([
    db
      .select({
        organizationId: organizationMembers.organizationId,
        userId: organizationMembers.userId,
        role: organizationMembers.role,
        joinedAt: organizationMembers.joinedAt,
        name: user.name,
        email: user.email,
      })
      .from(organizationMembers)
      .innerJoin(user, eq(user.id, organizationMembers.userId))
      .where(inArray(organizationMembers.organizationId, orgIds)),
    db
      .select({
        id: universes.id,
        name: universes.name,
        organizationId: universes.organizationId,
      })
      .from(universes)
      .where(and(inArray(universes.organizationId, orgIds), isNull(universes.deletedAt))),
  ]);

  const membersByOrg = Map.groupBy(allMembers, (m) => m.organizationId);
  const universesByOrg = Map.groupBy(linkedUniverses, (u) => u.organizationId ?? "");

  return memberships.map(({ organization, myRole }) => ({
    ...organization,
    myRole,
    members: (membersByOrg.get(organization.id) ?? []).map((m) => ({
      ...m,
      email: myRole === "reviewer" && m.userId !== userId ? "" : m.email,
    })),
    universes: universesByOrg.get(organization.id) ?? [],
  }));
}

export async function createTeam(ownerId: string, input: z.infer<typeof createTeamInput>) {
  const db = getDatabase();
  const now = new Date();
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const { limits } = await readEffectivePlan(tx, ownerId, now);
    if (limits.collaborators <= 0) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }

    const [{ ownedCount }] = await tx
      .select({ ownedCount: count() })
      .from(organizations)
      .where(eq(organizations.ownerUserId, ownerId));
    if (ownedCount >= 5) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }

    const [org] = await tx
      .insert(organizations)
      .values({
        ownerUserId: ownerId,
        name: input.name,
        slug: makeSlug(input.name),
        description: input.description,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await tx.insert(organizationMembers).values({
      organizationId: org!.id,
      userId: ownerId,
      role: "owner",
      invitedBy: ownerId,
      joinedAt: now,
    });

    await tx.insert(auditLogs).values({
      actorUserId: ownerId,
      action: "team.created",
      entityType: "organization",
      entityId: org!.id,
      details: { name: org!.name },
    });

    return org!;
  });
}

export async function updateTeam(
  actorId: string,
  orgId: string,
  input: z.infer<typeof updateTeamInput>,
) {
  const db = getDatabase();
  const [membership] = await db
    .select({ role: organizationMembers.role })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.organizationId, orgId), eq(organizationMembers.userId, actorId)))
    .limit(1);
  if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
    throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  }
  const [updated] = await db
    .update(organizations)
    .set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, orgId))
    .returning();
  if (!updated) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return updated;
}

export async function deleteTeam(ownerId: string, orgId: string) {
  const db = getDatabase();
  const [removed] = await db
    .delete(organizations)
    .where(and(eq(organizations.id, orgId), eq(organizations.ownerUserId, ownerId)))
    .returning({ id: organizations.id });
  if (!removed) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return { id: removed.id, deleted: true };
}

export async function inviteTeamMember(
  actorId: string,
  orgId: string,
  input: z.infer<typeof inviteTeamMemberInput>,
) {
  const db = getDatabase();
  const now = new Date();
  const normalizedEmail = input.email.toLowerCase();
  const rawToken = randomBytes(24).toString("hex");
  const tokenHash = hashToken(rawToken);

  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, actorId);
    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const [membership] = await tx
      .select({ role: organizationMembers.role })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, orgId), eq(organizationMembers.userId, actorId)))
      .limit(1);
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
    }

    const [orgOwner] = await tx
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, org.ownerUserId))
      .limit(1);
    if (orgOwner && orgOwner.email.toLowerCase() === normalizedEmail) {
      throw new ApiError(409, "ALREADY_MEMBER", "errors.conflict");
    }

    const { limits } = await readEffectivePlan(tx, org.ownerUserId, now);
    const [{ memberCount }] = await tx
      .select({ memberCount: count() })
      .from(organizationMembers)
      .where(eq(organizationMembers.organizationId, orgId));
    // Seat limit = owner (1) + limits.collaborators
    if (memberCount >= limits.collaborators + 1) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }

    await tx
      .update(organizationInvitations)
      .set({ revokedAt: now })
      .where(
        and(
          eq(organizationInvitations.organizationId, orgId),
          eq(organizationInvitations.email, normalizedEmail),
          isNull(organizationInvitations.acceptedAt),
          isNull(organizationInvitations.revokedAt),
        ),
      );

    const [invitation] = await tx
      .insert(organizationInvitations)
      .values({
        organizationId: orgId,
        email: normalizedEmail,
        role: input.role,
        tokenHash,
        invitedBy: actorId,
        expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
        createdAt: now,
      })
      .returning({
        id: organizationInvitations.id,
        email: organizationInvitations.email,
        role: organizationInvitations.role,
        expiresAt: organizationInvitations.expiresAt,
      });

    await tx.insert(auditLogs).values({
      actorUserId: actorId,
      action: "team.invitation.created",
      entityType: "organization_invitation",
      entityId: invitation!.id,
      details: { organizationId: orgId, role: input.role },
    });

    return { ...invitation!, token: rawToken };
  });
}

export async function acceptTeamInvitation(userId: string, rawToken: string) {
  const db = getDatabase();
  const now = new Date();
  const tokenHash = hashToken(rawToken);

  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, userId);
    const [accountRow] = await tx
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1);
    if (!accountRow) throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");

    const [invite] = await tx
      .select()
      .from(organizationInvitations)
      .where(eq(organizationInvitations.tokenHash, tokenHash))
      .for("update");
    if (
      !invite
      || invite.acceptedAt
      || invite.revokedAt
      || invite.expiresAt <= now
      || invite.email.toLowerCase() !== accountRow.email.toLowerCase()
    ) {
      throw new ApiError(404, "INVALID_INVITATION", "errors.notFound");
    }

    // Lock organization row & re-verify collaborator seat cap at accept time to block concurrent invite bypass.
    const [org] = await tx
      .select({ id: organizations.id, ownerUserId: organizations.ownerUserId })
      .from(organizations)
      .where(eq(organizations.id, invite.organizationId))
      .for("update");
    if (!org) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (org.ownerUserId === userId) {
      throw new ApiError(409, "ALREADY_MEMBER", "errors.conflict");
    }

    const [alreadyMember] = await tx
      .select({ userId: organizationMembers.userId })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, invite.organizationId), eq(organizationMembers.userId, userId)))
      .limit(1);

    if (!alreadyMember) {
      const { limits } = await readEffectivePlan(tx, org.ownerUserId, now);
      const [{ memberCount }] = await tx
        .select({ memberCount: count() })
        .from(organizationMembers)
        .where(eq(organizationMembers.organizationId, invite.organizationId));
      if (memberCount >= limits.collaborators + 1) {
        throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
      }
    }

    await tx
      .insert(organizationMembers)
      .values({
        organizationId: invite.organizationId,
        userId,
        role: invite.role,
        invitedBy: invite.invitedBy,
        joinedAt: now,
      })
      .onConflictDoUpdate({
        target: [organizationMembers.organizationId, organizationMembers.userId],
        set: { role: invite.role },
      });

    await tx
      .update(organizationInvitations)
      .set({ acceptedAt: now })
      .where(eq(organizationInvitations.id, invite.id));

    await tx.insert(auditLogs).values({
      actorUserId: userId,
      action: "team.invitation.accepted",
      entityType: "organization",
      entityId: invite.organizationId,
      details: { role: invite.role },
    });

    return { organizationId: invite.organizationId, role: invite.role };
  });
}

export async function removeTeamMember(actorId: string, orgId: string, targetUserId: string) {
  const db = getDatabase();
  return db.transaction(async (tx) => {
    const [actorMembership] = await tx
      .select({ role: organizationMembers.role })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, orgId), eq(organizationMembers.userId, actorId)))
      .limit(1);
    if (!actorMembership) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const [targetMembership] = await tx
      .select({ role: organizationMembers.role })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, orgId), eq(organizationMembers.userId, targetUserId)))
      .limit(1);
    if (!targetMembership) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (targetMembership.role === "owner") {
      throw new ApiError(409, "CANNOT_REMOVE_OWNER", "errors.forbidden");
    }

    const isSelf = actorId === targetUserId;
    const isAdminOrOwner = actorMembership.role === "owner" || actorMembership.role === "admin";
    if (!isSelf && !isAdminOrOwner) {
      throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
    }

    await tx
      .delete(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, orgId), eq(organizationMembers.userId, targetUserId)));

    await tx.insert(auditLogs).values({
      actorUserId: actorId,
      action: "team.member.removed",
      entityType: "organization",
      entityId: orgId,
      details: { targetUserId },
    });

    return { removed: true };
  });
}

export async function assignUniverseToTeam(
  ownerId: string,
  universeId: string,
  organizationId: string | null,
) {
  const db = getDatabase();
  return db.transaction(async (tx) => {
    const [project] = await tx
      .select({ id: universes.id })
      .from(universes)
      .where(and(eq(universes.id, universeId), eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)))
      .limit(1);
    if (!project) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    if (organizationId) {
      const [membership] = await tx
        .select({ role: organizationMembers.role })
        .from(organizationMembers)
        .where(and(eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.userId, ownerId)))
        .limit(1);
      if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
        throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
      }
    }

    const [updated] = await tx
      .update(universes)
      .set({ organizationId, updatedAt: new Date() })
      .where(eq(universes.id, universeId))
      .returning({ id: universes.id, organizationId: universes.organizationId });
    return updated!;
  });
}
