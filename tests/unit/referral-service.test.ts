import { describe, expect, it } from "vitest";
import {
  canonicalizeEmailForAbuse,
  evaluateReferralAbuse,
  hashIpForReferral,
  maskEmailForPrivacy,
} from "@/modules/referral/anti-abuse";
import { computeReferralReward, referralCodeSchema } from "@/modules/referral/contracts";
import { decodeReferralCookie, encodeReferralCookie } from "@/modules/referral/cookie";

describe("Referral anti-abuse & reward calculations", () => {
  it("canonicalizes Gmail dot tricks, plus-aliases, and googlemail domain", () => {
    expect(canonicalizeEmailForAbuse("A.l.i.c.e+promo@gmail.com")).toBe("alice@gmail.com");
    expect(canonicalizeEmailForAbuse("alice+ref2@googlemail.com")).toBe("alice@gmail.com");
    expect(canonicalizeEmailForAbuse("first.last+tag@company.io")).toBe("first.last@company.io");
  });

  it("blocks self-referral, canonical email match, and circular referral, and holds IP bursts", () => {
    expect(
      evaluateReferralAbuse({
        referrerUserId: "u1",
        refereeUserId: "u1",
        referrerEmail: "a@example.com",
        refereeEmail: "b@example.com",
        hasReverseReferral: false,
        recentSameIpCount: 0,
        ipVelocityLimit: 3,
      }),
    ).toEqual({ outcome: "reject", reason: "SELF_REFERRAL" });

    expect(
      evaluateReferralAbuse({
        referrerUserId: "u1",
        refereeUserId: "u2",
        referrerEmail: "creator.one@gmail.com",
        refereeEmail: "creatorone+alt@googlemail.com",
        hasReverseReferral: false,
        recentSameIpCount: 0,
        ipVelocityLimit: 3,
      }),
    ).toEqual({ outcome: "reject", reason: "CANONICAL_EMAIL_MATCH" });

    expect(
      evaluateReferralAbuse({
        referrerUserId: "u1",
        refereeUserId: "u2",
        referrerEmail: "a@example.com",
        refereeEmail: "b@example.com",
        hasReverseReferral: true,
        recentSameIpCount: 0,
        ipVelocityLimit: 3,
      }),
    ).toEqual({ outcome: "reject", reason: "CIRCULAR_REFERRAL" });

    expect(
      evaluateReferralAbuse({
        referrerUserId: "u1",
        refereeUserId: "u2",
        referrerEmail: "a@example.com",
        refereeEmail: "b@example.com",
        hasReverseReferral: false,
        recentSameIpCount: 3,
        ipVelocityLimit: 3,
      }),
    ).toEqual({ outcome: "hold_review", reason: "IP_VELOCITY_EXCEEDED" });

    expect(
      evaluateReferralAbuse({
        referrerUserId: "u1",
        refereeUserId: "u2",
        referrerEmail: "a@example.com",
        refereeEmail: "b@example.com",
        hasReverseReferral: false,
        recentSameIpCount: 1,
        ipVelocityLimit: 3,
      }),
    ).toEqual({ outcome: "allow" });
  });

  it("computes tiered monthly rewards and +25% annual referrer bonus, never paying for free explorer", () => {
    expect(computeReferralReward("explorer", "month")).toEqual({ referrerCredits: 0, refereeCredits: 0 });
    expect(computeReferralReward("starter", "month")).toEqual({ referrerCredits: 120, refereeCredits: 60 });
    expect(computeReferralReward("creator", "month")).toEqual({ referrerCredits: 250, refereeCredits: 120 });
    expect(computeReferralReward("studio", "month")).toEqual({ referrerCredits: 500, refereeCredits: 200 });

    expect(computeReferralReward("starter", "year")).toEqual({ referrerCredits: 150, refereeCredits: 60 });
    expect(computeReferralReward("creator", "year")).toEqual({ referrerCredits: 313, refereeCredits: 120 });
    expect(computeReferralReward("studio", "year")).toEqual({ referrerCredits: 625, refereeCredits: 200 });
  });

  it("signs and verifies HMAC referral cookies and rejects tampered or wrong-secret values", () => {
    const secret = "test-secret-key-at-least-32-characters-long";
    const encoded = encodeReferralCookie("kis-aria99", secret);
    expect(encoded).toBeTruthy();
    expect(encoded?.startsWith("KIS-ARIA99.")).toBe(true);
    expect(decodeReferralCookie(encoded, secret)).toBe("KIS-ARIA99");
    expect(decodeReferralCookie(`${encoded}x`, secret)).toBeNull();
    expect(decodeReferralCookie(encoded, "different-secret-key-32-characters-long")).toBeNull();
    expect(referralCodeSchema.safeParse("ab").success).toBe(false);
  });

  it("masks emails and hashes IPs deterministically", () => {
    expect(maskEmailForPrivacy("elara@kisalora.com")).toBe("el***@kisalora.com");
    expect(hashIpForReferral(null, "secret")).toBeNull();
    const h1 = hashIpForReferral("203.0.113.42", "secret");
    const h2 = hashIpForReferral("203.0.113.42", "secret");
    expect(h1).toBeTruthy();
    expect(h1).toBe(h2);
  });
});
