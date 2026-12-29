import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminSensitiveMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { deleteAdminVoucher, updateAdminVoucher } from "@/modules/billing/vouchers";

const patchSchema = z.strictObject({
  code: z.string().trim().min(3).max(32).optional(),
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  discountType: z.enum(["percentage", "fixed", "percentage_capped"]).optional(),
  percentBps: z.number().int().min(1).max(10_000).nullable().optional(),
  fixedAmountCents: z.number().int().min(1).max(1_000_000).nullable().optional(),
  maxDiscountCents: z.number().int().min(1).max(1_000_000).nullable().optional(),
  minPurchaseCents: z.number().int().min(0).max(1_000_000).optional(),
  appliesTo: z.enum(["all", "subscription", "topup"]).optional(),
  allowedPlanCodes: z.array(z.string().min(1).max(32)).nullable().optional(),
  startsAt: z.iso.datetime().nullable().optional(),
  expiresAt: z.iso.datetime().nullable().optional(),
  maxTotalUses: z.number().int().min(1).max(10_000_000).nullable().optional(),
  maxUsesPerUser: z.number().int().min(1).max(100_000).nullable().optional(),
  recurringCycles: z.number().int().min(1).max(120).nullable().optional(),
  firstPurchaseOnly: z.boolean().optional(),
  isFreePlanVoucher: z.boolean().optional(),
  isPublicPromo: z.boolean().optional(),
  active: z.boolean().optional(),
  autoSyncDodo: z.boolean().optional(),
  dodoDiscountCode: z.string().trim().max(32).nullable().optional(),
  dodoDiscountId: z.string().trim().max(80).nullable().optional(),
  confirmLowMargin: z.boolean().optional(),
});

export function PATCH(
  request: Request,
  context: RouteContext<"/api/v1/admin/vouchers/[id]">,
) {
  return adminSensitiveMutation(request, async (actorId) => {
    const id = z.uuid().parse((await context.params).id);
    const body = patchSchema.parse(await readJson(request));
    return updateAdminVoucher(getDatabase(), actorId, id, body);
  });
}

export function DELETE(
  request: Request,
  context: RouteContext<"/api/v1/admin/vouchers/[id]">,
) {
  return adminSensitiveMutation(request, async (actorId) => {
    const id = z.uuid().parse((await context.params).id);
    return deleteAdminVoucher(getDatabase(), actorId, id);
  });
}
