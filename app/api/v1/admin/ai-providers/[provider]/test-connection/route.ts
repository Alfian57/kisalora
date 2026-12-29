import { getDatabase } from "@/db/client";
import { adminMutation } from "@/lib/auth/api";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import {
  adminAiProviderParamSchema,
  runAdminProviderConnectionTest,
} from "@/modules/admin/ai-providers";

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/admin/ai-providers/[provider]/test-connection">,
) {
  return adminMutation(request, async (adminId) => {
    const provider = adminAiProviderParamSchema.parse((await context.params).provider);
    await enforceDbRateLimit({
      key: `admin:ai-provider:test:${adminId}`,
      max: 20,
      windowSeconds: 60,
    });
    return runAdminProviderConnectionTest(getDatabase(), adminId, provider);
  });
}
