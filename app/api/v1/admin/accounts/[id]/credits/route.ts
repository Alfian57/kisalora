import { z } from "zod";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { adjustCredits, creditAdjustmentInput } from "@/modules/admin/operations";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminSensitiveMutation(request, async (adminId) => {
    const { id } = await params;
    const ownerId = z.uuid().parse(id);
    return adjustCredits(adminId, ownerId, creditAdjustmentInput.parse(await readJson(request)));
  });
}
