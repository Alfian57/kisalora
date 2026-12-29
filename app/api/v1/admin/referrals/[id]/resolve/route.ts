import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { adminResolveReferralInput } from "@/modules/referral/contracts";
import { resolveAdminReferral } from "@/modules/referral/service";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminSensitiveMutation(request, async (adminId) => {
    const id = z.uuid().parse((await params).id);
    const { action, note } = adminResolveReferralInput.parse(await readJson(request));
    return resolveAdminReferral(getDatabase(), adminId, id, action, note);
  });
}
