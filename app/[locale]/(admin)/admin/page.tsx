import type { Metadata } from "next";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import styles from "@/app/workspace.module.css";
import { requireAdminAccount } from "@/lib/auth/session";
import { adminOverview } from "@/modules/admin/overview";
import { listModelVersions } from "@/modules/admin/models";
import { listPlanVersions } from "@/modules/admin/plans";
import { portfolioModerationQueue } from "@/modules/portfolio/service";
import { ForcedPasswordChangeDialog } from "@/app/password-change/forced-password-change-dialog";
import { AdminConsole } from "./admin-console";
import { PortfolioModeration } from "./portfolio-moderation";
import { RestrictedAdminShell } from "./restricted-admin-shell";

export const metadata: Metadata = { robots: { index: false }, title: "Kisalora Admin" };

async function Overview() {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAdminAccount(locale);
  if (account.mustChangePassword) {
    return <>
      <div className={styles.content}><RestrictedAdminShell copy={messages.admin} locale={locale} /></div>
      <ForcedPasswordChangeDialog copy={messages.passwordChange} />
    </>;
  }
  const [overview, moderation, modelVersions, catalog] = await Promise.all([
    adminOverview(account.role), portfolioModerationQueue(account.role), listModelVersions(), listPlanVersions(),
  ]);
  const portfolioCopy = messages.portfolio;

  return <main className={styles.content}>
    <AdminConsole copy={messages.admin} locale={locale} models={modelVersions} overview={overview}
      plans={catalog.plans} paymentMode={catalog.paymentMode}>
      <PortfolioModeration
        comments={moderation.comments.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }))}
        reports={moderation.reports.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }))}
        copy={{ title: portfolioCopy.moderationTitle, empty: portfolioCopy.moderationEmpty,
          commentFor: portfolioCopy.commentFor, reportFor: portfolioCopy.reportFor, approve: portfolioCopy.approve,
          reject: portfolioCopy.reject, reviewed: portfolioCopy.markReviewed, dismiss: portfolioCopy.dismiss,
          failed: portfolioCopy.moderationFailed, conflict: portfolioCopy.moderationConflict }} />
    </AdminConsole>
  </main>;
}

export default async function AdminPage() {
  const t = await getTranslations("admin");
  return <Suspense fallback={<main className={styles.content}><p role="status">{t("operations")}</p></main>}>
    <Overview />
  </Suspense>;
}
