import { adminMutation } from "@/lib/auth/api";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import {
  getSupportChatSettings,
  listActiveLlmModels,
  supportChatSettingUpdateSchema,
  updateSupportChatSettings,
} from "@/modules/support/settings";

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const [summary, llmModels] = await Promise.all([
      getSupportChatSettings(),
      listActiveLlmModels(),
    ]);
    return { ...summary, llmModels };
  });
}

export function PATCH(request: Request) {
  return adminMutation(request, async (adminId) => {
    const input = supportChatSettingUpdateSchema.parse(await readJson(request, 4_096));
    return updateSupportChatSettings(adminId, input);
  });
}
