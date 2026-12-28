import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminMutation } from "@/lib/auth/api";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { recordConfigAudit } from "@/modules/admin/audit";
import {
  addElevenLabsKey,
  listElevenLabsKeys,
} from "@/modules/generation/providers/elevenlabs-key-pool";

const createKeySchema = z.strictObject({
  label: z.string().trim().min(2).max(80),
  apiKey: z.string().trim().min(16).max(256),
  priority: z.number().int().min(0).max(10000).optional(),
  enabled: z.boolean().optional(),
  makeActive: z.boolean().optional(),
});

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const items = await listElevenLabsKeys(getDatabase());
    return {
      items,
      hasEnvFallback: Boolean(process.env.ELEVENLABS_API_KEY?.trim()),
    };
  });
}

export function POST(request: Request) {
  return adminMutation(request, async (adminId) => {
    const input = createKeySchema.parse(await readJson(request));
    const db = getDatabase();
    const created = await addElevenLabsKey(db, adminId, input);
    await db.transaction(async (tx) => {
      await recordConfigAudit(tx, {
        actorUserId: adminId,
        action: "elevenlabs_key.created",
        entityType: "elevenlabs_api_key",
        entityId: created.id,
        summary: `Added ElevenLabs API key "${created.label}" (${created.keyPrefix})`,
        after: { label: created.label, keyPrefix: created.keyPrefix, priority: created.priority, enabled: created.enabled },
      });
    });
    return created;
  }, 201);
}
