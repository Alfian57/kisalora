import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getLocale, getMessages } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { listAdminAccounts, readAdminAccount } from "@/modules/admin/operations";
import { listAdminBanAppeals, listAccountBanHistory } from "@/modules/account/moderation";
import { getRegistrationPolicy } from "@/modules/account/registration-policy";
import { accountStatusFilterSchema } from "@/modules/account/moderation-contracts";
import { requireAdminAccount } from "@/lib/auth/session";
import { parsePageParam } from "@/lib/pagination";
import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import { listModelVersions } from "@/modules/admin/models";
import { listConfigAuditLogs } from "@/modules/admin/audit";
import { listPlanVersions } from "@/modules/admin/plans";
import { listOpenBillingReviewsPage } from "@/modules/admin/overview";
import { getSupportChatSettings } from "@/modules/support/settings";
import { getSupportChatMetrics, listSupportChatSessions, supportChatLogFilterSchema } from "@/modules/support/monitoring";
import { adminTicketFilterSchema } from "@/modules/support/ticket-contracts";
import { getAdminTicketDetail, getAdminTicketMetrics, listAdminTickets } from "@/modules/support/tickets";
import { listAdminVouchers, listVoucherRedemptionLogsPage } from "@/modules/billing/vouchers";
import { listTopUpPacks } from "@/modules/billing/topups";
import { adminRefundListQuery } from "@/modules/billing/refund-contracts";
import { getRefundInsightsReport, listAdminRefundRequests } from "@/modules/billing/refund-requests";
import { listCreditResetSchedules } from "@/modules/credit/reset-scheduler";
import { getAdminAnalytics, type AnalyticsRange } from "@/modules/admin/analytics";
import { getAdminAiProvidersOverview } from "@/modules/admin/ai-providers";
import { aiProviderLogFilterSchema, listAiProviderLogsPage } from "@/modules/admin/ai-provider-logs";
import { getDatabase } from "@/db/client";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { listPendingTemplateLibraryModerationPage } from "@/modules/template-library/service";
import { portfolioModerationQueuePage } from "@/modules/portfolio/service";
import { listAccountReferrals, listAdminFlaggedReferrals } from "@/modules/referral/service";
import { listAdminSourceUniverses, listAdminTemplates } from "@/modules/universe/templates";
import { AccountLookup } from "../account-lookup";
import { AdminAccountDetail } from "../account-detail";
import { AccountAppealsPanel, RegistrationPolicyPanel } from "../account-moderation-panels";
import { AuditLogsConsole } from "../audit-logs-console";
import { BillingReviews } from "../billing-reviews";
import { AdminRefundRequestsPanel } from "../refund-requests-panel";
import { AdminRefundInsightsPanel } from "../refund-insights-panel";
import { PlanCatalogControls } from "../catalog-controls";
import { ModelSettings } from "../model-settings";
import { AdminHeading } from "../admin-ui";
import styles from "../admin.module.css";
import { TemplateLibraryModeration } from "../template-library-moderation";
import { PortfolioModeration } from "../portfolio-moderation";
import { SupportChatMonitor } from "../support-chat-monitor";
import { AdminTicketsConsole } from "../tickets-console";
import { AdminTemplatesConsole } from "../templates-console";
import { VouchersConsole } from "../vouchers-console";
import { AdminAnalyticsDashboard } from "../analytics-dashboard";
import { AiProvidersConsole } from "../ai-providers/ai-providers-console";
import { CreditResetsConsole } from "../credit-resets-console";
import { AdminTopUpsPanel } from "../topups-panel";
import { AdminReferralsConsole } from "../referrals-console";

export const instant = false;

const VALID_ANALYTICS_RANGES = new Set<AnalyticsRange>(["7d", "30d", "90d", "365d", "all"]);

function singleParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function AdminSectionPage({ params, searchParams }: {
  params: Promise<{ section: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ section }, locale, { admin, billing, portfolio, templateLibrary }] = await Promise.all([params, getLocale(), getMessages()]);
  const account = await requireAdminAccount(locale);
  if (account.mustChangePassword) redirect(`/${locale}/admin`);

  switch (section) {
    case "analytics": {
      const search = await searchParams;
      const rawRange = singleParam(search.range);
      const requestedRange = rawRange && VALID_ANALYTICS_RANGES.has(rawRange as AnalyticsRange)
        ? (rawRange as AnalyticsRange)
        : "30d";
      const initialReport = await getAdminAnalytics(requestedRange);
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
      const search = await searchParams;
      const tab = singleParam(search.tab);
      const activeTab = tab === "appeals" || tab === "registration" ? tab : "users";
      const moderation = admin.accountModeration;
      const requested = search.account;
      const parsed = z.uuid().safeParse(requested);
      const selected = activeTab === "users" && parsed.success ? await readAdminAccount(parsed.data) : null;
      if (!selected) {
        const rawQ = (singleParam(search.q) ?? "").trim();
        const validQ = rawQ.length >= 2 ? rawQ.slice(0, 120) : undefined;
        const page = parsePageParam(search.page, 1);
        const status = accountStatusFilterSchema.safeParse(singleParam(search.status)).data ?? "all";
        const href = `/${locale}/admin/accounts`;
        return (
          <div className={styles.pageStack}>
            <AdminHeading title={admin.lookupTitle} description={admin.accountDescription} />
            <nav className={styles.reviewTabs} aria-label={moderation.tabs}>
              <Link prefetch={false} href={href} aria-current={activeTab === "users" ? "page" : undefined}>{moderation.users}</Link>
              <Link prefetch={false} href={`${href}?tab=appeals`} aria-current={activeTab === "appeals" ? "page" : undefined}>{moderation.appeals}</Link>
              <Link prefetch={false} href={`${href}?tab=registration`} aria-current={activeTab === "registration" ? "page" : undefined}>{moderation.registrationTab}</Link>
            </nav>
            {activeTab === "appeals" ? <AccountAppealsPanel copy={admin} locale={locale} initialPage={await listAdminBanAppeals({ page })} />
              : activeTab === "registration" ? <RegistrationPolicyPanel copy={admin} locale={locale} initialPolicy={await getRegistrationPolicy()} />
                : <AccountLookup copy={admin} locale={locale} unavailable={requested !== undefined} initialQuery={validQ ?? ""} initialStatus={status}
                  initialPage={await listAdminAccounts({ q: validQ, page, status })} />}
          </div>
        );
      }
      const [banHistory, accountReferrals] = await Promise.all([
        listAccountBanHistory(selected.id),
        listAccountReferrals(getDatabase(), selected.id),
      ]);
      return (
        <AdminAccountDetail
          key={selected.id}
          locale={locale}
          copy={admin}
          banHistory={banHistory}
          referrals={accountReferrals}
          account={{
            ...selected,
            createdAt: selected.createdAt.toISOString(),
            deletedAt: selected.deletedAt?.toISOString() ?? null,
            periodEnd: selected.periodEnd?.toISOString() ?? null,
          }}
        />
      );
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
    case "ai-providers": {
      const search = await searchParams;
      const db = getDatabase();
      const isLogsTab = singleParam(search.tab) === "logs";
      const parsedLogFilters = aiProviderLogFilterSchema.safeParse({
        provider: isLogsTab ? singleParam(search.provider) || undefined : undefined,
        providerMode: isLogsTab ? singleParam(search.mode) || undefined : undefined,
        category: isLogsTab ? singleParam(search.category) || undefined : undefined,
        status: isLogsTab ? singleParam(search.status) || undefined : undefined,
        range: isLogsTab ? singleParam(search.range) || "7d" : "7d",
        q: isLogsTab ? singleParam(search.q) || undefined : undefined,
        page: isLogsTab ? parsePageParam(search.page, 1) : 1,
        limit: 25,
      });
      const logFilters = parsedLogFilters.success
        ? parsedLogFilters.data
        : aiProviderLogFilterSchema.parse({ page: 1, limit: 25 });
      const [initialOverview, initialLogsPage] = await Promise.all([
        getAdminAiProvidersOverview(db),
        listAiProviderLogsPage(db, logFilters),
      ]);
      return (
        <AiProvidersConsole
          initialOverview={initialOverview}
          initialLogsPage={initialLogsPage}
          locale={locale}
          title={admin.aiProvidersTitle}
          description={admin.aiProvidersDescription}
        />
      );
    }
    case "elevenlabs-keys": {
      redirect(`/${locale}/admin/ai-providers`);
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
      const search = await searchParams;
      const parsedFilters = adminTicketFilterSchema.safeParse({
        status: singleParam(search.status),
        priority: singleParam(search.priority),
        category: singleParam(search.category),
        q: singleParam(search.q),
        page: parsePageParam(search.page, 1),
      });
      const filters = parsedFilters.success ? parsedFilters.data : adminTicketFilterSchema.parse({ page: 1 });
      const [metrics, initial] = await Promise.all([
        getAdminTicketMetrics(),
        listAdminTickets(filters),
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
          initialPagination={{
            page: initial.page,
            totalPages: initial.totalPages,
            total: initial.total,
            limit: initial.limit,
          }}
          locale={locale}
          title={admin.ticketsTitle}
        />
      );
    }
    case "support-chat": {
      const search = await searchParams;
      const parsedFilters = supportChatLogFilterSchema.safeParse({
        status: singleParam(search.status),
        actorType: singleParam(search.actorType),
        locale: singleParam(search.locale),
        q: singleParam(search.q),
        page: parsePageParam(search.page, 1),
      });
      const filters = parsedFilters.success ? parsedFilters.data : supportChatLogFilterSchema.parse({ page: 1 });
      const [metrics, initial] = await Promise.all([
        getSupportChatMetrics(),
        listSupportChatSessions(filters),
      ]);
      return (
        <SupportChatMonitor
          description={admin.supportChatMonitorDescription}
          initialItems={initial.items}
          initialMetrics={metrics}
          initialPagination={{
            page: initial.page,
            totalPages: initial.totalPages,
            total: initial.total,
            limit: initial.limit,
          }}
          locale={locale}
          title={admin.supportChatMonitorTitle}
        />
      );
    }
    case "vouchers": {
      const search = await searchParams;
      const db = getDatabase();
      const isLogsTab = singleParam(search.tab) === "logs";
      const logPage = isLogsTab ? parsePageParam(search.page, 1) : 1;
      const logCode = isLogsTab ? singleParam(search.code)?.trim().toUpperCase() || undefined : undefined;
      const logStatusRaw = singleParam(search.status);
      const logStatus = logStatusRaw === "RESERVED" || logStatusRaw === "REDEEMED" || logStatusRaw === "RELEASED" || logStatusRaw === "REFUNDED"
        ? logStatusRaw
        : undefined;
      const logQuery = isLogsTab ? singleParam(search.q)?.trim() || undefined : undefined;
      const [initialVouchers, initialLogsPage] = await Promise.all([
        listAdminVouchers(db),
        listVoucherRedemptionLogsPage(db, {
          voucherCode: logCode,
          query: logQuery,
          status: logStatus,
          page: logPage,
          limit: 25,
        }),
      ]);
      return (
        <VouchersConsole
          initialVouchers={initialVouchers}
          initialLogs={initialLogsPage.items}
          initialLogsPagination={{
            page: initialLogsPage.page,
            totalPages: initialLogsPage.totalPages,
            total: initialLogsPage.total,
            limit: initialLogsPage.limit,
          }}
          locale={locale}
          title={admin.vouchersTitle}
          description={admin.vouchersDescription}
        />
      );
    }
    case "audit-logs": {
      const search = await searchParams;
      const page = parsePageParam(search.page, 1);
      const entityType = singleParam(search.entityType) || undefined;
      const q = singleParam(search.q) || undefined;
      const initial = await listConfigAuditLogs({ entityType, q, page, limit: 25 });
      return (
        <AuditLogsConsole
          initialItems={initial.items}
          initialPagination={{
            page: initial.page,
            totalPages: initial.totalPages,
            total: initial.total,
            limit: initial.limit,
          }}
          locale={locale}
          title={admin.auditLogsTitle}
          description={admin.auditLogsDescription}
        />
      );
    }
    case "billing-reviews": {
      const search = await searchParams;
      const tabRaw = singleParam(search.tab);
      const activeTab = tabRaw === "refunds" || tabRaw === "insights" ? tabRaw : "reviews";
      const page = parsePageParam(search.page, 1);
      const paymentMode = getPaymentProviderMode();
      const canReconcile = paymentAvailable() && (paymentMode === "test" || paymentMode === "live");
      const baseHref = `/${locale}/admin/billing-reviews`;
      const pendingRefundsMeta = await listAdminRefundRequests(getDatabase(), adminRefundListQuery.parse({
        status: "PENDING_REVIEW",
        page: 1,
        limit: 1,
      }));

      const navTabs = (
        <nav className={styles.reviewTabs} aria-label={admin.billingTitle}>
          <Link prefetch={false} href={baseHref} aria-current={activeTab === "reviews" ? "page" : undefined}>
            {admin.refunds.reviewsTab}
          </Link>
          <Link prefetch={false} href={`${baseHref}?tab=refunds`} aria-current={activeTab === "refunds" ? "page" : undefined}>
            {admin.refunds.queueTab} ({pendingRefundsMeta.pendingCount})
          </Link>
          <Link prefetch={false} href={`${baseHref}?tab=insights`} aria-current={activeTab === "insights" ? "page" : undefined}>
            {admin.refunds.insightsTab}
          </Link>
        </nav>
      );

      if (activeTab === "refunds") {
        const parsedQuery = adminRefundListQuery.parse({
          status: singleParam(search.status) ?? "PENDING_REVIEW",
          reason: singleParam(search.reason) ?? "all",
          eligibility: singleParam(search.eligibility) ?? "all",
          q: singleParam(search.q) ?? undefined,
          page,
          limit: 20,
        });
        const refundsPage = await listAdminRefundRequests(getDatabase(), parsedQuery);
        return (
          <div className={styles.pageStack}>
            <AdminHeading title={admin.billingTitle} description={admin.refunds.queueDescription} />
            {navTabs}
            <AdminRefundRequestsPanel
              copy={admin.refunds}
              filters={{
                status: parsedQuery.status,
                reason: parsedQuery.reason,
                eligibility: parsedQuery.eligibility,
                q: parsedQuery.q ?? "",
              }}
              items={refundsPage.items}
              locale={locale === "id" ? "id" : "en"}
              pagination={{
                page: refundsPage.page,
                totalPages: refundsPage.totalPages,
                total: refundsPage.total,
                limit: refundsPage.limit,
              }}
              reasonsCopy={billing.refundReasons}
              statusCopy={billing.refundStatus}
            />
          </div>
        );
      }

      if (activeTab === "insights") {
        const rawRange = singleParam(search.range);
        const requestedRange = rawRange && VALID_ANALYTICS_RANGES.has(rawRange as AnalyticsRange)
          ? (rawRange as AnalyticsRange)
          : "30d";
        const report = await getRefundInsightsReport(getDatabase(), requestedRange);
        return (
          <div className={styles.pageStack}>
            <AdminHeading title={admin.billingTitle} description={admin.refunds.insightsDescription} />
            {navTabs}
            <AdminRefundInsightsPanel
              copy={admin.refunds}
              locale={locale === "id" ? "id" : "en"}
              reasonsCopy={billing.refundReasons}
              report={report}
              statusCopy={billing.refundStatus}
            />
          </div>
        );
      }

      const reviewsPage = await listOpenBillingReviewsPage(account.role, { page, limit: 20 });
      return (
        <div className={styles.pageStack}>
          {navTabs}
          <BillingReviews
            canReconcile={canReconcile}
            copy={admin}
            locale={locale}
            reviews={reviewsPage.items}
            pagination={{
              page: reviewsPage.page,
              totalPages: reviewsPage.totalPages,
              total: reviewsPage.total,
              limit: reviewsPage.limit,
            }}
          />
        </div>
      );
    }
    case "referrals": {
      const search = await searchParams;
      const activeTab = singleParam(search.status) === "all" ? "all" : "flagged";
      const rows = await listAdminFlaggedReferrals(getDatabase(), { status: activeTab });
      return (
        <AdminReferralsConsole
          locale={locale}
          copy={admin}
          activeTab={activeTab}
          referrals={rows.map((row) => ({
            id: row.id,
            status: row.status,
            holdReason: row.holdReason,
            codeUsed: row.codeUsed,
            paymentMode: row.paymentMode,
            referrerCredits: row.referrerCredits,
            refereeCredits: row.refereeCredits,
            referrerUserId: row.referrerUserId,
            referrerEmail: row.referrerEmail,
            referrerName: row.referrerName,
            refereeUserId: row.refereeUserId,
            refereeEmail: row.refereeEmail,
            refereeName: row.refereeName,
            createdAt: row.createdAt.toISOString(),
          }))}
        />
      );
    }
    case "moderation": {
      const search = await searchParams;
      const commentsPage = parsePageParam(search.page, 1);
      const reportsPage = parsePageParam(search.reportsPage, 1);
      const templateLibraryPage = parsePageParam(search.templateLibraryPage, 1);
      const pendingOnly = singleParam(search.templateLibraryStatus) !== "all";
      const [portfolioQueue, templateLibraryQueue] = await Promise.all([
        portfolioModerationQueuePage({ commentsPage, reportsPage, limit: 20 }),
        listPendingTemplateLibraryModerationPage(templateLibraryPage, pendingOnly, 24),
      ]);
      return (
        <div className={styles.pageStack}>
          <AdminHeading title={portfolio.moderationTitle} description={admin.moderationDescription} />
          <Suspense fallback={
            <ContentSkeleton className={styles.moderationLoading} label={admin.loading}>
              <div className={styles.moderationLoadingTabs}>
                <SkeletonBlock className={styles.moderationLoadingTab} />
                <SkeletonBlock className={styles.moderationLoadingTab} />
              </div>
              <div className={styles.moderationLoadingList}>
                {Array.from({ length: 4 }, (_, index) => (
                  <div className={styles.moderationLoadingRow} key={index}>
                    <SkeletonBlock className={styles.moderationLoadingAvatar} />
                    <div>
                      <SkeletonBlock className={styles.moderationLoadingTitle} />
                      <SkeletonBlock className={styles.moderationLoadingText} />
                    </div>
                    <SkeletonBlock className={styles.moderationLoadingAction} />
                  </div>
                ))}
              </div>
            </ContentSkeleton>
          }>
            <PortfolioModeration
              locale={locale}
              admin={admin}
              comments={portfolioQueue.comments.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }))}
              commentsPagination={portfolioQueue.commentsPagination}
              reports={portfolioQueue.reports.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }))}
              reportsPagination={portfolioQueue.reportsPagination}
              copy={portfolio}
            />
          </Suspense>
          <TemplateLibraryModeration
            copy={templateLibrary}
            items={templateLibraryQueue.items}
            pagination={{
              page: templateLibraryQueue.page,
              totalPages: templateLibraryQueue.totalPages,
              total: templateLibraryQueue.total,
              limit: templateLibraryQueue.limit,
            }}
            pendingOnly={pendingOnly}
          />
        </div>
      );
    }
    default:
      notFound();
  }
}
