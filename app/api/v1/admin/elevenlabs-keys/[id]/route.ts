import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { recordConfigAudit } from "@/modules/admin/audit";
import {
  deleteElevenLabsKey,
  updateElevenLabsKey,
} from "@/modules/generation/providers/elevenlabs-key-pool";

const idSchema = z.uuid();
const updateKeySchema = z.strictObject({
  label: z.string().trim().min(2).max(80).optional(),
  apiKey: z.string().trim().min(16).max(256).optional(),
  priority: z.number().int().min(0).max(10000).optional(),
  enabled: z.boolean().optional(),
  makeActive: z.boolean().optional(),
}).refine((val) => Object.keys(val).length > 0, { message: "Provide at least one field to update." });

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return adminMutation(request, async (adminId) => {
    const { id } = await context.params;
    const keyId = idSchema.parse(id);
    const input = updateKeySchema.parse(await readJson(request));
    const db = getDatabase();
    const updated = await updateElevenLabsKey(db, keyId, input);
    await db.transaction(async (tx) => {
      await recordConfigAudit(tx, {
        actorUserId: adminId,
        action: "elevenlabs_key.updated",
        entityType: "elevenlabs_api_key",
        entityId: updated.id,
        summary: `Updated ElevenLabs API key "${updated.label}"`,
        after: {
          label: updated.label,
          priority: updated.priority,
          enabled: updated.enabled,
          isActivePointer: updated.isActivePointer,
        },
      });
    });
    return updated;
  });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  return adminMutation(request, async (adminId) => {
    const { id } = await context.params;
    const keyId = idSchema.parse(id);
    const db = getDatabase();
    const deleted = await deleteElevenLabsKey(db, keyId);
    await db.transaction(async (tx) => {
      await recordConfigAudit(tx, {
        actorUserId: adminId,
        action: "elevenlabs_key.deleted",
        entityType: "elevenlabs_api_key",
        entityId: keyId,
        summary: `Deleted ElevenLabs API key ${keyId}`,
      });
    });
    return deleted;
  });
}
