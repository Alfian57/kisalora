import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getLocale, getMessages } from "next-intl/server";
import { getDatabase } from "@/db/client";
import { user } from "@/db/schema";
import { requireAccount } from "@/lib/auth/session";
import { OnboardingWizard } from "./onboarding-wizard";

export const instant = false;

export default async function OnboardingPage() {
  const [locale, { onboardingPage: copy, navigation }] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAccount(locale);
  const [row] = await getDatabase()
    .select({ onboardingGoal: user.onboardingGoal, completed: user.onboardingCompletedAt })
    .from(user)
    .where(eq(user.id, account.id))
    .limit(1);

  if (row?.completed) redirect(`/${locale}/studio`);

  const safeLocale = locale === "id" ? "id" : "en";

  return (
    <OnboardingWizard
      key={safeLocale}
      copy={copy}
      languageNavLabel={navigation.language}
      initialLocale={safeLocale}
      initialGoal={row?.onboardingGoal ?? null}
    />
  );
}
