"use client";

import { useEffect, useRef, useState } from "react";
import { useBrowseUrl } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { AnalyticsPanelsSkeleton } from "@/app/studio-skeletons";
import { useClientPagination } from "@/app/use-client-pagination";
import workspace from "@/app/workspace.module.css";
import { formatAppDateTime } from "@/lib/time/jakarta";
import type { AdminAnalyticsReport, AnalyticsRange } from "@/modules/admin/analytics";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
import {
  AiUsageBarChart,
  BreakdownDonutChart,
  DiscoveryChannelChart,
  RevenueGrowthChart,
} from "./analytics-charts";
import styles from "./admin.module.css";

type AnalyticsTab = "overview" | "acquisition" | "monetization" | "ai";
const ANALYTICS_RANGES: readonly AnalyticsRange[] = ["7d", "30d", "90d", "365d", "all"];
const ANALYTICS_TABS: readonly AnalyticsTab[] = ["overview", "acquisition", "monetization", "ai"];

function parseRange(value: string | null, fallback: AnalyticsRange): AnalyticsRange {
  return ANALYTICS_RANGES.includes(value as AnalyticsRange) ? (value as AnalyticsRange) : fallback;
}

function parseTab(value: string | null): AnalyticsTab {
  return ANALYTICS_TABS.includes(value as AnalyticsTab) ? (value as AnalyticsTab) : "overview";
}

