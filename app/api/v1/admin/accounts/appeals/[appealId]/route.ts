import { z } from "zod";
import { adminMutation } from "@/lib/auth/api";
import { requireAdminReauth } from "@/lib/auth/admin-reauth";
import { readJson } from "@/lib/http";
import { reviewBanAppeal } from "@/modules/account/moderation";
import { banAppealDecisionInput } from "@/modules/account/moderation-contracts";

export function PATCH(request: Request, { params }: { params: Promise<{ appealId: string }> }) {
  return adminMutation(request, async (adminId) => {
    const { appealId } = await params;
    const input = banAppealDecisionInput.parse(await readJson(request, 4096));
    await requireAdminReauth();
    return reviewBanAppeal(adminId, z.uuid().parse(appealId), input);
  });
}
