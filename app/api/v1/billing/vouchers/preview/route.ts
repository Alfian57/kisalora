import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { paidPlans, topUpCodes } from "@/modules/billing/contracts";
import { previewVoucher } from "@/modules/billing/vouchers";

const previewSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    code: z.string().trim().min(3).max(32),
    kind: z.literal("subscription"),
    itemCode: z.enum(paidPlans),
    interval: z.enum(["month", "year"]).optional(),
  }),
  z.strictObject({
    code: z.string().trim().min(3).max(32),
    kind: z.literal("topup"),
    itemCode: z.enum(topUpCodes),
  }),
]);

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => {
    const body = previewSchema.parse(await readJson(request));
    return previewVoucher(getDatabase(), ownerId, body);
  });
}
