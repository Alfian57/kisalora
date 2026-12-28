import { and, asc, count, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  onboardingCreatorRoles,
  onboardingDiscoverySources,
  onboardingExperienceLevels,
  onboardingGoals,
  onboardingPrimaryFormats,
  onboardingTeamSizes,
  universes,
  user,
  userOnboardingResponses,
} from "@/db/schema";
import { routing } from "@/i18n/routing";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import { enforceAccountCapacity, enforceCount, readEffectivePlan } from "@/modules/plans/entitlements";
import { seedWelcomeSampleProject } from "@/modules/universe/sample-seed";

const onboardingInput = z.strictObject({
  goal: z.enum(onboardingGoals).optional(),
  discoverySource: z.enum(onboardingDiscoverySources).optional(),
  discoverySourceDetail: z.string().trim().max(240).default(""),
  creatorRole: z.enum(onboardingCreatorRoles).optional(),
  experienceLevel: z.enum(onboardingExperienceLevels).optional(),
  primaryFormat: z.enum(onboardingPrimaryFormats).optional(),
  teamSize: z.enum(onboardingTeamSizes).optional(),
  locale: z.enum(routing.locales).optional(),
  starterAction: z.enum(["skip", "sample", "blank"]).default("skip"),
  projectName: z.string().trim().min(1).max(120).optional(),
  projectLanguage: z.enum(routing.locales).optional(),
});

export function GET() {
  return apiResponse(async () => {
    const { id } = await requireApiAccount();
    const db = getDatabase();
    const [[row], [survey]] = await Promise.all([
      db
        .select({
          onboardingCompletedAt: user.onboardingCompletedAt,
          onboardingGoal: user.onboardingGoal,
          locale: user.locale,
          sampleProjectSeededAt: user.sampleProjectSeededAt,
        })
        .from(user)
        .where(eq(user.id, id))
        .limit(1),
      db
        .select()
        .from(userOnboardingResponses)
        .where(eq(userOnboardingResponses.userId, id))
        .limit(1),
    ]);
    return {
      ...(row ?? {
        onboardingCompletedAt: null,
        onboardingGoal: null,
        locale: "en",
        sampleProjectSeededAt: null,
      }),
      survey: survey ?? null,
    };
  });
}

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => {
    const input = onboardingInput.parse(await readJson(request));
    const db = getDatabase();
    const now = new Date();

    const result = await db.transaction(async (tx) => {
      await lockVerifiedOwner(tx, ownerId);
      const [account] = await tx
        .select({
          locale: user.locale,
          completed: user.onboardingCompletedAt,
          sampleSeeded: user.sampleProjectSeededAt,
        })
        .from(user)
        .where(eq(user.id, ownerId));

      let createdUniverseId: string | null = null;
      if (input.starterAction === "blank") {
        const [existing] = await tx
          .select({ id: universes.id })
          .from(universes)
          .where(and(eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)))
          .orderBy(asc(universes.createdAt))
          .limit(1);
        createdUniverseId = existing?.id ?? null;
        if (!createdUniverseId && !account?.completed) {
          const { limits } = await readEffectivePlan(tx, ownerId);
          await enforceAccountCapacity(tx, ownerId, limits);
          const [{ used }] = await tx
            .select({ used: count() })
            .from(universes)
            .where(and(eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)));
          enforceCount(used, limits.universes);
          const lang = input.projectLanguage ?? input.locale ?? account?.locale ?? "en";
          const [created] = await tx
            .insert(universes)
            .values({
              ownerUserId: ownerId,
              name: input.projectName || (lang === "id" ? "Dunia Pertamaku" : "My First Universe"),
              description: "",
              genre: "",
              projectLanguage: lang,
            })
            .returning({ id: universes.id });
          createdUniverseId = created.id;
        }
      }

      if (input.discoverySource || input.creatorRole || input.experienceLevel || input.primaryFormat || input.teamSize || input.goal) {
        const lang = input.projectLanguage ?? input.locale ?? account?.locale ?? "en";
        const surveyValues = {
          userId: ownerId,
          discoverySource: input.discoverySource ?? "other",
          discoveryDetail: input.discoverySourceDetail ?? "",
          creatorRole: input.creatorRole ?? "hobbyist",
          experienceLevel: input.experienceLevel ?? "beginner",
          primaryFormat: input.primaryFormat ?? "vertical_shorts",
          teamSize: input.teamSize ?? "solo",
          primaryGoal: input.goal ?? "story",
          uiLocale: input.locale ?? account?.locale ?? "en",
          storyLanguage: lang,
          starterAction: input.starterAction,
          completedAt: now,
          updatedAt: now,
        };
        await tx
          .insert(userOnboardingResponses)
          .values({ ...surveyValues, createdAt: now })
          .onConflictDoUpdate({
            target: userOnboardingResponses.userId,
            set: surveyValues,
          });
      }

      const [updated] = await tx
        .update(user)
        .set({
          ...(input.goal ? { onboardingGoal: input.goal } : {}),
          ...(input.locale ? { locale: input.locale } : {}),
          onboardingCompletedAt: account?.completed ?? now,
          // Fix: only stamp sampleProjectSeededAt when user actually seeded the sample project
          ...(input.starterAction === "sample" ? { sampleProjectSeededAt: account?.sampleSeeded ?? now } : {}),
          updatedAt: now,
        })
        .where(eq(user.id, ownerId))
        .returning({
          id: user.id,
          locale: user.locale,
          onboardingGoal: user.onboardingGoal,
          onboardingCompletedAt: user.onboardingCompletedAt,
        });

      return { ...updated, createdUniverseId };
    });

    if (input.starterAction === "sample") {
      const sampleUniverseId = await seedWelcomeSampleProject(db, ownerId, input.locale ?? result.locale ?? "en");
      return { ...result, createdUniverseId: sampleUniverseId ?? result.createdUniverseId };
    }

    return result;
  });
}
