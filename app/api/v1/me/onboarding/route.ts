import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  onboardingCreatorRoles,
  onboardingDiscoverySources,
  onboardingExperienceLevels,
  onboardingGoals,
  onboardingPrimaryFormats,
  onboardingTeamSizes,
  user,
  userOnboardingResponses,
} from "@/db/schema";
import { routing } from "@/i18n/routing";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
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
  starterAction: z.enum(["skip", "sample"]).default("skip"),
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
        })
        .from(user)
        .where(eq(user.id, ownerId));

      const activeLocale = input.locale ?? account?.locale ?? "en";

      if (input.discoverySource || input.creatorRole || input.experienceLevel || input.primaryFormat || input.teamSize || input.goal) {
        const surveyValues = {
          userId: ownerId,
          discoverySource: input.discoverySource ?? "other",
          discoveryDetail: input.discoverySourceDetail ?? "",
          creatorRole: input.creatorRole ?? "hobbyist",
          experienceLevel: input.experienceLevel ?? "beginner",
          primaryFormat: input.primaryFormat ?? "vertical_shorts",
          teamSize: input.teamSize ?? "solo",
          primaryGoal: input.goal ?? "story",
          uiLocale: activeLocale,
          storyLanguage: activeLocale,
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
          updatedAt: now,
        })
        .where(eq(user.id, ownerId))
        .returning({
          id: user.id,
          locale: user.locale,
          onboardingGoal: user.onboardingGoal,
          onboardingCompletedAt: user.onboardingCompletedAt,
        });

      return updated;
    });

    const sampleUniverseId = await seedWelcomeSampleProject(db, ownerId, input.locale ?? result.locale ?? "en");
    return { ...result, createdUniverseId: sampleUniverseId };
  });
}
