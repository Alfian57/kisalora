"use client";

import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { formatAppDate } from "@/lib/time/jakarta";
import type { AdminProviderSnapshot } from "@/modules/admin/ai-providers";
import { AdminStatus } from "../admin-ui";
import styles from "../admin.module.css";

function formatUsd(microUsd: number | null | undefined): string {
  if (microUsd === null || microUsd === undefined) return "—";
  return `$${(microUsd / 1_000_000).toFixed(microUsd >= 1_000_000 ? 2 : 4)}`;
}

function BudgetMeter({
  label,
  committed,
  reserved,
  limit,
  isId,
}: {
  label: string;
  committed: number;
  reserved: number;
  limit: number | null;
  isId: boolean;
}) {
  const total = committed + reserved;
  const pct = limit && limit > 0 ? Math.min(100, Math.round((total / limit) * 100)) : 0;
  const tone = pct >= 90 ? "danger" : pct >= 70 ? "warning" : undefined;

  return (
    <div className={styles.budgetMeter}>
      <div className={styles.budgetMeterHead}>
        <span className={styles.budgetMeterLabel}>{label}</span>
        <span className={styles.budgetMeterValues}>
          <strong>{formatUsd(total)}</strong>
          <span className={styles.muted}>
            {" / "}
            {limit ? formatUsd(limit) : (isId ? "Belum diatur" : "Not set")}
          </span>
        </span>
      </div>
      <div className={styles.budgetMeterTrack} aria-hidden="true">
        <div
          className={styles.budgetMeterFill}
          data-tone={tone}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className={styles.budgetMeterFoot}>
        <span>{isId ? "Tercatat" : "Committed"}: {formatUsd(committed)}</span>
        <span>{isId ? "Reservasi aktif" : "Reserved"}: {formatUsd(reserved)}</span>
      </div>
    </div>
  );
}

