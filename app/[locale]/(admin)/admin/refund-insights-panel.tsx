"use client";

import { useBrowseUrl } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { formatAppDateTime } from "@/lib/time/jakarta";
import type messages from "@/messages/en.json";
import type { RefundInsightsReport } from "@/modules/billing/refund-contracts";
import { AdminEmpty, AdminStatus } from "./admin-ui";
import styles from "./admin.module.css";

type RefundsCopy = typeof messages.admin.refunds;
type ReasonsCopy = typeof messages.billing.refundReasons;
type StatusCopy = typeof messages.billing.refundStatus;

const RANGES: ReadonlyArray<RefundInsightsReport["range"]> = ["7d", "30d", "90d", "365d", "all"];

export function AdminRefundInsightsPanel({
  report,
  copy,
  reasonsCopy,
  statusCopy,
  locale,
}: {
  report: RefundInsightsReport;
  copy: RefundsCopy;
  reasonsCopy: ReasonsCopy;
  statusCopy: StatusCopy;
  locale: "en" | "id";
}) {
  const { pushLocal } = useBrowseUrl();
  const usd = (cents: number) =>
    `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const altLabels: Record<string, string> = {
    cancel_auto_renew: copy.altCancelAutoRenew,
    open_support_ticket: copy.altSupportTicket,
    keep_plan: copy.altKeepPlan,
    view_guide: copy.altViewGuide,
  };

  const kpis = [
    { label: copy.kpiFlowsOpened, value: String(report.funnel.flowsOpened), sub: `${report.funnel.reasonsSelected} ${copy.kpiReasonsSelected}` },
    { label: copy.kpiSaved, value: `${report.funnel.saveRatePct}%`, sub: `${report.funnel.alternativesChosen} ${copy.kpiAlternativesChosen}`, accent: true },
    { label: copy.kpiSubmitted, value: String(report.funnel.requestsSubmitted), sub: `${report.funnel.standardEligibleCount} std · ${report.funnel.exceptionCount} exc` },
    { label: copy.kpiRefunded, value: usd(report.funnel.totalRefundedCents), sub: `${report.funnel.approvedCount} ${copy.kpiApproved}`, accent: true },
    { label: copy.kpiPending, value: String(report.funnel.pendingCount), sub: `${report.funnel.rejectedCount} rej · ${report.funnel.withdrawnCount} wdn` },
  ];

  const maxReasonCount = Math.max(1, ...report.byReason.map((r) => r.requests));

  return (
    <section className={styles.sectionStack} aria-label={copy.insightsTab}>
      <div className={styles.toolbarRow}>
        <div className={styles.reviewTabs} role="group" aria-label={copy.rangeLabel}>
          {RANGES.map((r) => (
            <button
              aria-pressed={report.range === r}
              className={styles.refundRangeBtn}
              data-active={report.range === r || undefined}
              key={r}
              type="button"
              onClick={() => pushLocal({ tab: "insights", range: r })}
            >
              {r.toUpperCase()}
            </button>
          ))}
        </div>
        <a
          className={workspace.secondary}
          href={`/api/v1/admin/analytics/export?range=${report.range}&dataset=refunds`}
        >
          <Icon name="download" size={14} />
          {copy.exportCsv}
        </a>
      </div>

      <dl className={styles.analyticsKpiGrid}>
        {kpis.map((card) => (
          <div className={styles.metric} key={card.label}>
            <dt>{card.label}</dt>
            <dd className={`${styles.metricValue} ${card.accent ? styles.metricValueAccent : ""}`}>
              {card.value}
            </dd>
            <dd className={styles.metricNote}>{card.sub}</dd>
          </div>
        ))}
      </dl>

      <div className={styles.refundInsightsGrid}>
        <article className={workspace.panel}>
          <h2 className={styles.sectionTitle}>{copy.reasonsBreakdownTitle}</h2>
          <p className={styles.muted}>{copy.reasonsBreakdownSub}</p>
          <div className={styles.refundBarsList}>
            {report.byReason.map((row) => {
              const widthPct = row.requests > 0 ? Math.max(4, Math.round((row.requests / maxReasonCount) * 100)) : 0;
              return (
                <div className={styles.refundBarRow} key={row.category}>
                  <div className={styles.refundBarHead}>
                    <strong>{reasonsCopy[row.category].label}</strong>
                    <span>
                      {row.requests} ({row.sharePct}%) · {usd(row.refundedCents)}
                    </span>
                  </div>
                  <div className={styles.refundBarTrack} aria-hidden="true">
                    <span className={styles.refundBarFill} style={{ width: `${widthPct}%` }} />
                  </div>
                  <small className={styles.cardSubtext}>
                    {row.approved} ok · {row.pending} pend · {row.rejected} rej · {row.retentionMentions} {copy.mentionsLabel}
                  </small>
                </div>
              );
            })}
          </div>
        </article>

        <article className={workspace.panel}>
          <h2 className={styles.sectionTitle}>{copy.alternativesTitle}</h2>
          <p className={styles.muted}>{copy.alternativesSub}</p>
          <dl className={styles.moderationRecord}>
            {report.byAlternative.map((alt) => (
              <div key={alt.action}>
                <dt>{altLabels[alt.action] ?? alt.action}</dt>
                <dd>{alt.count} ({alt.sharePct}%)</dd>
              </div>
            ))}
          </dl>
        </article>
      </div>

      <section className={styles.sectionStack}>
        <h2 className={styles.sectionTitle}>{copy.recentFeedbackTitle}</h2>
        {report.recentFeedback.length ? (
          <div className={styles.tableCard} role="region" tabIndex={0} aria-label={copy.recentFeedbackTitle}>
            <table className={styles.accountTable}>
              <thead>
                <tr>
                  <th scope="col">{copy.colDate}</th>
                  <th scope="col">{copy.colUser}</th>
                  <th scope="col">{statusCopy.reasonLabel}</th>
                  <th scope="col">{copy.colFeedback}</th>
                  <th scope="col">{copy.colStatus}</th>
                  <th scope="col">{copy.colAmount}</th>
                </tr>
              </thead>
              <tbody>
                {report.recentFeedback.map((item) => (
                  <tr key={item.id}>
                    <td className={styles.tableDate}>{formatAppDateTime(item.createdAt, locale)}</td>
                    <td>{item.userEmail}</td>
                    <td>{reasonsCopy[item.reasonCategory].label}</td>
                    <td><p className={styles.appealExcerpt}>{item.reasonDetails}</p></td>
                    <td>
                      <AdminStatus
                        tone={
                          item.status === "REFUNDED"
                            ? "success"
                            : item.status === "PENDING_REVIEW" || item.status === "APPROVED_PROCESSING"
                              ? "warning"
                              : item.status === "REJECTED" || item.status === "FAILED"
                                ? "danger"
                                : "neutral"
                        }
                      >
                        {statusCopy.states[item.status]}
                      </AdminStatus>
                    </td>
                    <td>{usd(item.refundedAmountCents ?? item.priceCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <AdminEmpty icon="wallet" title={copy.emptyTitle} description={copy.emptyInsightsDescription} />
        )}
      </section>
    </section>
  );
}
