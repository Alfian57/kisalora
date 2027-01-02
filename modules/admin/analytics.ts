import "server-only";
import { and, count, desc, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import {
  account,
  checkoutIntents,
  creditGrants,
  creditLedger,
  generationJobs,
  generationQuotes,
  mockSubscriptions,
  plans,
  portfolioEntries,
  providerApiKeys,
  referrals,
  renderJobs,
  stories,
  trailerGenerations,
  universes,
  user,
  userOnboardingResponses,
  voucherRedemptions,
  vouchers,
} from "@/db/schema";
import { getPaymentProviderMode } from "@/lib/config";
import { APP_TIMEZONE } from "@/lib/time/jakarta";

export const analyticsRanges = ["7d", "30d", "90d", "365d", "all"] as const;
export type AnalyticsRange = (typeof analyticsRanges)[number];

function rangeStart(range: AnalyticsRange, now: Date): Date | null {
  if (range === "all") return null;
  const days = range === "7d" ? 7 : range === "30d" ? 30 : range === "90d" ? 90 : 365;
  return new Date(now.getTime() - days * 86_400_000);
}

export type AdminAnalyticsReport = {
  range: AnalyticsRange;
  paymentMode: string;
  generatedAt: string;
  kpis: {
    totalUsers: number;
    verifiedUsers: number;
    newUsersInRange: number;
    activePaidSubscribers: number;
    freeToPaidRatePct: number;
    mrrCents: number;
    arrCents: number;
    grossRevenueCents: number;
    netRevenueCents: number;
    voucherDiscountCents: number;
    freePlanVoucherClaims: number;
    onboardingCompleted: number;
    onboardingCompletionPct: number;
    creditsGranted: number;
    creditsCommitted: number;
    estimatedApiCostMicroUsd: number;
    estimatedGrossMarginPct: number;
  };
  revenueSeries: Array<{
    date: string;
    signups: number;
    subscriptionUsd: number;
    topupUsd: number;
    discountUsd: number;
  }>;
  planDistribution: Array<{ code: string; subscribers: number; mrrUsd: number }>;
  discoverySources: Array<{ source: string; count: number; paidConversions: number }>;
  creatorRoles: Array<{ role: string; count: number }>;
  experienceLevels: Array<{ level: string; count: number }>;
  primaryFormats: Array<{ format: string; count: number }>;
  teamSizes: Array<{ size: string; count: number }>;
  onboardingGoals: Array<{ goal: string; count: number }>;
  localeSplit: Array<{ locale: string; count: number }>;
  authProviderSplit: Array<{ provider: string; count: number }>;
  referralFunnel: {
    totalAttributed: number;
    qualified: number;
    rewarded: number;
    heldForReview: number;
    rejected: number;
    creditsAwarded: number;
  };
  voucherPerformance: Array<{
    code: string;
    name: string;
    isFreePlanVoucher: boolean;
    claims: number;
    discountUsd: number;
    netRevenueUsd: number;
  }>;
  aiModels: Array<{
    modelCode: string;
    kind: string;
    jobs: number;
    failedJobs: number;
    failureRatePct: number;
    creditsSpent: number;
    estimatedCostUsd: number;
  }>;
  aiByKind: Array<{ kind: string; jobs: number; creditsSpent: number; estimatedCostUsd: number }>;
  topupPacks: Array<{ code: string; orders: number; revenueUsd: number; creditsSold: number }>;
  engagement: {
    activeUniverses: number;
    stories: number;
    trailersGenerated: number;
    rendersCompleted: number;
    publishedPortfolios: number;
    portfolioViews: number;
    providerKeysTotal: number;
    providerKeysHealthy: number;
    elevenlabsKeysTotal: number;
    elevenlabsKeysHealthy: number;
  };
  recentOnboarding: Array<{
    userId: string;
    name: string;
    email: string;
    locale: string;
    discoverySource: string;
    discoverySourceDetail: string;
    creatorRole: string;
    experienceLevel: string;
    primaryFormat: string;
    teamSize: string;
    primaryGoal: string | null;
    completedAt: string;
  }>;
};

export async function getAdminAnalytics(range: AnalyticsRange = "30d", now = new Date()): Promise<AdminAnalyticsReport> {
  const db = getDatabase();
  const mode = getPaymentProviderMode();
  const effectiveMode = mode === "off" ? "mock" : mode;
  const since = rangeStart(range, now);
  const sinceIso = since ? since.toISOString() : "1970-01-01T00:00:00.000Z";

  const [
    userTotals,
    activeSubs,
    revenueAgg,
    dailySignups,
    dailyRevenue,
    discoveryRows,
    roleRows,
    expRows,
    formatRows,
    teamRows,
    goalRows,
    localeRows,
    authRows,
    referralRows,
    voucherRows,
    aiModelRows,
    topupRows,
    creditSummary,
    engagementRows,
    recentOnboardingRows,
  ] = await Promise.all([
    db.execute<{ total: string; verified: string; in_range: string; onboarded: string }>(sql`
      SELECT
        count(*)::text AS total,
        count(*) FILTER (WHERE email_verified = true)::text AS verified,
        count(*) FILTER (WHERE created_at >= ${sinceIso}::timestamptz)::text AS in_range,
        count(*) FILTER (WHERE onboarding_completed_at IS NOT NULL)::text AS onboarded
      FROM users
      WHERE role = 'user' AND deleted_at IS NULL
    `),
    db
      .select({
        code: plans.code,
        priceCents: plans.priceCents,
        annualPriceCents: plans.annualPriceCents,
        billingInterval: mockSubscriptions.billingInterval,
        subs: count(),
      })
      .from(mockSubscriptions)
      .innerJoin(plans, eq(plans.id, mockSubscriptions.planId))
      .innerJoin(user, eq(user.id, mockSubscriptions.ownerUserId))
      .where(and(
        eq(mockSubscriptions.paymentMode, effectiveMode),
        isNull(mockSubscriptions.endedAt),
        isNull(user.deletedAt),
        gte(mockSubscriptions.periodEnd, now),
      ))
      .groupBy(plans.code, plans.priceCents, plans.annualPriceCents, mockSubscriptions.billingInterval),
    db.execute<{ gross: string; net: string; discount: string; free_claims: string }>(sql`
      SELECT
        coalesce(sum(coalesce(original_price_cents, price_cents)), 0)::text AS gross,
        coalesce(sum(price_cents), 0)::text AS net,
        coalesce(sum(discount_cents), 0)::text AS discount,
        count(*) FILTER (WHERE price_cents = 0 AND voucher_id IS NOT NULL)::text AS free_claims
      FROM checkout_intents
      WHERE payment_mode = ${effectiveMode}
        AND status = 'PAID'
        AND created_at >= ${sinceIso}::timestamptz
    `),
    db.execute<{ day: string; signups: string }>(sql`
      SELECT
        to_char(timezone(${APP_TIMEZONE}, created_at), 'YYYY-MM-DD') AS day,
        count(*)::text AS signups
      FROM users
      WHERE role = 'user' AND deleted_at IS NULL AND created_at >= ${sinceIso}::timestamptz
      GROUP BY 1
      ORDER BY 1 ASC
    `),
    db.execute<{ day: string; sub_cents: string; topup_cents: string; discount_cents: string }>(sql`
      SELECT
        to_char(timezone(${APP_TIMEZONE}, created_at), 'YYYY-MM-DD') AS day,
        coalesce(sum(price_cents) FILTER (WHERE kind = 'subscription'), 0)::text AS sub_cents,
        coalesce(sum(price_cents) FILTER (WHERE kind = 'topup'), 0)::text AS topup_cents,
        coalesce(sum(discount_cents), 0)::text AS discount_cents
      FROM checkout_intents
      WHERE payment_mode = ${effectiveMode}
        AND status = 'PAID'
        AND created_at >= ${sinceIso}::timestamptz
      GROUP BY 1
      ORDER BY 1 ASC
    `),
    db.execute<{ source: string; total: string; paid: string }>(sql`
      SELECT
        r.discovery_source AS source,
        count(*)::text AS total,
        count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM checkout_intents ci
          WHERE ci.owner_user_id = r.user_id AND ci.payment_mode = ${effectiveMode} AND ci.status = 'PAID'
        ))::text AS paid
      FROM user_onboarding_responses r
      WHERE r.created_at >= ${sinceIso}::timestamptz
      GROUP BY 1
      ORDER BY count(*) DESC
    `),
    db.select({ role: userOnboardingResponses.creatorRole, total: count() })
      .from(userOnboardingResponses)
      .where(since ? gte(userOnboardingResponses.createdAt, since) : undefined)
      .groupBy(userOnboardingResponses.creatorRole),
    db.select({ level: userOnboardingResponses.experienceLevel, total: count() })
      .from(userOnboardingResponses)
      .where(since ? gte(userOnboardingResponses.createdAt, since) : undefined)
      .groupBy(userOnboardingResponses.experienceLevel),
    db.select({ format: userOnboardingResponses.primaryFormat, total: count() })
      .from(userOnboardingResponses)
      .where(since ? gte(userOnboardingResponses.createdAt, since) : undefined)
      .groupBy(userOnboardingResponses.primaryFormat),
    db.select({ size: userOnboardingResponses.teamSize, total: count() })
      .from(userOnboardingResponses)
      .where(since ? gte(userOnboardingResponses.createdAt, since) : undefined)
      .groupBy(userOnboardingResponses.teamSize),
    db.select({ goal: user.onboardingGoal, total: count() })
      .from(user)
      .where(and(eq(user.role, "user"), isNull(user.deletedAt), isNotNull(user.onboardingGoal)))
      .groupBy(user.onboardingGoal),
    db.select({ locale: user.locale, total: count() })
      .from(user)
      .where(and(eq(user.role, "user"), isNull(user.deletedAt)))
      .groupBy(user.locale),
    db.select({ provider: account.providerId, total: count() })
      .from(account)
      .groupBy(account.providerId),
    db.select({
      status: referrals.status,
      total: count(),
      credits: sql<number>`coalesce(sum(${referrals.referrerCredits} + ${referrals.refereeCredits}), 0)`.mapWith(Number),
    })
      .from(referrals)
      .where(eq(referrals.paymentMode, effectiveMode))
      .groupBy(referrals.status),
    db.select({
      code: vouchers.code,
      name: vouchers.name,
      isFreePlanVoucher: vouchers.isFreePlanVoucher,
      claims: count(),
      discountCents: sql<number>`coalesce(sum(${voucherRedemptions.discountCents}), 0)`.mapWith(Number),
      netCents: sql<number>`coalesce(sum(${voucherRedemptions.finalPriceCents}), 0)`.mapWith(Number),
    })
      .from(voucherRedemptions)
      .innerJoin(vouchers, eq(vouchers.id, voucherRedemptions.voucherId))
      .where(and(
        eq(voucherRedemptions.paymentMode, effectiveMode),
        eq(voucherRedemptions.status, "REDEEMED"),
        since ? gte(voucherRedemptions.createdAt, since) : undefined,
      ))
      .groupBy(vouchers.code, vouchers.name, vouchers.isFreePlanVoucher)
      .orderBy(desc(count()))
      .limit(12),
    db.select({
      modelCode: generationQuotes.modelCode,
      kind: generationQuotes.kind,
      jobs: count(),
      failedJobs: sql<number>`count(*) FILTER (WHERE ${generationJobs.status} IN ('FAILED', 'RECONCILIATION'))`.mapWith(Number),
      creditsSpent: sql<number>`coalesce(sum(${generationQuotes.credits}) FILTER (WHERE ${generationJobs.status} = 'COMPLETED'), 0)`.mapWith(Number),
      costMicroUsd: sql<number>`coalesce(sum(coalesce(${generationQuotes.estimatedProviderCost}, 0)) FILTER (WHERE ${generationJobs.status} = 'COMPLETED'), 0)`.mapWith(Number),
    })
      .from(generationJobs)
      .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
      .where(since ? gte(generationJobs.createdAt, since) : undefined)
      .groupBy(generationQuotes.modelCode, generationQuotes.kind)
      .orderBy(desc(count()))
      .limit(20),
    db.select({
      code: checkoutIntents.code,
      orders: count(),
      revenueCents: sql<number>`coalesce(sum(${checkoutIntents.priceCents}), 0)`.mapWith(Number),
      creditsSold: sql<number>`coalesce(sum(${checkoutIntents.credits}), 0)`.mapWith(Number),
    })
      .from(checkoutIntents)
      .where(and(
        eq(checkoutIntents.paymentMode, effectiveMode),
        eq(checkoutIntents.kind, "topup"),
        eq(checkoutIntents.status, "PAID"),
        since ? gte(checkoutIntents.createdAt, since) : undefined,
      ))
      .groupBy(checkoutIntents.code),
    Promise.all([
      db.select({ granted: sql<number>`coalesce(sum(${creditGrants.totalCredits}), 0)`.mapWith(Number) })
        .from(creditGrants)
        .where(and(
          eq(creditGrants.mode, effectiveMode),
          isNull(creditGrants.revokedAt),
          since ? gte(creditGrants.createdAt, since) : undefined,
        )),
      db.select({ committed: sql<number>`coalesce(sum(abs(${creditLedger.reservedDelta})), 0)`.mapWith(Number) })
        .from(creditLedger)
        .innerJoin(creditGrants, eq(creditGrants.id, creditLedger.grantId))
        .where(and(
          eq(creditLedger.type, "COMMIT"),
          eq(creditGrants.mode, effectiveMode),
          since ? gte(creditLedger.createdAt, since) : undefined,
        )),
    ]),
    Promise.all([
      db.select({ c: count() }).from(universes).where(isNull(universes.deletedAt)),
      db.select({ c: count() }).from(stories).where(isNull(stories.deletedAt)),
      db.select({ c: count() }).from(trailerGenerations),
      db.select({ c: count() }).from(renderJobs).where(eq(renderJobs.status, "COMPLETED")),
      db.select({
        c: count(),
        views: sql<number>`coalesce(sum(${portfolioEntries.viewCount}), 0)`.mapWith(Number),
      }).from(portfolioEntries).where(eq(portfolioEntries.published, true)),
      db.select({
        total: count(),
        healthy: sql<number>`count(*) FILTER (WHERE ${providerApiKeys.enabled} = true AND ${providerApiKeys.consecutiveErrors} = 0)`.mapWith(Number),
        elTotal: sql<number>`count(*) FILTER (WHERE ${providerApiKeys.provider} = 'elevenlabs')`.mapWith(Number),
        elHealthy: sql<number>`count(*) FILTER (WHERE ${providerApiKeys.provider} = 'elevenlabs' AND ${providerApiKeys.enabled} = true AND ${providerApiKeys.consecutiveErrors} = 0)`.mapWith(Number),
      }).from(providerApiKeys),
    ]),
    db.select({
      userId: userOnboardingResponses.userId,
      name: user.name,
      email: user.email,
      locale: user.locale,
      discoverySource: userOnboardingResponses.discoverySource,
      discoverySourceDetail: userOnboardingResponses.discoveryDetail,
      creatorRole: userOnboardingResponses.creatorRole,
      experienceLevel: userOnboardingResponses.experienceLevel,
      primaryFormat: userOnboardingResponses.primaryFormat,
      teamSize: userOnboardingResponses.teamSize,
      primaryGoal: userOnboardingResponses.primaryGoal,
      completedAt: userOnboardingResponses.completedAt,
    })
      .from(userOnboardingResponses)
      .innerJoin(user, eq(user.id, userOnboardingResponses.userId))
      .orderBy(desc(userOnboardingResponses.completedAt))
      .limit(40),
  ]);

  const uRow = userTotals.rows[0];
  const totalUsers = Number(uRow?.total ?? 0);
  const verifiedUsers = Number(uRow?.verified ?? 0);
  const newUsersInRange = Number(uRow?.in_range ?? 0);
  const onboardingCompleted = Number(uRow?.onboarded ?? 0);

  // Plan distribution & MRR
  const planMap = new Map<string, { subscribers: number; mrrCents: number }>();
  let mrrCents = 0;
  let activePaidSubscribers = 0;
  for (const row of activeSubs) {
    const subs = Number(row.subs);
    const monthlyEquivalent = row.billingInterval === "year" && row.annualPriceCents > 0
      ? Math.round(row.annualPriceCents / 12)
      : row.priceCents;
    const rowMrr = monthlyEquivalent * subs;
    mrrCents += rowMrr;
    if (monthlyEquivalent > 0) activePaidSubscribers += subs;
    const prev = planMap.get(row.code) ?? { subscribers: 0, mrrCents: 0 };
    prev.subscribers += subs;
    prev.mrrCents += rowMrr;
    planMap.set(row.code, prev);
  }

  const revRow = revenueAgg.rows[0];
  const grossRevenueCents = Number(revRow?.gross ?? 0);
  const netRevenueCents = Number(revRow?.net ?? 0);
  const voucherDiscountCents = Number(revRow?.discount ?? 0);
  const freePlanVoucherClaims = Number(revRow?.free_claims ?? 0);

  // Merge time series by day (Asia/Jakarta YYYY-MM-DD)
  const dayMap = new Map<string, { signups: number; subscriptionUsd: number; topupUsd: number; discountUsd: number }>();
  for (const r of dailySignups.rows) {
    dayMap.set(r.day, { signups: Number(r.signups), subscriptionUsd: 0, topupUsd: 0, discountUsd: 0 });
  }
  for (const r of dailyRevenue.rows) {
    const curr = dayMap.get(r.day) ?? { signups: 0, subscriptionUsd: 0, topupUsd: 0, discountUsd: 0 };
    curr.subscriptionUsd = Number((Number(r.sub_cents) / 100).toFixed(2));
    curr.topupUsd = Number((Number(r.topup_cents) / 100).toFixed(2));
    curr.discountUsd = Number((Number(r.discount_cents) / 100).toFixed(2));
    dayMap.set(r.day, curr);
  }
  const revenueSeries = [...dayMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, stats]) => ({ date, ...stats }));

  // AI cost & gross margin
  const totalApiCostMicroUsd = aiModelRows.reduce((sum, m) => sum + Number(m.costMicroUsd), 0);
  const totalApiCostCents = totalApiCostMicroUsd / 10_000;
  const estimatedGrossMarginPct = netRevenueCents > 0
    ? Number((((netRevenueCents - totalApiCostCents) / netRevenueCents) * 100).toFixed(1))
    : 100;

  const byKindMap = new Map<string, { jobs: number; creditsSpent: number; costMicroUsd: number }>();
  for (const m of aiModelRows) {
    const prev = byKindMap.get(m.kind) ?? { jobs: 0, creditsSpent: 0, costMicroUsd: 0 };
    prev.jobs += Number(m.jobs);
    prev.creditsSpent += Number(m.creditsSpent);
    prev.costMicroUsd += Number(m.costMicroUsd);
    byKindMap.set(m.kind, prev);
  }

  const refStatusMap = new Map(referralRows.map((r) => [r.status, r]));
  const totalAttributed = referralRows.reduce((sum, r) => sum + Number(r.total), 0);
  const referralCreditsAwarded = referralRows.reduce((sum, r) => sum + Number(r.credits), 0);

  const [[uniCount], [storyCount], [trailerCount], [renderCount], [portfolioStats], [elKeyStats]] = engagementRows;

  return {
    range,
    paymentMode: effectiveMode,
    generatedAt: now.toISOString(),
    kpis: {
      totalUsers,
      verifiedUsers,
      newUsersInRange,
      activePaidSubscribers,
      freeToPaidRatePct: verifiedUsers > 0 ? Number(((activePaidSubscribers / verifiedUsers) * 100).toFixed(1)) : 0,
      mrrCents,
      arrCents: mrrCents * 12,
      grossRevenueCents,
      netRevenueCents,
      voucherDiscountCents,
      freePlanVoucherClaims,
      onboardingCompleted,
      onboardingCompletionPct: totalUsers > 0 ? Number(((onboardingCompleted / totalUsers) * 100).toFixed(1)) : 0,
      creditsGranted: Number(creditSummary[0][0]?.granted ?? 0),
      creditsCommitted: Number(creditSummary[1][0]?.committed ?? 0),
      estimatedApiCostMicroUsd: totalApiCostMicroUsd,
      estimatedGrossMarginPct,
    },
    revenueSeries,
    planDistribution: [...planMap.entries()].map(([code, v]) => ({
      code,
      subscribers: v.subscribers,
      mrrUsd: Number((v.mrrCents / 100).toFixed(2)),
    })),
    discoverySources: discoveryRows.rows.map((r) => ({
      source: r.source,
      count: Number(r.total),
      paidConversions: Number(r.paid),
    })),
    creatorRoles: roleRows.map((r) => ({ role: r.role, count: Number(r.total) })),
    experienceLevels: expRows.map((r) => ({ level: r.level, count: Number(r.total) })),
    primaryFormats: formatRows.map((r) => ({ format: r.format, count: Number(r.total) })),
    teamSizes: teamRows.map((r) => ({ size: r.size, count: Number(r.total) })),
    onboardingGoals: goalRows.map((r) => ({ goal: r.goal ?? "other", count: Number(r.total) })),
    localeSplit: localeRows.map((r) => ({ locale: r.locale, count: Number(r.total) })),
    authProviderSplit: authRows.map((r) => ({ provider: r.provider, count: Number(r.total) })),
    referralFunnel: {
      totalAttributed,
      qualified: Number(refStatusMap.get("PENDING_MATURATION")?.total ?? 0),
      rewarded: Number(refStatusMap.get("REWARDED")?.total ?? 0),
      heldForReview: Number(refStatusMap.get("HOLD_REVIEW")?.total ?? 0),
      rejected: Number(refStatusMap.get("REJECTED")?.total ?? 0),
      creditsAwarded: referralCreditsAwarded,
    },
    voucherPerformance: voucherRows.map((v) => ({
      code: v.code,
      name: v.name,
      isFreePlanVoucher: v.isFreePlanVoucher,
      claims: Number(v.claims),
      discountUsd: Number((Number(v.discountCents) / 100).toFixed(2)),
      netRevenueUsd: Number((Number(v.netCents) / 100).toFixed(2)),
    })),
    aiModels: aiModelRows.map((m) => {
      const jobs = Number(m.jobs);
      const failedJobs = Number(m.failedJobs);
      return {
        modelCode: m.modelCode,
        kind: m.kind,
        jobs,
        failedJobs,
        failureRatePct: jobs > 0 ? Number(((failedJobs / jobs) * 100).toFixed(1)) : 0,
        creditsSpent: Number(m.creditsSpent),
        estimatedCostUsd: Number((Number(m.costMicroUsd) / 1_000_000).toFixed(4)),
      };
    }),
    aiByKind: [...byKindMap.entries()].map(([kind, stats]) => ({
      kind,
      jobs: stats.jobs,
      creditsSpent: stats.creditsSpent,
      estimatedCostUsd: Number((stats.costMicroUsd / 1_000_000).toFixed(4)),
    })),
    topupPacks: topupRows.map((t) => ({
      code: t.code,
      orders: Number(t.orders),
      revenueUsd: Number((Number(t.revenueCents) / 100).toFixed(2)),
      creditsSold: Number(t.creditsSold),
    })),
    engagement: {
      activeUniverses: Number(uniCount?.c ?? 0),
      stories: Number(storyCount?.c ?? 0),
      trailersGenerated: Number(trailerCount?.c ?? 0),
      rendersCompleted: Number(renderCount?.c ?? 0),
      publishedPortfolios: Number(portfolioStats?.c ?? 0),
      portfolioViews: Number(portfolioStats?.views ?? 0),
      providerKeysTotal: Number(elKeyStats?.total ?? 0),
      providerKeysHealthy: Number(elKeyStats?.healthy ?? 0),
      elevenlabsKeysTotal: Number(elKeyStats?.elTotal ?? 0),
      elevenlabsKeysHealthy: Number(elKeyStats?.elHealthy ?? 0),
    },
    recentOnboarding: recentOnboardingRows.map((r) => ({
      ...r,
      completedAt: r.completedAt.toISOString(),
    })),
  };
}
