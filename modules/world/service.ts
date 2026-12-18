import "server-only";
import { and, count, desc, eq, isNotNull, isNull, max } from "drizzle-orm";
import type { z } from "zod";
import { getDatabase } from "@/db/client";
import { storedImages, universes, worldRecords, worldRecordVersions } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { editUniverseContent, getUniverse, universeAccessCondition } from "@/modules/universe/service";
import type { Transaction } from "@/db/connect";
import type { recordCommand, recordInput } from "./contracts";

const missing = () => new ApiError(404, "NOT_FOUND", "errors.notFound");

export async function listWorldRecords(ownerId: string, universeId: string) {
  await getUniverse(ownerId, universeId);
  const rows = await getDatabase().select({ record: worldRecords, version: worldRecordVersions })
    .from(worldRecords).innerJoin(worldRecordVersions, eq(worldRecordVersions.recordId, worldRecords.id))
    .innerJoin(universes, eq(universes.id, worldRecords.universeId))
    .where(and(eq(worldRecords.universeId, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt)))
    .orderBy(worldRecords.kind, worldRecords.createdAt, desc(worldRecordVersions.version));
  return [...Map.groupBy(rows, ({ record }) => record.id).values()].map((versions) => ({
    ...versions[0].record, versions: versions.map(({ version }) => version),
  }));
}

type NewVersion = Omit<z.output<typeof recordInput>, "kind">;

async function addRecordVersion(tx: Transaction, recordId: string, ownerId: string, universeId: string, fields: NewVersion, version: number) {
  const { title, description, referenceId, ...details } = fields;
  if (referenceId) {
    const [ref] = await tx.select({ id: storedImages.id }).from(storedImages).where(and(
      eq(storedImages.id, referenceId), eq(storedImages.ownerUserId, ownerId), eq(storedImages.universeId, universeId),
      eq(storedImages.assetType, "image"), isNotNull(storedImages.approvedAt), isNull(storedImages.archivedAt),
    ));
    if (!ref) throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
  }
  const [result] = await tx.insert(worldRecordVersions).values({
    recordId, version, title, description, referenceId, details,
  }).returning({ id: worldRecordVersions.id });
  return result;
}

export async function createWorldRecord(ownerId: string, universeId: string, { kind, ...fields }: z.output<typeof recordInput>) {
  return editUniverseContent(ownerId, universeId, async (tx, _limits, projectOwnerId) => {
    const [{ used }] = await tx.select({ used: count() }).from(worldRecords).where(eq(worldRecords.universeId, universeId));
    if (used >= 200) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    const [record] = await tx.insert(worldRecords).values({ kind, universeId }).returning({ id: worldRecords.id });
    return addRecordVersion(tx, record.id, projectOwnerId, universeId, fields, 1);
  }, true);
}

export async function updateWorldRecord(ownerId: string, id: string, input: z.output<typeof recordCommand>) {
  const [entry] = await getDatabase().select({ universeId: worldRecords.universeId }).from(worldRecords)
    .innerJoin(universes, eq(universes.id, worldRecords.universeId))
    .where(and(eq(worldRecords.id, id), universeAccessCondition(ownerId), isNull(universes.deletedAt)));
  if (!entry) throw missing();
  return editUniverseContent(ownerId, entry.universeId, async (tx, limits, projectOwnerId) => {
    const [record] = await tx.select().from(worldRecords).where(eq(worldRecords.id, id));
    if (!record) throw missing();
    if (input.action === "archive" || input.action === "restore") {
      await tx.update(worldRecords).set({ archivedAt: input.action === "archive" ? new Date() : null }).where(eq(worldRecords.id, id));
      return { id };
    }
    if (record.archivedAt) throw missing();
    if (input.action === "version") {
      const [{ latest }] = await tx.select({ latest: max(worldRecordVersions.version) }).from(worldRecordVersions)
        .where(eq(worldRecordVersions.recordId, id));
      const version = (latest ?? 0) + 1;
      if (version > limits.versions) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
      const { action, ...fields } = input;
      if (action === "version") return addRecordVersion(tx, id, projectOwnerId, entry.universeId, fields, version);
    }
    if (input.action === "approve") {
      const [version] = await tx.select().from(worldRecordVersions)
        .where(and(eq(worldRecordVersions.id, input.versionId), eq(worldRecordVersions.recordId, id)));
      if (!version) throw missing();
      if (!version.approvedAt) await tx.update(worldRecordVersions).set({ approvedAt: new Date() }).where(eq(worldRecordVersions.id, version.id));
      await tx.update(worldRecords).set({ activeVersion: version.version }).where(eq(worldRecords.id, id));
    }
    return { id };
  }, input.action === "version");
}
