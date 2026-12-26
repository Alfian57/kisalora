import { z } from "zod";
import type { BillingInterval } from "@/db/schema";
import type { PlanCode } from "@/modules/plans/catalog";

export const REFERRAL_CREDIT_EXPIRY_DAYS = 90;
export const MAX_MONTHLY_REWARDED_REFERRALS = 10;
export const MAX_MONTHLY_REFERRAL_CREDITS = 3_000;
export const POST_SIGNUP_CLAIM_WINDOW_MS = 48 * 60 * 60 * 1_000;
export const IP_VELOCITY_WINDOW_MS = 24 * 60 * 60 * 1_000;
export const IP_VELOCITY_MAX_ATTRIBUTIONS = 3;

export const referralRewardTable: Record<
  Exclude<PlanCode, "explorer">,
  { referrer: number; referee: number }
> = {
  starter: { referrer: 120, referee: 60 },
  creator: { referrer: 250, referee: 120 },
  studio: { referrer: 500, referee: 200 },
};

export const referralMilestonesCatalog = [
  { threshold: 3, bonusCredits: 150, rankKey: "storyScout" as const },
  { threshold: 10, bonusCredits: 500, rankKey: "worldBuilder" as const },
  { threshold: 25, bonusCredits: 1200, rankKey: "studioPatron" as const },
] as const;

export const referralCodeSchema = z
  .string()
  .trim()
  .min(4)
  .max(24)
  .transform((value) => value.toUpperCase())
  .refine((value) => /^[A-Z0-9][A-Z0-9_-]{3,23}$/.test(value), {
    message: "Referral code must be 4-24 characters using A-Z, 0-9, _ or -.",
  });

export const customReferralCodeInput = z.strictObject({
  code: referralCodeSchema,
});

export const claimReferralInput = z.strictObject({
  code: referralCodeSchema,
});

export const adminResolveReferralInput = z.strictObject({
  action: z.enum(["approve", "reject"]),
  note: z.string().trim().min(3).max(300),
});

export function computeReferralReward(
  planCode: PlanCode,
  interval: BillingInterval = "month",
): { referrerCredits: number; refereeCredits: number } {
  if (planCode === "explorer") {
    return { referrerCredits: 0, refereeCredits: 0 };
  }
  const base = referralRewardTable[planCode];
  const referrerCredits = interval === "year"
    ? Math.round(base.referrer * 1.25)
    : base.referrer;
  return {
    referrerCredits,
    refereeCredits: base.referee,
  };
}
