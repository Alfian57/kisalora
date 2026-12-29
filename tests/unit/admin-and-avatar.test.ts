import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import id from "@/messages/id.json";
import { formatAdminQuantity, formatAdminStorage } from "@/app/[locale]/(admin)/admin/admin-format";
import {
  clampAvatarTransform,
  computeAvatarCoverScale,
  DEFAULT_AVATAR_TRANSFORM,
  normalizeRotation,
} from "@/app/[locale]/(studio)/studio/settings/avatar-canvas";
import { pickRandomDefaultAvatar, userAvatarUrl } from "@/modules/asset/avatar";
import {
  DEFAULT_ADMIN_AVATAR_KEY,
  DEFAULT_USER_AVATAR_KEYS,
  defaultAvatarToken,
  defaultAvatarUrl,
  parseDefaultAvatarKey,
} from "@/modules/asset/defaults";

describe("admin quantity and storage formatters", () => {
  it("formats singular and plural quantities cleanly for EN and ID", () => {
    const enFmt = formatAdminQuantity("en", en.admin.quantity);
    expect(enFmt("accounts", 1)).toBe("1 account");
    expect(enFmt("accounts", 2)).toBe("2 accounts");
    expect(enFmt("stories", 1)).toBe("1 story");

    const idFmt = formatAdminQuantity("id", id.admin.quantity);
    expect(idFmt("stories", 1)).toBe("1 cerita");
    expect(idFmt("stories", 4)).toBe("4 cerita");

    const storage = formatAdminStorage("en");
    expect(storage(250_000_000)).toContain("MB");
  });
});

describe("avatar canvas transform math", () => {
  it("clamps zoom, pan, brightness, contrast, and rotation safely", () => {
    const clamped = clampAvatarTransform({
      zoom: 99,
      panX: -10,
      panY: 10,
      rotateDeg: 400,
      brightness: 10,
      contrast: 300,
      flipX: true,
    });
    expect(clamped.zoom).toBe(3);
    expect(clamped.panX).toBe(-1.5);
    expect(clamped.panY).toBe(1.5);
    expect(clamped.rotateDeg).toBe(180);
    expect(clamped.brightness).toBe(50);
    expect(clamped.contrast).toBe(150);
    expect(clamped.flipX).toBe(true);
    expect(DEFAULT_AVATAR_TRANSFORM.zoom).toBe(1);
  });

  it("normalizes rotation and computes cover scaling", () => {
    expect(normalizeRotation(270)).toBe(-90);
    expect(normalizeRotation(-270)).toBe(90);
    expect(computeAvatarCoverScale(1000, 500, 512)).toBeCloseTo(1.024, 3);
  });
});

describe("default avatar selection and URL resolution", () => {
  it("picks from the 10 user variants, avoids repeating the previous default, and uses the admin variant for admins", () => {
    expect(DEFAULT_USER_AVATAR_KEYS).toHaveLength(10);

    const adminToken = pickRandomDefaultAvatar("admin");
    expect(adminToken).toBe(defaultAvatarToken(DEFAULT_ADMIN_AVATAR_KEY));
    expect(userAvatarUrl("00000000-0000-4000-8000-000000000001", adminToken))
      .toBe(defaultAvatarUrl(DEFAULT_ADMIN_AVATAR_KEY));

    const first = pickRandomDefaultAvatar("user");
    const firstKey = parseDefaultAvatarKey(first);
    expect(firstKey).not.toBeNull();
    expect(DEFAULT_USER_AVATAR_KEYS).toContain(firstKey);
    expect(userAvatarUrl("00000000-0000-4000-8000-000000000001", first))
      .toBe(defaultAvatarUrl(firstKey!));

    for (let i = 0; i < 20; i += 1) {
      const next = pickRandomDefaultAvatar("user", first);
      expect(next).not.toBe(first);
      expect(DEFAULT_USER_AVATAR_KEYS).toContain(parseDefaultAvatarKey(next));
    }
  });
});
