import { getLocale } from "next-intl/server";
import { getDatabase } from "@/db/client";
import type { Locale } from "@/i18n/routing";
import { requireAccount } from "@/lib/auth/session";
import { getAuthConfig } from "@/lib/config";
import { readReferralDashboard } from "@/modules/referral/service";
import { ReferralDashboard } from "./referral-dashboard";

export const instant = false;

export default async function StudioReferralsPage() {
  const rawLocale = await getLocale();
  const locale: Locale = rawLocale === "id" ? "id" : "en";
  const account = await requireAccount(locale);
  const dashboard = await readReferralDashboard(getDatabase(), account.id, account.name);
  const { url } = getAuthConfig();
  const shareUrl = `${url}/${locale}/r/${dashboard.code}`;

  return (
    <ReferralDashboard
      data={{ ...dashboard, shareUrl }}
      locale={locale}
    />
  );
}
