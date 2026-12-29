import { z } from "zod";
import { adminMutation } from "@/lib/auth/api";
import { requireAdminReauth } from "@/lib/auth/admin-reauth";
import { readJson } from "@/lib/http";
import { changeAccountBan } from "@/modules/account/moderation";
import { accountBanInput } from "@/modules/account/moderation-contracts";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminMutation(request, async (adminId) => {
    const { id } = await params;
    const input = accountBanInput.parse(await readJson(request, 4096));
    await requireAdminReauth();
    return changeAccountBan(adminId, z.uuid().parse(id), input);
  });
}
