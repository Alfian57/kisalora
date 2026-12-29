import { getLocale } from "next-intl/server";
import { getDatabase } from "@/db/client";
import type { Locale } from "@/i18n/routing";
import { requireAccount } from "@/lib/auth/session";
import { getAuthConfig } from "@/lib/config";
import { parsePageParam } from "@/lib/pagination";
import { readReferralDashboard } from "@/modules/referral/service";
import { ReferralDashboard } from "./referral-dashboard";

export const instant = false;

export default async function StudioReferralsPage({
  searchParams,
}: PageProps<"/[locale]/studio/referrals">) {
  const [rawLocale, query] = await Promise.all([getLocale(), searchParams]);
  const locale: Locale = rawLocale === "id" ? "id" : "en";
  const account = await requireAccount(locale);
  const page = parsePageParam(query.page, 1);
  const dashboard = await readReferralDashboard(getDatabase(), account.id, account.name, { page, limit: 20 });
  const { url } = getAuthConfig();
  const shareUrl = `${url}/${locale}/r/${dashboard.code}`;

  return (
    <ReferralDashboard
      data={{ ...dashboard, shareUrl }}
      locale={locale}
    />
  );
}
