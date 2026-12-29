import { describe, expect, it } from "vitest";
import {
  canonicalizeEmailForAbuse,
  evaluateReferralAbuse,
  hashIpForReferral,
  maskEmailForPrivacy,
} from "@/modules/referral/anti-abuse";
import { computeReferralReward, referralCodeSchema } from "@/modules/referral/contracts";

describe("referral anti-abuse & contracts (TEST-P0-1 unit)", () => {
  it("canonicalizes Gmail dots/plus aliases and masks emails for privacy", () => {
    expect(canonicalizeEmailForAbuse("A.B.C+promo@googlemail.com")).toBe("abc@gmail.com");
    expect(canonicalizeEmailForAbuse("User+tag@Example.COM")).toBe("user@example.com");
    expect(maskEmailForPrivacy("alice@example.com")).toContain("@example.com");
    expect(maskEmailForPrivacy("alice@example.com")).not.toBe("alice@example.com");
    expect(hashIpForReferral(null, "secret")).toBeNull();
    expect(hashIpForReferral("203.0.113.5", "secret")).toHaveLength(64);
  });

  it("flags self-referral, same canonical email, circular referral, and IP velocity", () => {
    const base = {
      referrerUserId: "u1",
      refereeUserId: "u2",
      referrerEmail: "alice@gmail.com",
      refereeEmail: "bob@example.com",
      hasReverseReferral: false,
      recentSameIpCount: 0,
      ipVelocityLimit: 3,
    };
    expect(evaluateReferralAbuse(base)).toEqual({ outcome: "allow" });
    expect(evaluateReferralAbuse({ ...base, refereeUserId: "u1" })).toMatchObject({ outcome: "reject" });
    expect(evaluateReferralAbuse({ ...base, refereeEmail: "a.lice+ref@gmail.com" })).toMatchObject({ outcome: "reject" });
    expect(evaluateReferralAbuse({ ...base, hasReverseReferral: true })).toMatchObject({ outcome: "reject" });
    expect(evaluateReferralAbuse({ ...base, recentSameIpCount: 10 })).toMatchObject({ outcome: "hold_review" });
  });

  it("validates referral code format and computes rewards per plan/interval", () => {
    expect(referralCodeSchema.safeParse("KISA-2345").success).toBe(true);
    expect(referralCodeSchema.safeParse("a!").success).toBe(false);
    expect(computeReferralReward("explorer", "month").referrerCredits).toBe(0);
    expect(computeReferralReward("starter", "month").referrerCredits).toBeGreaterThan(0);
    expect(computeReferralReward("studio", "year").referrerCredits).toBeGreaterThan(
      computeReferralReward("starter", "month").referrerCredits,
    );
  });
});
