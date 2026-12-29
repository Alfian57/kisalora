import { getDatabase } from "@/db/client";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { adminAiProviderParamSchema } from "@/modules/admin/ai-providers";
import {
  updateProviderConfig,
  updateProviderConfigInput,
} from "@/modules/generation/providers/config-store";
import { invalidateVertexTokenCacheAsync } from "@/modules/generation/providers/vertex-auth";

export function PATCH(
  request: Request,
  context: RouteContext<"/api/v1/admin/ai-providers/[provider]">,
) {
  return adminSensitiveMutation(request, async (adminId) => {
    const provider = adminAiProviderParamSchema.parse((await context.params).provider);
    await enforceDbRateLimit({
      key: `admin:ai-provider:update:${adminId}`,
      max: 30,
      windowSeconds: 60,
    });
    const body = updateProviderConfigInput.parse(await readJson(request, 16_384));
    const updated = await updateProviderConfig(getDatabase(), adminId, provider, body);
    if (provider === "vertex") {
      await invalidateVertexTokenCacheAsync();
    }
    return {
      ...updated,
      lastHealthCheckedAt: updated.lastHealthCheckedAt?.toISOString() ?? null,
      updatedAt: updated.updatedAt.toISOString(),
    };
  });
}