export function ProviderBillingCard({
  snapshot,
  isId,
  onViewLogs,
}: {
  snapshot: AdminProviderSnapshot;
  isId: boolean;
  onViewLogs?: () => void;
}) {
  const { provider, config, spend, keys, models } = snapshot;
  const activeKey = keys.find((k) => k.isActivePointer) ?? keys.find((k) => k.enabled) ?? null;
  const isCreditPool = config.billingMode === "credit_pool";
  const isNexabot = provider === "nexabot";

  return (
    <section className={`${workspace.panel} ${styles.panelCard}`}>
      <header className={styles.aiCardHeader}>
        <div className={styles.aiCardIntro}>
          <h3 className={styles.aiCardTitle}>
            <Icon name="wallet" size={17} />
            <span>{isId ? "Billing & Pengendalian Anggaran" : "Billing & Budget Guardrails"}</span>
          </h3>
          <p className={styles.cardSubtext}>
            {isNexabot
              ? (isId ? "Saldo prabayar NexaBot (Regular Credit, Premium Credit, atau paket API Unlimited) + batas anggaran internal." : "NexaBot prepaid wallet (Regular Credit, Premium Credit, or API Unlimited pass) plus server-side budget guardrails.")
              : isCreditPool
                ? (isId ? "Langganan paket Creator dengan saldo kredit provider + batas anggaran internal." : "Creator subscription credit pool plus server-side internal budget guardrails.")
                : (isId ? "Tagihan postpaid (pay-as-you-go) — dikendalikan ketat oleh batas anggaran server Kisalora." : "Postpaid pay-as-you-go billing — strictly capped server-side by Kisalora budget guardrails.")}
          </p>
        </div>
        <div className={styles.aiCardActions}>
          <AdminStatus tone={isCreditPool ? "success" : "warning"}>
            {isCreditPool ? (isId ? "Pool Kredit" : "Credit Pool") : "Postpaid"}
          </AdminStatus>
          <span className={styles.aiModeSep} aria-hidden="true">·</span>
          <AdminStatus tone="neutral">
            {models.enabled} / {models.total} {isId ? "model aktif" : "models enabled"}
          </AdminStatus>
          {onViewLogs && (
            <button
              type="button"
              className={`${workspace.secondary} ${styles.aiActionBtn}`}
              onClick={onViewLogs}
            >
              <Icon name="clock" size={14} />
              {isId ? "Lihat Log" : "View Logs"}
            </button>
          )}
        </div>
      </header>

      {isNexabot ? (
        <dl className={styles.aiKpiGrid}>
          <div className={styles.aiKpiTile}>
            <dt>{isId ? "Status Paket API" : "API Plan Status"}</dt>
            <dd>{activeKey?.cachedTier ?? "—"}</dd>
          </div>
          <div className={styles.aiKpiTile}>
            <dt>{isId ? "Regular Credit" : "Regular Credits"}</dt>
            <dd>
              {typeof activeKey?.credentialMetadata?.nexabotRegularCredit === "number"
                ? activeKey.credentialMetadata.nexabotRegularCredit.toLocaleString(isId ? "id-ID" : "en-US", { maximumFractionDigits: 2 })
                : "—"}
            </dd>
          </div>
          <div className={styles.aiKpiTile}>
            <dt>{isId ? "Premium Credit (Muse 2)" : "Premium Credit (Muse 2)"}</dt>
            <dd>
              {typeof activeKey?.credentialMetadata?.nexabotPremiumCredit === "number"
                ? activeKey.credentialMetadata.nexabotPremiumCredit.toLocaleString(isId ? "id-ID" : "en-US", { maximumFractionDigits: 2 })
                : "—"}
            </dd>
          </div>
          <div className={styles.aiKpiTile}>
            <dt>{isId ? "Batas Maks / Job" : "Max Cost / Job"}</dt>
            <dd>{formatUsd(spend.maxJobMicroUsd)}</dd>
          </div>
        </dl>
      ) : isCreditPool ? (
        <dl className={styles.aiKpiGrid}>
          <div className={styles.aiKpiTile}>
            <dt>{isId ? "Paket ElevenLabs" : "ElevenLabs Tier"}</dt>
            <dd>{activeKey?.cachedTier ?? "—"}</dd>
          </div>
          <div className={styles.aiKpiTile}>
            <dt>{isId ? "Sisa Kredit Provider" : "Provider Credits Left"}</dt>
            <dd>
              {activeKey && activeKey.cachedRemainingCredits !== null
                ? activeKey.cachedRemainingCredits.toLocaleString(isId ? "id-ID" : "en-US")
                : "—"}
              {activeKey && activeKey.cachedCreditLimit !== null
                ? ` / ${activeKey.cachedCreditLimit.toLocaleString(isId ? "id-ID" : "en-US")}`
                : ""}
            </dd>
          </div>
          <div className={styles.aiKpiTile}>
            <dt>{isId ? "Reset Berikutnya" : "Next Reset"}</dt>
            <dd>
              {activeKey?.cachedNextResetAt
                ? formatAppDate(activeKey.cachedNextResetAt, isId ? "id" : "en")
                : "—"}
            </dd>
          </div>
          <div className={styles.aiKpiTile}>
            <dt>{isId ? "Batas Maks / Job" : "Max Cost / Job"}</dt>
            <dd>{formatUsd(spend.maxJobMicroUsd)}</dd>
          </div>
        </dl>
      ) : (
        <dl className={styles.aiKpiGrid}>
          <div className={styles.aiKpiTile}>
            <dt>{isId ? "Batas Maks / Job" : "Max Cost / Job"}</dt>
            <dd>{formatUsd(spend.maxJobMicroUsd)}</dd>
          </div>
          <div className={styles.aiKpiTile}>
            <dt>{isId ? "Hari Ini (Total)" : "Today (Total)"}</dt>
            <dd>{formatUsd(spend.todayCommittedMicroUsd + spend.todayReservedMicroUsd)}</dd>
          </div>
          <div className={styles.aiKpiTile}>
            <dt>{isId ? "Bulan Ini (Total)" : "This Month (Total)"}</dt>
            <dd>{formatUsd(spend.monthCommittedMicroUsd + spend.monthReservedMicroUsd)}</dd>
          </div>
          <div className={styles.aiKpiTile}>
            <dt>{isId ? "Region Aktif" : "Active Region"}</dt>
            <dd><code className={styles.tableMono}>{config.region}</code></dd>
          </div>
        </dl>
      )}

      <div className={styles.budgetGrid}>
        <BudgetMeter
          label={isId ? "Anggaran Harian (UTC+7)" : "Daily Budget (UTC+7)"}
          committed={spend.todayCommittedMicroUsd}
          reserved={spend.todayReservedMicroUsd}
          limit={spend.dailyBudgetMicroUsd}
          isId={isId}
        />
        <BudgetMeter
          label={isId ? "Anggaran Bulanan (UTC+7)" : "Monthly Budget (UTC+7)"}
          committed={spend.monthCommittedMicroUsd}
          reserved={spend.monthReservedMicroUsd}
          limit={spend.monthlyBudgetMicroUsd}
          isId={isId}
        />
      </div>
    </section>
  );
}
