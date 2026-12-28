import Link from "next/link";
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
import { getSupportChatSettings } from "@/modules/support/settings";
import { getSupportChatMetrics, listSupportChatSessions, supportChatLogFilterSchema } from "@/modules/support/monitoring";
import { adminTicketFilterSchema } from "@/modules/support/ticket-contracts";
import { getAdminTicketDetail, getAdminTicketMetrics, listAdminTickets } from "@/modules/support/tickets";
import { listAdminVouchers, listVoucherRedemptionLogs } from "@/modules/billing/vouchers";
import { listTopUpPacks } from "@/modules/billing/topups";
import { listCreditResetSchedules } from "@/modules/credit/reset-scheduler";
import { getAdminAnalytics } from "@/modules/admin/analytics";
import { listElevenLabsKeys } from "@/modules/generation/providers/elevenlabs-key-pool";
import { getDatabase } from "@/db/client";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { listPendingMarketplaceModeration } from "@/modules/marketplace/service";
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
import { MarketplaceModeration } from "../marketplace-moderation";
import { PortfolioModeration } from "../portfolio-moderation";
import { SupportChatMonitor } from "../support-chat-monitor";
import { AdminTicketsConsole } from "../tickets-console";
import { AdminTemplatesConsole } from "../templates-console";
import { VouchersConsole } from "../vouchers-console";
import { AdminAnalyticsDashboard } from "../analytics-dashboard";
import { ElevenLabsKeysConsole } from "../elevenlabs-keys-console";
import { CreditResetsConsole } from "../credit-resets-console";
import { AdminTopUpsPanel } from "../topups-panel";

export const instant = false;

