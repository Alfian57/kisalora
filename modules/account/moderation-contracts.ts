import { z } from "zod";

export const accountStatusFilterSchema = z.enum(["all", "active", "banned", "deleted"]);
const reason = z.string().trim().min(8).max(500);

export const accountBanInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("ban"), reason, durationDays: z.number().int().min(1).max(365).nullable() }),
  z.strictObject({ action: z.literal("unban"), banId: z.uuid(), reason }),
]);
export type AccountBanInput = z.infer<typeof accountBanInput>;

export const activeBanSchema = z.object({
  id: z.uuid(),
  reason: z.string(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
});
export type ActiveBan = z.infer<typeof activeBanSchema>;

export const banAppealInput = z.strictObject({ banId: z.uuid(), message: z.string().trim().min(10).max(2000) });
export type BanAppealInput = z.infer<typeof banAppealInput>;
export const banAppealDecisionInput = z.strictObject({ decision: z.enum(["accepted", "rejected"]), note: reason });
export type BanAppealDecisionInput = z.infer<typeof banAppealDecisionInput>;
export const banAppealSchema = z.object({
  id: z.uuid(),
  message: z.string(),
  status: z.enum(["pending", "accepted", "rejected", "closed"]),
  createdAt: z.iso.datetime(),
  reviewedAt: z.iso.datetime().nullable(),
  decisionNote: z.string().nullable(),
});
export type BanAppeal = z.infer<typeof banAppealSchema>;
export const adminBanAppealSchema = banAppealSchema.extend({
  ban: activeBanSchema,
  banActive: z.boolean(),
  accountId: z.uuid(),
  name: z.string(),
  email: z.string(),
});
export type AdminBanAppeal = z.infer<typeof adminBanAppealSchema>;
