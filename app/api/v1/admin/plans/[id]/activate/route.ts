import { z } from "zod";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { activatePlanVersion } from "@/modules/admin/plans";

const input = z.strictObject({ confirm: z.literal(true) });

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminSensitiveMutation(request, async (adminId) => {
    const planId = z.uuid().parse((await params).id);
    input.parse(await readJson(request));
    return activatePlanVersion(adminId, planId);
  });
}
