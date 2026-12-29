import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import {
  adminAiProviderParamSchema,
  serializeProviderKey,
} from "@/modules/admin/ai-providers";
import { deleteProviderKey, updateProviderKey } from "@/modules/generation/providers/key-pool";
import { invalidateVertexTokenCacheAsync } from "@/modules/generation/providers/vertex-auth";

const updateProviderKeySchema = z.strictObject({
  label: z.string().trim().min(2).max(80).optional(),
  secret: z.string().trim().min(16).max(65_536).optional(),
  priority: z.number().int().min(0).max(1000).optional(),
  enabled: z.boolean().optional(),
  makeActive: z.boolean().optional(),
  clearCooldown: z.boolean().optional(),
});

export function PATCH(
  request: Request,
  context: RouteContext<"/api/v1/admin/ai-providers/[provider]/keys/[keyId]">,
) {
  return adminSensitiveMutation(request, async (adminId) => {
    const params = await context.params;
    const provider = adminAiProviderParamSchema.parse(params.provider);
    const keyId = z.uuid().parse(params.keyId);
    await enforceDbRateLimit({
      key: `admin:ai-provider-key:update:${adminId}`,
      max: 30,
      windowSeconds: 60,
    });
    const body = updateProviderKeySchema.parse(await readJson(request, 131_072));
    const key = await updateProviderKey(getDatabase(), adminId, provider, keyId, body);
    if (provider === "vertex") {
      await invalidateVertexTokenCacheAsync(keyId);
    }
    return { key: serializeProviderKey(key) };
  });
}

export function DELETE(
  request: Request,
  context: RouteContext<"/api/v1/admin/ai-providers/[provider]/keys/[keyId]">,
) {
  return adminSensitiveMutation(request, async (adminId) => {
    const params = await context.params;
    const provider = adminAiProviderParamSchema.parse(params.provider);
    const keyId = z.uuid().parse(params.keyId);
    await enforceDbRateLimit({
      key: `admin:ai-provider-key:delete:${adminId}`,
      max: 30,
      windowSeconds: 60,
    });
    const result = await deleteProviderKey(getDatabase(), adminId, provider, keyId);
    if (provider === "vertex") {
      await invalidateVertexTokenCacheAsync(keyId);
    }
    return result;
  });
}
