import { z } from "zod";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { planFeaturesInput, updatePlanFeatures } from "@/modules/admin/plans";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminSensitiveMutation(request, async (adminId) => {
    const planId = z.uuid().parse((await params).id);
    const input = planFeaturesInput.parse(await readJson(request));
    return updatePlanFeatures(adminId, planId, input);
  });
}
