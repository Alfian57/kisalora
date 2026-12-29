import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { user } from "@/db/schema";
import { routing } from "@/i18n/routing";
import { syncBetterAuthUserSessions } from "@/lib/auth/better-auth-storage";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { userAvatarUrl } from "@/modules/asset/avatar";
import { readEffectivePlan } from "@/modules/plans/entitlements";

const updateProfile = z.strictObject({
  name: z.string().trim().min(1).max(120),
  locale: z.enum(routing.locales),
}).partial().refine((value) => Object.keys(value).length > 0);

const profile = { id: user.id, name: user.name, email: user.email, locale: user.locale, role: user.role, image: user.image };

export function GET() {
  return apiResponse(async () => {
    const { id, name, email, locale, role, image } = await requireApiAccount();
    const plan = await getDatabase().transaction((tx) => readEffectivePlan(tx, id));
    return { id, name, email, locale, role, plan: plan.code, avatarUrl: userAvatarUrl(id, image) };
  });
}

export function PATCH(request: Request) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const { id } = await requireApiAccount();
    const input = updateProfile.parse(await readJson(request));
    const updatedAt = new Date();
    const result = await getDatabase().transaction(async (tx) => {
      const [account] = await tx.update(user).set({ ...input, updatedAt })
        .where(eq(user.id, id)).returning(profile);
      const plan = await readEffectivePlan(tx, id);
      const { image, ...rest } = account;
      return { ...rest, plan: plan.code, avatarUrl: userAvatarUrl(id, image) };
    });
    await syncBetterAuthUserSessions(id, { ...input, updatedAt: updatedAt.toISOString() });
    return result;
  });
}
