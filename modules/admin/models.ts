import "server-only";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { auditLogs, generationModelCatalog } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { generationModels, modelCodes } from "@/modules/generation/contracts";

export const modelUpdateInput = z.strictObject({
  enabled: z.boolean(),
  credits: z.number().int().min(1).max(1_000_000),
});

export async function listModelVersions() {
  const rows = await getDatabase().select().from(generationModelCatalog)
    .orderBy(asc(generationModelCatalog.code), desc(generationModelCatalog.version));
  return rows.map((row) => {
    const code = modelCodes.find((candidate) => candidate === row.code);
    return { ...row, capabilities: code ? generationModels[code] : null };
  });
}

export async function updateModel(actorId: string, code: string, input: z.infer<typeof modelUpdateInput>) {
  const parsed = z.enum(modelCodes).safeParse(code);
  if (!parsed.success) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const db = getDatabase();
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(generationModelCatalog).where(and(
      eq(generationModelCatalog.code, parsed.data), eq(generationModelCatalog.active, true),
    )).for("update");
    if (!current) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (current.enabled === input.enabled && current.credits === input.credits) {
      return { code: current.code, version: current.version, enabled: current.enabled, credits: current.credits };
    }
    const version = current.version + 1;
    await tx.update(generationModelCatalog).set({ active: false }).where(eq(generationModelCatalog.id, current.id));
    const [next] = await tx.insert(generationModelCatalog).values({
      code: current.code, version, active: true, enabled: input.enabled, credits: input.credits, updatedBy: actorId,
    }).returning();
    await tx.insert(auditLogs).values({ actorUserId: actorId, action: "generation_model.version.updated",
      entityType: "generation_model", entityId: next!.id,
      details: { code: next!.code, version, previousVersion: current.version,
        enabled: input.enabled, credits: input.credits } });
    return { code: next!.code, version, enabled: next!.enabled, credits: next!.credits };
  });
}
