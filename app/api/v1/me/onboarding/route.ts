import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { onboardingGoals, universes, user } from "@/db/schema";
import { routing } from "@/i18n/routing";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { seedWelcomeSampleProject } from "@/modules/universe/sample-seed";
import { createUniverse } from "@/modules/universe/service";

const onboardingInput = z.strictObject({
  goal: z.enum(onboardingGoals).optional(),
  locale: z.enum(routing.locales).optional(),
  starterAction: z.enum(["skip", "sample", "blank"]).default("skip"),
  projectName: z.string().trim().min(1).max(120).optional(),
  projectLanguage: z.enum(routing.locales).optional(),
});

export function GET() {
  return apiResponse(async () => {
    const { id } = await requireApiAccount();
    const [row] = await getDatabase()
      .select({
        onboardingCompletedAt: user.onboardingCompletedAt,
        onboardingGoal: user.onboardingGoal,
        locale: user.locale,
        sampleProjectSeededAt: user.sampleProjectSeededAt,
      })
      .from(user)
      .where(eq(user.id, id))
      .limit(1);
    return row ?? {
      onboardingCompletedAt: null,
      onboardingGoal: null,
      locale: "en",
      sampleProjectSeededAt: null,
    };
  });
}

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => {
    const input = onboardingInput.parse(await readJson(request));
    const db = getDatabase();
    const now = new Date();

    const [updated] = await db
      .update(user)
      .set({
        ...(input.goal ? { onboardingGoal: input.goal } : {}),
        ...(input.locale ? { locale: input.locale } : {}),
        onboardingCompletedAt: now,
        updatedAt: now,
      })
      .where(eq(user.id, ownerId))
      .returning({
        id: user.id,
        locale: user.locale,
        onboardingGoal: user.onboardingGoal,
        onboardingCompletedAt: user.onboardingCompletedAt,
      });

    let createdUniverseId: string | null = null;
    if (input.starterAction === "sample") {
      createdUniverseId = await seedWelcomeSampleProject(db, ownerId, input.locale ?? updated?.locale ?? "en");
      if (!createdUniverseId) {
        const [existingSample] = await db
          .select({ id: universes.id })
          .from(universes)
          .where(and(eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)))
          .orderBy(asc(universes.createdAt))
          .limit(1);
        createdUniverseId = existingSample?.id ?? null;
      }
    } else if (input.starterAction === "blank") {
      const lang = input.projectLanguage ?? input.locale ?? updated?.locale ?? "en";
      const created = await createUniverse(ownerId, {
        name: input.projectName || (lang === "id" ? "Dunia Pertamaku" : "My First Universe"),
        description: "",
        genre: "",
        projectLanguage: lang,
        template: "blank",
      });
      createdUniverseId = created.id;
    }

    return {
      ...updated,
      createdUniverseId,
    };
  });
}
