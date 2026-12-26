import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getLocale, getMessages } from "next-intl/server";
import { getDatabase } from "@/db/client";
import { user } from "@/db/schema";
import { requireAccount } from "@/lib/auth/session";
import { OnboardingWizard } from "./onboarding-wizard";

export const instant = false;

export default async function OnboardingPage() {
  const [locale, { onboardingPage: copy }] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAccount(locale);
  const [row] = await getDatabase()
    .select({ onboardingGoal: user.onboardingGoal, completed: user.onboardingCompletedAt })
    .from(user)
    .where(eq(user.id, account.id))
    .limit(1);

  if (row?.completed) redirect(`/${locale}/studio/universes/new`);

  return (
    <OnboardingWizard
      copy={copy}
      initialLocale={locale === "id" ? "id" : "en"}
      initialGoal={row?.onboardingGoal ?? null}
    />
  );
}