export function AdminAnalyticsDashboard({
  initialReport,
  locale,
  title,
  description,
}: {
  initialReport: AdminAnalyticsReport;
  locale: string;
  title: string;
  description: string;
}) {
  const isId = locale === "id";
  const fmtLocale = isId ? "id" : "en";
  const { params, pushLocal } = useBrowseUrl();
  const range = parseRange(params.get("range"), initialReport.range);
  const tab = parseTab(params.get("tab"));

  const [report, setReport] = useState<AdminAnalyticsReport>(initialReport);
  const [loading, setLoading] = useState(false);
  const loadedRangeRef = useRef<AnalyticsRange>(initialReport.range);
  const pagedOnboarding = useClientPagination(report.recentOnboarding, 15, "page");
  const pagedVouchers = useClientPagination(report.voucherPerformance, 15, "page");
  const pagedModels = useClientPagination(report.aiModels, 15, "page");

  useEffect(() => {
    if (range === loadedRangeRef.current) return;
    const controller = new AbortController();
    setLoading(true);
    void fetch(`/api/v1/admin/analytics?range=${range}`, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return;
        const json = (await res.json()) as { data?: AdminAnalyticsReport };
        if (json.data && !controller.signal.aborted) {
          loadedRangeRef.current = range;
          setReport(json.data);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [range]);

  const usd = (cents: number) =>
    `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const emptyChartLabel = isId ? "Belum ada data untuk rentang ini" : "No data for this range yet";

  const kpiCards = [
    { label: "MRR", value: usd(report.kpis.mrrCents), sub: `ARR ${usd(report.kpis.arrCents)}`, accent: true },
    { label: isId ? "Pendapatan Bersih" : "Net Revenue", value: usd(report.kpis.netRevenueCents), sub: `${isId ? "Diskon" : "Discounts"} ${usd(report.kpis.voucherDiscountCents)}`, accent: true },
    { label: isId ? "Pelanggan Berbayar" : "Paid Subscribers", value: String(report.kpis.activePaidSubscribers), sub: `${report.kpis.freeToPaidRatePct}% ${isId ? "konversi" : "conversion"}` },
    { label: isId ? "Total Pengguna" : "Total Users", value: String(report.kpis.totalUsers), sub: `+${report.kpis.newUsersInRange} (${range})` },
    { label: isId ? "Selesai Onboarding" : "Onboarding Rate", value: `${report.kpis.onboardingCompletionPct}%`, sub: `${report.kpis.onboardingCompleted} ${isId ? "respon" : "completed"}` },
    { label: isId ? "Margin Kotor AI" : "Est. Gross Margin", value: `${report.kpis.estimatedGrossMarginPct}%`, sub: `API $${(report.kpis.estimatedApiCostMicroUsd / 1_000_000).toFixed(2)}` },
  ];

  const tabItems: ReadonlyArray<{ id: AnalyticsTab; label: string }> = [
    { id: "overview", label: isId ? "Ringkasan & Pertumbuhan" : "Overview & Revenue" },
    { id: "acquisition", label: isId ? "Akuisisi & Onboarding" : "Acquisition & Onboarding" },
    { id: "monetization", label: isId ? "Voucher & Top-Up" : "Vouchers & Top-Ups" },
    { id: "ai", label: isId ? "Ekonomi AI & Produk" : "AI Economics & Product" },
  ];

  return (
    <div className={styles.pageStack}>
      <AdminHeading
        title={title}
        description={description}
        action={(
          <>
            <a className={workspace.secondary} href={`/api/v1/admin/analytics/export?range=${range}&dataset=onboarding`}>
              <Icon name="download" size={14} />CSV Onboarding
            </a>
            <a className={workspace.secondary} href={`/api/v1/admin/analytics/export?range=${range}&dataset=revenue`}>
              <Icon name="download" size={14} />CSV {isId ? "Pendapatan" : "Revenue"}
            </a>
            <a className={workspace.secondary} href={`/api/v1/admin/analytics/export?range=${range}&dataset=refunds`}>
              <Icon name="download" size={14} />CSV Refund
            </a>
          </>
        )}
      />

      <dl className={styles.analyticsKpiGrid} aria-busy={loading}>
        {kpiCards.map((card) => (
          <div key={card.label} className={styles.metric}>
            <dt>{card.label}</dt>
            <dd className={`${styles.metricValue} ${card.accent ? styles.metricValueAccent : ""}`}>{card.value}</dd>
            <dd className={styles.metricNote}>{card.sub}</dd>
          </div>
        ))}
      </dl>

      <div className={styles.toolbarRow}>
        <div className={styles.reviewTabs} role="tablist" aria-label={title}>
          {tabItems.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => pushLocal({ tab: item.id === "overview" ? null : item.id }, true)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className={styles.reviewTabs} role="group" aria-label={isId ? "Rentang waktu" : "Time range"}>
          {ANALYTICS_RANGES.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              disabled={loading}
              onClick={() => pushLocal({ range: r === "30d" ? null : r }, true)}
            >
              {r.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <AnalyticsPanelsSkeleton label={isId ? "Memuat analitik…" : "Loading analytics…"} />
      ) : tab === "overview" && (
        <div className={styles.sectionStack}>
          <section className={`${workspace.panel} ${styles.panelCard}`}>
            <h2 className={styles.sectionTitle}>
              {isId ? "Tren Pendapatan & Pendaftaran (Asia/Jakarta)" : "Revenue & Signups Trend (Asia/Jakarta)"}
            </h2>
            <RevenueGrowthChart
              data={report.revenueSeries}
              emptyLabel={emptyChartLabel}
              labels={{
                subscription: isId ? "Langganan (USD)" : "Subscriptions (USD)",
                topup: isId ? "Top-Up (USD)" : "Top-Ups (USD)",
                signups: isId ? "Pendaftar Baru" : "New Signups",
              }}
            />
          </section>

          <div className={styles.twoColGrid}>
            <section className={`${workspace.panel} ${styles.panelCard}`}>
              <h3 className={styles.sectionTitle}>{isId ? "Distribusi Bahasa (Locale)" : "Locale Distribution"}</h3>
              <BreakdownDonutChart
                data={report.localeSplit.map((l) => ({ name: l.locale.toUpperCase(), value: l.count }))}
                emptyLabel={emptyChartLabel}
              />
            </section>
            <section className={`${workspace.panel} ${styles.panelCard}`}>
              <h3 className={styles.sectionTitle}>{isId ? "Metode Login (Email vs Google)" : "Auth Providers (Email vs Google)"}</h3>
              <BreakdownDonutChart
                data={report.authProviderSplit.map((a) => ({ name: a.provider, value: a.count }))}
                emptyLabel={emptyChartLabel}
              />
            </section>
          </div>
        </div>
      )}

      {!loading && tab === "acquisition" && (
        <div className={styles.sectionStack}>
          <section className={`${workspace.panel} ${styles.panelCard}`}>
            <h2 className={styles.sectionTitle}>
              {isId ? "Sumber Penemuan Kisalora" : "How Users Discovered Kisalora"}
            </h2>
            <DiscoveryChannelChart
              data={report.discoverySources}
              emptyLabel={emptyChartLabel}
              labels={{ users: isId ? "Total User" : "Users", paid: isId ? "Konversi Berbayar" : "Paid Conversions" }}
            />
          </section>

          <div className={styles.threeColGrid}>
            <section className={`${workspace.panel} ${styles.panelCard}`}>
              <h3 className={styles.sectionTitle}>{isId ? "Peran Kreator" : "Creator Roles"}</h3>
              <BreakdownDonutChart
                data={report.creatorRoles.map((r) => ({ name: r.role, value: r.count }))}
                emptyLabel={emptyChartLabel}
              />
            </section>
            <section className={`${workspace.panel} ${styles.panelCard}`}>
              <h3 className={styles.sectionTitle}>{isId ? "Format Konten Utama" : "Primary Format"}</h3>
              <BreakdownDonutChart
                data={report.primaryFormats.map((f) => ({ name: f.format, value: f.count }))}
                emptyLabel={emptyChartLabel}
              />
            </section>
            <section className={`${workspace.panel} ${styles.panelCard}`}>
              <h3 className={styles.sectionTitle}>{isId ? "Funnel Referral" : "Referral Funnel"}</h3>
              <dl className={styles.keyValueList}>
                <div className={styles.keyValueRow}><dt>{isId ? "Terkait" : "Attributed"}</dt><dd>{report.referralFunnel.totalAttributed}</dd></div>
                <div className={styles.keyValueRow}><dt>{isId ? "Berhadiah" : "Rewarded"}</dt><dd>{report.referralFunnel.rewarded}</dd></div>
                <div className={styles.keyValueRow}><dt>{isId ? "Tinjau" : "Hold Review"}</dt><dd>{report.referralFunnel.heldForReview}</dd></div>
                <div className={styles.keyValueRow}><dt>{isId ? "Kredit Diberikan" : "Credits Awarded"}</dt><dd>{report.referralFunnel.creditsAwarded}</dd></div>
              </dl>
            </section>
          </div>

          <section className={styles.sectionStack}>
            <h3 className={styles.sectionTitle}>{isId ? "Respon Survei Onboarding Terbaru" : "Recent Onboarding Responses"}</h3>
            {report.recentOnboarding.length ? (
              <>
                <div className={styles.tableCard}>
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">{isId ? "Waktu (UTC+7)" : "Completed (UTC+7)"}</th>
                        <th scope="col">{isId ? "Pengguna" : "User"}</th>
                        <th scope="col">{isId ? "Sumber" : "Source"}</th>
                        <th scope="col">{isId ? "Peran" : "Role"}</th>
                        <th scope="col">{isId ? "Pengalaman" : "Experience"}</th>
                        <th scope="col">{isId ? "Format" : "Format"}</th>
                        <th scope="col">{isId ? "Tim" : "Team"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedOnboarding.items.map((row) => (
                        <tr key={row.userId}>
                          <td className={styles.tableDate}>{formatAppDateTime(row.completedAt, fmtLocale)}</td>
                          <td>
                            <div className={styles.tableUserCell}>
                              <strong>{row.name}</strong>
                              <span className={styles.tableSubtext}>{row.email}</span>
                            </div>
                          </td>
                          <td>
                            {row.discoverySource}
                            {row.discoverySourceDetail ? ` — ${row.discoverySourceDetail}` : ""}
                          </td>
                          <td>{row.creatorRole}</td>
                          <td>{row.experienceLevel}</td>
                          <td>{row.primaryFormat}</td>
                          <td>{row.teamSize}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <StudioPagination
                  local
                  page={pagedOnboarding.pagination.page}
                  totalPages={pagedOnboarding.pagination.totalPages}
                  total={pagedOnboarding.pagination.total}
                  pageSize={pagedOnboarding.pagination.pageSize}
                  itemCount={pagedOnboarding.items.length}
                />
              </>
            ) : (
              <AdminEmpty icon="users" title={isId ? "Belum ada respon onboarding" : "No onboarding responses yet"} />
            )}
          </section>
        </div>
      )}

      {!loading && tab === "monetization" && (
        <div className={styles.sectionStack}>
          <section className={styles.sectionStack}>
            <h2 className={styles.sectionTitle}>{isId ? "Performa Voucher" : "Voucher Performance"}</h2>
            {report.voucherPerformance.length ? (
              <>
                <div className={styles.tableCard}>
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">{isId ? "Kode" : "Code"}</th>
                        <th scope="col">{isId ? "Nama" : "Campaign"}</th>
                        <th scope="col" className={styles.tableAmount}>{isId ? "Klaim" : "Claims"}</th>
                        <th scope="col" className={styles.tableAmount}>{isId ? "Total Diskon" : "Total Discount"}</th>
                        <th scope="col" className={styles.tableAmount}>{isId ? "Pendapatan Bersih" : "Net Revenue"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedVouchers.items.map((v) => (
                        <tr key={v.code}>
                          <td>
                            <span className={styles.inlineActionRow}>
                              <span className={styles.tableMono}>{v.code}</span>
                              {v.isFreePlanVoucher && <AdminStatus tone="warning">100% Free</AdminStatus>}
                            </span>
                          </td>
                          <td>{v.name}</td>
                          <td className={styles.tableAmount}>{v.claims}</td>
                          <td className={styles.tableAmount}>${v.discountUsd.toFixed(2)}</td>
                          <td className={styles.tableAmount}>${v.netRevenueUsd.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <StudioPagination
                  local
                  page={pagedVouchers.pagination.page}
                  totalPages={pagedVouchers.pagination.totalPages}
                  total={pagedVouchers.pagination.total}
                  pageSize={pagedVouchers.pagination.pageSize}
                  itemCount={pagedVouchers.items.length}
                />
              </>
            ) : (
              <AdminEmpty icon="tag" title={isId ? "Belum ada klaim voucher" : "No voucher redemptions yet"} />
            )}
          </section>

          <section className={`${workspace.panel} ${styles.panelCard}`}>
            <h2 className={styles.sectionTitle}>{isId ? "Penjualan Paket Top-Up" : "Credit Top-Up Sales"}</h2>
            {report.topupPacks.length ? (
              <dl className={styles.voucherStatsGrid}>
                {report.topupPacks.map((p) => (
                  <div key={p.code}>
                    <dt>{p.code.toUpperCase()}</dt>
                    <dd>{p.orders} orders · ${p.revenueUsd.toFixed(2)} ({p.creditsSold} cr)</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <AdminEmpty icon="wallet" title={isId ? "Belum ada penjualan top-up" : "No top-up sales yet"} compact />
            )}
          </section>
        </div>
      )}

      {!loading && tab === "ai" && (
        <div className={styles.sectionStack}>
          <section className={`${workspace.panel} ${styles.panelCard}`}>
            <h2 className={styles.sectionTitle}>{isId ? "Penggunaan AI per Kategori" : "AI Usage by Kind"}</h2>
            <AiUsageBarChart
              data={report.aiByKind}
              emptyLabel={emptyChartLabel}
              labels={{ jobs: isId ? "Jumlah Job" : "Jobs", credits: isId ? "Kredit Terpakai" : "Credits Spent" }}
            />
          </section>

          <section className={`${workspace.panel} ${styles.panelCard}`}>
            <h2 className={styles.sectionTitle}>{isId ? "Aktivitas Produk & Kesehatan Provider" : "Product Engagement & Provider Health"}</h2>
            <dl className={styles.voucherStatsGrid}>
              <div><dt>{isId ? "Universe" : "Universes"}</dt><dd>{report.engagement.activeUniverses}</dd></div>
              <div><dt>{isId ? "Cerita" : "Stories"}</dt><dd>{report.engagement.stories}</dd></div>
              <div><dt>{isId ? "Trailer / Iklan" : "Trailers / Ads"}</dt><dd>{report.engagement.trailersGenerated}</dd></div>
              <div><dt>{isId ? "Render MP4" : "MP4 Renders"}</dt><dd>{report.engagement.rendersCompleted}</dd></div>
              <div><dt>{isId ? "Portofolio" : "Portfolios"}</dt><dd>{report.engagement.publishedPortfolios} ({report.engagement.portfolioViews} views)</dd></div>
              <div><dt>{isId ? "Kredensial Provider AI" : "AI Provider Credentials"}</dt><dd>{report.engagement.providerKeysHealthy} / {report.engagement.providerKeysTotal} {isId ? "sehat" : "healthy"}</dd></div>
            </dl>
          </section>

          <section className={styles.sectionStack}>
            <h3 className={styles.sectionTitle}>{isId ? "Ekonomi per Model AI" : "AI Model Unit Economics"}</h3>
            {report.aiModels.length ? (
              <>
                <div className={styles.tableCard}>
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Model</th>
                        <th scope="col">{isId ? "Jenis" : "Kind"}</th>
                        <th scope="col" className={styles.tableAmount}>Jobs</th>
                        <th scope="col" className={styles.tableAmount}>{isId ? "Gagal %" : "Fail %"}</th>
                        <th scope="col" className={styles.tableAmount}>{isId ? "Kredit" : "Credits"}</th>
                        <th scope="col" className={styles.tableAmount}>{isId ? "Est. Biaya" : "Est. Cost"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedModels.items.map((m) => (
                        <tr key={m.modelCode}>
                          <td><span className={styles.tableMono}>{m.modelCode}</span></td>
                          <td>{m.kind}</td>
                          <td className={styles.tableAmount}>{m.jobs}</td>
                          <td className={styles.tableAmount}>{m.failureRatePct}%</td>
                          <td className={styles.tableAmount}>{m.creditsSpent}</td>
                          <td className={styles.tableAmount}>${m.estimatedCostUsd.toFixed(4)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <StudioPagination
                  local
                  page={pagedModels.pagination.page}
                  totalPages={pagedModels.pagination.totalPages}
                  total={pagedModels.pagination.total}
                  pageSize={pagedModels.pagination.pageSize}
                  itemCount={pagedModels.items.length}
                />
              </>
            ) : (
              <AdminEmpty icon="sliders" title={isId ? "Belum ada data penggunaan model" : "No model usage data yet"} />
            )}
          </section>
        </div>
      )}
    </div>
  );
}
