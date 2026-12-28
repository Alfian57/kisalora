"use client";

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
  const barColor = pct >= 90 ? "#C96A53" : pct >= 70 ? "#C9A15D" : "#569671";

  return (
    <div style={{ display: "grid", gap: "0.3rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.84rem" }}>
        <span>{label}</span>
        <span>
          <strong>{formatUsd(total)}</strong>
          {" / "}
          {limit ? formatUsd(limit) : (isId ? "Belum diatur" : "Not set")}
        </span>
      </div>
      <div
        aria-hidden="true"
        style={{
          height: 7,
          borderRadius: 999,
          background: "rgba(255,255,255,0.08)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${pct}%`,
            height: "100%",
            background: barColor,
            transition: "width 180ms ease",
          }}
        />
      </div>
      <small className={styles.muted}>
        {isId ? "Tercatat" : "Committed"}: {formatUsd(committed)} · {isId ? "Reservasi aktif" : "Reserved"}: {formatUsd(reserved)}
      </small>
    </div>
  );
}

export function ProviderBillingCard({
  snapshot,
  isId,
}: {
  snapshot: AdminProviderSnapshot;
  isId: boolean;
}) {
  const { config, spend, keys, models } = snapshot;
  const activeKey = keys.find((k) => k.isActivePointer) ?? keys.find((k) => k.enabled) ?? null;
  const isCreditPool = config.billingMode === "credit_pool";

  return (
    <section className={workspace.panel} style={{ padding: "1.1rem", display: "grid", gap: "0.9rem" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div>
          <h3 className={workspace.cardTitle} style={{ margin: 0 }}>
            {isId ? "Billing & Pengendalian Anggaran" : "Billing & Budget Guardrails"}
          </h3>
          <p className={styles.muted} style={{ margin: "0.2rem 0 0" }}>
            {isCreditPool
              ? (isId ? "Langganan paket Creator dengan saldo kredit provider + batas anggaran internal." : "Creator subscription credit pool plus server-side internal budget guardrails.")
              : (isId ? "Tagihan postpaid (pay-as-you-go) — dikendalikan ketat oleh batas anggaran server Kisalora." : "Postpaid pay-as-you-go billing — strictly capped server-side by Kisalora budget guardrails.")}
          </p>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <AdminStatus tone={isCreditPool ? "success" : "warning"}>
            {isCreditPool ? (isId ? "Pool Kredit" : "Credit Pool") : "Postpaid"}
          </AdminStatus>
          <AdminStatus tone="neutral">
            {models.enabled} / {models.total} {isId ? "model aktif" : "models enabled"}
          </AdminStatus>
        </div>
      </header>

      {isCreditPool && activeKey && (
        <dl className={styles.voucherStatsGrid}>
          <div>
            <dt>{isId ? "Paket ElevenLabs" : "ElevenLabs Tier"}</dt>
            <dd>{activeKey.cachedTier ?? "—"}</dd>
          </div>
          <div>
            <dt>{isId ? "Sisa Kredit Provider" : "Provider Credits Left"}</dt>
            <dd>
              {activeKey.cachedRemainingCredits !== null
                ? activeKey.cachedRemainingCredits.toLocaleString(isId ? "id-ID" : "en-US")
                : "—"}
              {activeKey.cachedCreditLimit !== null
                ? ` / ${activeKey.cachedCreditLimit.toLocaleString(isId ? "id-ID" : "en-US")}`
                : ""}
            </dd>
          </div>
          <div>
            <dt>{isId ? "Reset Berikutnya" : "Next Reset"}</dt>
            <dd>
              {activeKey.cachedNextResetAt
                ? formatAppDate(activeKey.cachedNextResetAt, isId ? "id" : "en")
                : "—"}
            </dd>
          </div>
          <div>
            <dt>{isId ? "Batas per Job" : "Max Cost / Job"}</dt>
            <dd>{formatUsd(spend.maxJobMicroUsd)}</dd>
          </div>
        </dl>
      )}

      {!isCreditPool && (
        <dl className={styles.voucherStatsGrid}>
          <div>
            <dt>{isId ? "Batas Maks / Job" : "Max Cost / Job"}</dt>
            <dd>{formatUsd(spend.maxJobMicroUsd)}</dd>
          </div>
          <div>
            <dt>{isId ? "Hari Ini (Total)" : "Today (Total)"}</dt>
            <dd>{formatUsd(spend.todayCommittedMicroUsd + spend.todayReservedMicroUsd)}</dd>
          </div>
          <div>
            <dt>{isId ? "Bulan Ini (Total)" : "This Month (Total)"}</dt>
            <dd>{formatUsd(spend.monthCommittedMicroUsd + spend.monthReservedMicroUsd)}</dd>
          </div>
          <div>
            <dt>{isId ? "Region Aktif" : "Active Region"}</dt>
            <dd><code>{config.region}</code></dd>
          </div>
        </dl>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "0.9rem" }}>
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
