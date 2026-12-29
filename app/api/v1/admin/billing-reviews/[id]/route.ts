import { z } from "zod";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { billingReviewResolutionInput, resolveBillingReview } from "@/modules/admin/operations";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminSensitiveMutation(request, async (adminId) => {
    const reviewId = z.uuid().parse((await params).id);
    return resolveBillingReview(adminId, reviewId, billingReviewResolutionInput.parse(await readJson(request)));
  });
}
