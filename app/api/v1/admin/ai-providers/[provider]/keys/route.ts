import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import {
  adminAiProviderParamSchema,
  serializeProviderKey,
} from "@/modules/admin/ai-providers";
import { addProviderKey, listProviderKeys } from "@/modules/generation/providers/key-pool";
import { invalidateVertexTokenCacheAsync } from "@/modules/generation/providers/vertex-auth";

const createProviderKeySchema = z.strictObject({
  label: z.string().trim().min(2).max(80),
  secret: z.string().trim().min(16).max(65_536),
  priority: z.number().int().min(0).max(1000).optional(),
  enabled: z.boolean().optional(),
  makeActive: z.boolean().optional(),
  region: z.string().trim().min(2).max(32).optional(),
});

export function GET(
  _request: Request,
  context: RouteContext<"/api/v1/admin/ai-providers/[provider]/keys">,
) {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const provider = adminAiProviderParamSchema.parse((await context.params).provider);
    const keys = await listProviderKeys(getDatabase(), provider);
    return { keys: keys.map(serializeProviderKey) };
  });
}

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/admin/ai-providers/[provider]/keys">,
) {
  return adminSensitiveMutation(
    request,
    async (adminId) => {
      const provider = adminAiProviderParamSchema.parse((await context.params).provider);
      await enforceDbRateLimit({
        key: `admin:ai-provider-key:add:${adminId}`,
        max: 30,
        windowSeconds: 60,
      });
      const body = createProviderKeySchema.parse(await readJson(request, 131_072));
      const key = await addProviderKey(getDatabase(), adminId, provider, body);
      if (provider === "vertex") {
        await invalidateVertexTokenCacheAsync();
      }
      return { key: serializeProviderKey(key) };
    },
    201,
  );
}
