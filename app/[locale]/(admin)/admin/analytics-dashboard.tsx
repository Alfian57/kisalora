"use client";

import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { formatAppDateTime } from "@/lib/time/jakarta";
import type { AdminAnalyticsReport, AnalyticsRange } from "@/modules/admin/analytics";
import { AdminHeading, AdminStatus } from "./admin-ui";
import {
  AiUsageBarChart,
  BreakdownDonutChart,
  DiscoveryChannelChart,
  RevenueGrowthChart,
} from "./analytics-charts";
import styles from "./admin.module.css";

type AnalyticsTab = "overview" | "acquisition" | "monetization" | "ai";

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
  const [report, setReport] = useState<AdminAnalyticsReport>(initialReport);
  const [range, setRange] = useState<AnalyticsRange>(initialReport.range);
  const [tab, setTab] = useState<AnalyticsTab>("overview");
  const [loading, setLoading] = useState(false);

  async function switchRange(next: AnalyticsRange) {
    setRange(next);
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/admin/analytics?range=${next}`, { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as { data?: AdminAnalyticsReport };
        if (json.data) setReport(json.data);
      }
    } finally {
      setLoading(false);
    }
  }

  const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const kpiCards = [
    { label: "MRR", value: usd(report.kpis.mrrCents), sub: `ARR ${usd(report.kpis.arrCents)}` },
    { label: isId ? "Pendapatan Bersih" : "Net Revenue", value: usd(report.kpis.netRevenueCents), sub: `${isId ? "Diskon" : "Discounts"} ${usd(report.kpis.voucherDiscountCents)}` },
    { label: isId ? "Pelanggan Berbayar" : "Paid Subscribers", value: String(report.kpis.activePaidSubscribers), sub: `${report.kpis.freeToPaidRatePct}% ${isId ? "konversi" : "conversion"}` },
    { label: isId ? "Total Pengguna" : "Total Users", value: String(report.kpis.totalUsers), sub: `+${report.kpis.newUsersInRange} (${range})` },
    { label: isId ? "Selesai Onboarding" : "Onboarding Rate", value: `${report.kpis.onboardingCompletionPct}%`, sub: `${report.kpis.onboardingCompleted} ${isId ? "respon" : "completed"}` },
    { label: isId ? "Margin Kotor AI" : "Est. Gross Margin", value: `${report.kpis.estimatedGrossMarginPct}%`, sub: `API $${(report.kpis.estimatedApiCostMicroUsd / 1_000_000).toFixed(2)}` },
  ];

  return (
    <div className={styles.pageStack}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <AdminHeading icon="layers" title={title} description={description} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {(["7d", "30d", "90d", "365d", "all"] as const).map((r) => (
            <button
              key={r}
              type="button"
              className={range === r ? workspace.primary : workspace.secondary}
              disabled={loading}
              onClick={() => void switchRange(r)}
            >
              {r.toUpperCase()}
            </button>
          ))}
          <a className={workspace.secondary} href={`/api/v1/admin/analytics/export?range=${range}&dataset=onboarding`}>
            <Icon name="download" size={14} />CSV {isId ? "Onboarding" : "Onboarding"}
          </a>
          <a className={workspace.secondary} href={`/api/v1/admin/analytics/export?range=${range}&dataset=revenue`}>
            <Icon name="download" size={14} />CSV {isId ? "Pendapatan" : "Revenue"}
          </a>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "0.75rem" }}>
        {kpiCards.map((card) => (
          <article key={card.label} className={workspace.panel} style={{ padding: "0.95rem 1.05rem" }}>
            <small className={styles.muted}>{card.label}</small>
            <div style={{ fontSize: "1.45rem", fontWeight: 700, color: "#DFBE78", margin: "4px 0" }}>{card.value}</div>
            <small className={styles.muted}>{card.sub}</small>
          </article>
        ))}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }} role="tablist">
        {(
          [
            ["overview", isId ? "Ringkasan & Pertumbuhan" : "Overview & Revenue"],
            ["acquisition", isId ? "Akuisisi & Onboarding" : "Acquisition & Onboarding"],
            ["monetization", isId ? "Voucher & Top-Up" : "Vouchers & Top-Ups"],
            ["ai", isId ? "Ekonomi AI & Produk" : "AI Economics & Product"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? workspace.primary : workspace.secondary}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <div style={{ display: "grid", gap: "1rem" }}>
          <section className={workspace.panel} style={{ padding: "1.1rem" }}>
            <h2 className={styles.sectionTitle}>{isId ? "Tren Pendapatan & Pendaftaran (Asia/Jakarta)" : "Revenue & Signups Trend (Asia/Jakarta)"}</h2>
            <RevenueGrowthChart
              data={report.revenueSeries}
              labels={{
                subscription: isId ? "Langganan (USD)" : "Subscriptions (USD)",
                topup: isId ? "Top-Up (USD)" : "Top-Ups (USD)",
                signups: isId ? "Pendaftar Baru" : "New Signups",
              }}
            />
          </section>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: "1rem" }}>
            <section className={workspace.panel} style={{ padding: "1.1rem" }}>
              <h3 className={styles.sectionTitle}>{isId ? "Distribusi Bahasa (Locale)" : "Locale Distribution"}</h3>
              <BreakdownDonutChart data={report.localeSplit.map((l) => ({ name: l.locale.toUpperCase(), value: l.count }))} />
            </section>
            <section className={workspace.panel} style={{ padding: "1.1rem" }}>
              <h3 className={styles.sectionTitle}>{isId ? "Metode Login (Email vs Google)" : "Auth Providers (Email vs Google)"}</h3>
              <BreakdownDonutChart data={report.authProviderSplit.map((a) => ({ name: a.provider, value: a.count }))} />
            </section>
          </div>
        </div>
      )}

      {tab === "acquisition" && (
        <div style={{ display: "grid", gap: "1rem" }}>
          <section className={workspace.panel} style={{ padding: "1.1rem" }}>
            <h2 className={styles.sectionTitle}>{isId ? "Dari Mana User Mengenal Kisalora (Discovery Sources)" : "How Users Discovered Kisalora"}</h2>
            <DiscoveryChannelChart
              data={report.discoverySources}
              labels={{ users: isId ? "Total User" : "Users", paid: isId ? "Konversi Berbayar" : "Paid Conversions" }}
            />
          </section>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "1rem" }}>
            <section className={workspace.panel} style={{ padding: "1rem" }}>
              <h3 className={styles.sectionTitle}>{isId ? "Peran Kreator" : "Creator Roles"}</h3>
              <BreakdownDonutChart data={report.creatorRoles.map((r) => ({ name: r.role, value: r.count }))} />
            </section>
            <section className={workspace.panel} style={{ padding: "1rem" }}>
              <h3 className={styles.sectionTitle}>{isId ? "Format Konten Utama" : "Primary Format"}</h3>
              <BreakdownDonutChart data={report.primaryFormats.map((f) => ({ name: f.format, value: f.count }))} />
            </section>
            <section className={workspace.panel} style={{ padding: "1rem" }}>
              <h3 className={styles.sectionTitle}>{isId ? "Funnel Referral" : "Referral Funnel"}</h3>
              <dl className={styles.voucherStatsGrid}>
                <div><dt>{isId ? "Terkait" : "Attributed"}</dt><dd>{report.referralFunnel.totalAttributed}</dd></div>
                <div><dt>{isId ? "Berhadiah" : "Rewarded"}</dt><dd>{report.referralFunnel.rewarded}</dd></div>
                <div><dt>{isId ? "Tinjau" : "Hold Review"}</dt><dd>{report.referralFunnel.heldForReview}</dd></div>
                <div><dt>{isId ? "Kredit Diberikan" : "Credits Awarded"}</dt><dd>{report.referralFunnel.creditsAwarded}</dd></div>
              </dl>
            </section>
          </div>

          <section className={workspace.panel} style={{ padding: "1rem", overflowX: "auto" }}>
            <h3 className={styles.sectionTitle}>{isId ? "Respon Survei Onboarding Terbaru" : "Recent Onboarding Responses"}</h3>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid #2A3530" }}>
                  <th style={{ padding: "0.5rem" }}>{isId ? "Waktu (UTC+7)" : "Completed (UTC+7)"}</th>
                  <th style={{ padding: "0.5rem" }}>{isId ? "Pengguna" : "User"}</th>
                  <th style={{ padding: "0.5rem" }}>{isId ? "Sumber" : "Source"}</th>
                  <th style={{ padding: "0.5rem" }}>{isId ? "Peran" : "Role"}</th>
                  <th style={{ padding: "0.5rem" }}>{isId ? "Pengalaman" : "Experience"}</th>
                  <th style={{ padding: "0.5rem" }}>{isId ? "Format" : "Format"}</th>
                  <th style={{ padding: "0.5rem" }}>{isId ? "Tim" : "Team"}</th>
                </tr>
              </thead>
              <tbody>
                {report.recentOnboarding.map((row) => (
                  <tr key={row.userId} style={{ borderBottom: "1px solid #1E2622" }}>
                    <td style={{ padding: "0.5rem" }}>{formatAppDateTime(row.completedAt, fmtLocale)}</td>
                    <td style={{ padding: "0.5rem" }}>{row.name} ({row.email})</td>
                    <td style={{ padding: "0.5rem" }}>
                      {row.discoverySource}
                      {row.discoverySourceDetail ? ` — ${row.discoverySourceDetail}` : ""}
                    </td>
                    <td style={{ padding: "0.5rem" }}>{row.creatorRole}</td>
                    <td style={{ padding: "0.5rem" }}>{row.experienceLevel}</td>
                    <td style={{ padding: "0.5rem" }}>{row.primaryFormat}</td>
                    <td style={{ padding: "0.5rem" }}>{row.teamSize}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {tab === "monetization" && (
        <div style={{ display: "grid", gap: "1rem" }}>
          <section className={workspace.panel} style={{ padding: "1rem", overflowX: "auto" }}>
            <h2 className={styles.sectionTitle}>{isId ? "Performa Voucher" : "Voucher Performance"}</h2>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid #2A3530" }}>
                  <th style={{ padding: "0.5rem" }}>Code</th>
                  <th style={{ padding: "0.5rem" }}>{isId ? "Nama" : "Campaign"}</th>
                  <th style={{ padding: "0.5rem" }}>{isId ? "Klaim" : "Claims"}</th>
                  <th style={{ padding: "0.5rem" }}>{isId ? "Total Diskon" : "Total Discount"}</th>
                  <th style={{ padding: "0.5rem" }}>{isId ? "Pendapatan Bersih" : "Net Revenue"}</th>
                </tr>
              </thead>
              <tbody>
                {report.voucherPerformance.map((v) => (
                  <tr key={v.code} style={{ borderBottom: "1px solid #1E2622" }}>
                    <td style={{ padding: "0.5rem", fontFamily: "monospace" }}>
                      {v.code} {v.isFreePlanVoucher && <AdminStatus tone="warning">100% Free</AdminStatus>}
                    </td>
                    <td style={{ padding: "0.5rem" }}>{v.name}</td>
                    <td style={{ padding: "0.5rem" }}>{v.claims}</td>
                    <td style={{ padding: "0.5rem" }}>${v.discountUsd.toFixed(2)}</td>
                    <td style={{ padding: "0.5rem" }}>${v.netRevenueUsd.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className={workspace.panel} style={{ padding: "1rem" }}>
            <h2 className={styles.sectionTitle}>{isId ? "Penjualan Paket Top-Up" : "Credit Top-Up Sales"}</h2>
            <dl className={styles.voucherStatsGrid}>
              {report.topupPacks.map((p) => (
                <div key={p.code}>
                  <dt>{p.code.toUpperCase()}</dt>
                  <dd>{p.orders} orders · ${p.revenueUsd.toFixed(2)} ({p.creditsSold} cr)</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      )}

      {tab === "ai" && (
        <div style={{ display: "grid", gap: "1rem" }}>
          <section className={workspace.panel} style={{ padding: "1.1rem" }}>
            <h2 className={styles.sectionTitle}>{isId ? "Penggunaan AI per Kategori" : "AI Usage by Kind"}</h2>
            <AiUsageBarChart
              data={report.aiByKind}
              labels={{ jobs: isId ? "Jumlah Job" : "Jobs", credits: isId ? "Kredit Terpakai" : "Credits Spent" }}
            />
          </section>

          <section className={workspace.panel} style={{ padding: "1rem" }}>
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

          <section className={workspace.panel} style={{ padding: "1rem", overflowX: "auto" }}>
            <h3 className={styles.sectionTitle}>{isId ? "Ekonomi per Model AI" : "AI Model Unit Economics"}</h3>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid #2A3530" }}>
                  <th style={{ padding: "0.5rem" }}>Model</th>
                  <th style={{ padding: "0.5rem" }}>Kind</th>
                  <th style={{ padding: "0.5rem" }}>Jobs</th>
                  <th style={{ padding: "0.5rem" }}>Fail %</th>
                  <th style={{ padding: "0.5rem" }}>Credits</th>
                  <th style={{ padding: "0.5rem" }}>Est. Cost</th>
                </tr>
              </thead>
              <tbody>
                {report.aiModels.map((m) => (
                  <tr key={m.modelCode} style={{ borderBottom: "1px solid #1E2622" }}>
                    <td style={{ padding: "0.5rem", fontFamily: "monospace" }}>{m.modelCode}</td>
                    <td style={{ padding: "0.5rem" }}>{m.kind}</td>
                    <td style={{ padding: "0.5rem" }}>{m.jobs}</td>
                    <td style={{ padding: "0.5rem" }}>{m.failureRatePct}%</td>
                    <td style={{ padding: "0.5rem" }}>{m.creditsSpent}</td>
                    <td style={{ padding: "0.5rem" }}>${m.estimatedCostUsd.toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
}
