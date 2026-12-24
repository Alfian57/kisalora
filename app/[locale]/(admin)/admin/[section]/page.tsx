import { notFound, redirect } from "next/navigation";
import { getLocale, getMessages } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { listAdminAccounts, readAdminAccount } from "@/modules/admin/operations";
import { requireAdminAccount } from "@/lib/auth/session";
import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import { listModelVersions } from "@/modules/admin/models";
import { listConfigAuditLogs } from "@/modules/admin/audit";
import { listPlanVersions } from "@/modules/admin/plans";
import { listOpenBillingReviews } from "@/modules/admin/overview";
import { listAdminVouchers } from "@/modules/billing/vouchers";
import { getDatabase } from "@/db/client";
import { portfolioModerationQueue } from "@/modules/portfolio/service";
import { listAdminSourceUniverses, listAdminTemplates } from "@/modules/universe/templates";
import { AccountLookup } from "../account-lookup";
import { AdminAccountDetail } from "../account-detail";
import { AuditLogsConsole } from "../audit-logs-console";
import { BillingReviews } from "../billing-reviews";
import { PlanCatalogControls } from "../catalog-controls";
import { ModelSettings } from "../model-settings";
import { AdminHeading } from "../admin-ui";
import styles from "../admin.module.css";
import { PortfolioModeration } from "../portfolio-moderation";
import { AdminTemplatesConsole } from "../templates-console";
import { VouchersConsole } from "../vouchers-console";

export const instant = false;

export default async function AdminSectionPage({ params, searchParams }: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ account?: string | string[] }>;
}) {
  const [{ section }, locale, { admin, portfolio }] = await Promise.all([params, getLocale(), getMessages()]);
  const account = await requireAdminAccount(locale);
  if (account.mustChangePassword) redirect(`/${locale}/admin`);

  switch (section) {
    case "accounts": {
      const { account: requested } = await searchParams;
      const parsed = z.uuid().safeParse(requested);
      const selected = parsed.success ? await readAdminAccount(parsed.data) : null;
      if (!selected) return <AccountLookup copy={admin} locale={locale} unavailable={requested !== undefined}
        initialPage={await listAdminAccounts()} />;
      return <AdminAccountDetail key={selected.id} locale={locale} copy={admin} account={{
        ...selected, createdAt: selected.createdAt.toISOString(), periodEnd: selected.periodEnd?.toISOString() ?? null,
      }} />;
    }
    case "plans":
      return <PlanCatalogControls catalog={await listPlanVersions()} copy={admin} />;
    case "templates": {
      const [initialTemplates, sourceUniverses] = await Promise.all([
        listAdminTemplates(),
        listAdminSourceUniverses(),
      ]);
      return <AdminTemplatesConsole initialTemplates={initialTemplates} sourceUniverses={sourceUniverses} />;
    }
    case "models":
      return <ModelSettings copy={admin} models={await listModelVersions()} />;
    case "vouchers":
      return (
        <VouchersConsole
          initialVouchers={await listAdminVouchers(getDatabase())}
          locale={locale}
          title={admin.vouchersTitle}
          description={admin.vouchersDescription}
        />
      );
    case "audit-logs": {
      const initial = await listConfigAuditLogs({ limit: 25 });
      return (
        <AuditLogsConsole
          initialItems={initial.items}
          initialNextCursor={initial.nextCursor}
          locale={locale}
          title={admin.auditLogsTitle}
          description={admin.auditLogsDescription}
        />
      );
    }
    case "billing-reviews":
      return <BillingReviews copy={admin} locale={locale} reviews={await listOpenBillingReviews(account.role)} />;
    case "moderation": {
      const { comments, reports } = await portfolioModerationQueue(account.role);
      return <div className={styles.pageStack}>
        <AdminHeading icon="script" title={portfolio.moderationTitle} description={admin.moderationDescription} />
        <Suspense fallback={<ContentSkeleton className={styles.moderationLoading} label={admin.loading}>
          <div className={styles.moderationLoadingTabs}>
            <SkeletonBlock className={styles.moderationLoadingTab} />
            <SkeletonBlock className={styles.moderationLoadingTab} />
          </div>
          <div className={styles.moderationLoadingList}>
            {Array.from({ length: 4 }, (_, index) => <div className={styles.moderationLoadingRow} key={index}>
              <SkeletonBlock className={styles.moderationLoadingAvatar} />
              <div><SkeletonBlock className={styles.moderationLoadingTitle} /><SkeletonBlock className={styles.moderationLoadingText} /></div>
              <SkeletonBlock className={styles.moderationLoadingAction} />
            </div>)}
          </div>
        </ContentSkeleton>}>
          <PortfolioModeration locale={locale} admin={admin}
            comments={comments.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }))}
            reports={reports.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }))}
            copy={portfolio} />
        </Suspense>
      </div>;
    }
    default:
      notFound();
  }
}
