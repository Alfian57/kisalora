import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminMutation } from "@/lib/auth/api";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import {
  adminAiProviderParamSchema,
  runAdminProviderKeyCheck,
} from "@/modules/admin/ai-providers";

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/admin/ai-providers/[provider]/keys/[keyId]/check">,
) {
  return adminMutation(request, async (adminId) => {
    const params = await context.params;
    const provider = adminAiProviderParamSchema.parse(params.provider);
    const keyId = z.uuid().parse(params.keyId);
    await enforceDbRateLimit({
      key: `admin:ai-provider-key:check:${adminId}`,
      max: 30,
      windowSeconds: 60,
    });
    return runAdminProviderKeyCheck(getDatabase(), adminId, provider, keyId);
  });
}