export default async function AdminSectionPage({ params, searchParams }: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ account?: string | string[]; marketplacePage?: string; marketplaceStatus?: string }>;
}) {
  const [{ section }, locale, { admin, portfolio, marketplace }] = await Promise.all([params, getLocale(), getMessages()]);
  const account = await requireAdminAccount(locale);
  if (account.mustChangePassword) redirect(`/${locale}/admin`);

  switch (section) {
    case "analytics": {
      const initialReport = await getAdminAnalytics("30d");
      return (
        <AdminAnalyticsDashboard
          initialReport={initialReport}
          locale={locale}
          title={admin.analyticsTitle}
          description={admin.analyticsDescription}
        />
      );
    }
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
    case "plans": {
      const [catalog, packs] = await Promise.all([
        listPlanVersions(),
        listTopUpPacks(getDatabase(), { includeInactive: true }),
      ]);
      return (
        <div className={styles.pageStack}>
          <PlanCatalogControls catalog={catalog} copy={admin} />
          <AdminTopUpsPanel packs={packs} locale={locale} />
        </div>
      );
    }
    case "elevenlabs-keys": {
      const rawKeys = await listElevenLabsKeys(getDatabase());
      return (
        <ElevenLabsKeysConsole
          initialKeys={rawKeys.map((k) => ({
            id: k.id,
            label: k.label,
            keyPrefix: k.keyPrefix,
            priority: k.priority,
            enabled: k.enabled,
            isActivePointer: k.isActivePointer,
            consecutiveErrors: k.consecutiveErrors,
            lastErrorCode: k.lastErrorCode,
            lastErrorMessage: k.lastErrorMessage,
            lastErrorAt: k.lastErrorAt?.toISOString() ?? null,
            lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
            cachedCharacterCount: k.cachedCharacterCount,
            cachedCreditLimit: k.cachedCreditLimit,
            cachedRemainingCredits: k.cachedRemainingCredits,
            cachedTier: k.cachedTier,
            cachedNextResetAt: k.cachedNextResetAt?.toISOString() ?? null,
            creditsCheckedAt: k.creditsCheckedAt?.toISOString() ?? null,
            createdAt: k.createdAt.toISOString(),
          }))}
          locale={locale}
          title={admin.elevenLabsKeysTitle}
          description={admin.elevenLabsKeysDescription}
        />
      );
    }
    case "credit-resets": {
      const rawSchedules = await listCreditResetSchedules(getDatabase());
      return (
        <CreditResetsConsole
          initialSchedules={rawSchedules.map((s) => ({
            ...s,
            nextRunAt: s.nextRunAt?.toISOString() ?? null,
            lastRunAt: s.lastRunAt?.toISOString() ?? null,
            runs: s.runs.map((r) => ({
              ...r,
              startedAt: r.startedAt.toISOString(),
              completedAt: r.completedAt?.toISOString() ?? null,
            })),
          }))}
          locale={locale}
          title={admin.creditResetsTitle}
          description={admin.creditResetsDescription}
        />
      );
    }
    case "templates": {
      const [initialTemplates, sourceUniverses] = await Promise.all([
        listAdminTemplates(),
        listAdminSourceUniverses(),
      ]);
      return <AdminTemplatesConsole initialTemplates={initialTemplates} sourceUniverses={sourceUniverses} />;
    }
    case "models": {
      const [models, supportChat] = await Promise.all([
        listModelVersions(),
        getSupportChatSettings(),
      ]);
      return <ModelSettings copy={admin} models={models} supportChat={supportChat} />;
    }
    case "tickets": {
      const [metrics, initial] = await Promise.all([
        getAdminTicketMetrics(),
        listAdminTickets(adminTicketFilterSchema.parse({})),
      ]);
      const initialDetail = initial.items[0]
        ? await getAdminTicketDetail(initial.items[0].id)
        : null;
      return (
        <AdminTicketsConsole
          currentAdminId={account.id}
          description={admin.ticketsDescription}
          initialDetail={initialDetail}
          initialItems={initial.items}
          initialMetrics={metrics}
          initialNextCursor={initial.nextCursor}
          locale={locale}
          title={admin.ticketsTitle}
        />
      );
    }
    case "support-chat": {
      const [metrics, initial] = await Promise.all([
        getSupportChatMetrics(),
        listSupportChatSessions(supportChatLogFilterSchema.parse({})),
      ]);
      return (
        <SupportChatMonitor
          description={admin.supportChatMonitorDescription}
          initialItems={initial.items}
          initialMetrics={metrics}
          initialNextCursor={initial.nextCursor}
          locale={locale}
          title={admin.supportChatMonitorTitle}
        />
      );
    }
    case "vouchers": {
      const db = getDatabase();
      const [initialVouchers, initialLogs] = await Promise.all([
        listAdminVouchers(db),
        listVoucherRedemptionLogs(db, { limit: 100 }),
      ]);
      return (
        <VouchersConsole
          initialVouchers={initialVouchers}
          initialLogs={initialLogs}
          locale={locale}
          title={admin.vouchersTitle}
          description={admin.vouchersDescription}
        />
      );
    }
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
    case "billing-reviews": {
      const paymentMode = getPaymentProviderMode();
      const canReconcile = paymentAvailable() && (paymentMode === "test" || paymentMode === "live");
      return (
        <BillingReviews
          canReconcile={canReconcile}
          copy={admin}
          locale={locale}
          reviews={await listOpenBillingReviews(account.role)}
        />
      );
    }
    case "moderation": {
      const search = await searchParams;
      const marketplacePage = Math.max(1, Math.min(10000, Number.parseInt(search.marketplacePage ?? "1", 10) || 1));
      const pendingOnly = search.marketplaceStatus !== "all";
      const [{ comments, reports }, marketplaceQueue] = await Promise.all([
        portfolioModerationQueue(account.role),
        listPendingMarketplaceModeration(marketplacePage, pendingOnly, true),
      ]);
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
        <MarketplaceModeration copy={marketplace} items={marketplaceQueue.slice(0, 50)} />
        <nav>
          <Link href={`?marketplaceStatus=${pendingOnly ? "all" : "pending"}`}>{pendingOnly ? marketplace.allListings : marketplace.pendingOnly}</Link>
          {marketplacePage > 1 && <Link href={`?marketplacePage=${marketplacePage - 1}&marketplaceStatus=${pendingOnly ? "pending" : "all"}`}>{marketplace.previousPage}</Link>}
          {marketplaceQueue.length > 50 && <Link href={`?marketplacePage=${marketplacePage + 1}&marketplaceStatus=${pendingOnly ? "pending" : "all"}`}>{marketplace.nextPage}</Link>}
        </nav>
      </div>;
    }
    default:
      notFound();
  }
}
