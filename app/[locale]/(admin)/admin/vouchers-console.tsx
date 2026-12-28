"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { formatAppDateTime, parseJakartaDateTime } from "@/lib/time/jakarta";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { adminRequest } from "./admin-api";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
import styles from "./admin.module.css";

const adminVoucherSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string(),
  discountType: z.enum(["percentage", "fixed", "percentage_capped"]),
  percentBps: z.number().nullable(),
  fixedAmountCents: z.number().nullable(),
  maxDiscountCents: z.number().nullable(),
  minPurchaseCents: z.number(),
  appliesTo: z.enum(["all", "subscription", "topup"]),
  startsAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  maxTotalUses: z.number().nullable(),
  maxUsesPerUser: z.number().nullable(),
  firstPurchaseOnly: z.boolean(),
  isFreePlanVoucher: z.boolean().optional(),
  isPublicPromo: z.boolean().optional(),
  active: z.boolean(),
  dodoDiscountCode: z.string().nullable().optional(),
  dodoDiscountId: z.string().nullable().optional(),
  redeemedCount: z.number(),
  reservedCount: z.number(),
  totalDiscountCents: z.number(),
  margin: z.object({
    safe: z.boolean(),
    lowestContributionCents: z.number(),
    lowestContributionPct: z.number(),
  }),
});

export type AdminVoucherItem = z.infer<typeof adminVoucherSchema>;

export type VoucherLogRow = {
  id: string;
  voucherCode: string;
  voucherName: string;
  isFreePlanVoucher: boolean;
  userName: string | null;
  userEmail: string;
  paymentMode: string;
  itemKind: string | null;
  itemCode: string | null;
  billingInterval: string | null;
  providerPaymentId: string | null;
  providerSubscriptionId: string | null;
  originalPriceCents: number;
  discountCents: number;
  finalPriceCents: number;
  status: string;
  settledAt: string | null;
  createdAt: string;
};

export function VouchersConsole({
  initialVouchers,
  initialLogs = [],
  locale,
  title,
  description,
}: {
  initialVouchers: AdminVoucherItem[];
  initialLogs?: VoucherLogRow[];
  locale: string;
  title: string;
  description: string;
}) {
  const isId = locale === "id";
  const fmtLocale = isId ? "id" : "en";
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"vouchers" | "logs">("vouchers");
  const [vouchers, setVouchers] = useState(initialVouchers);
  const [logs, setLogs] = useState<VoucherLogRow[]>(initialLogs);
  const [logQuery, setLogQuery] = useState("");
  const [logStatus, setLogStatus] = useState("");
  const [loadingLogs, setLoadingLogs] = useState(false);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [isFreePlanVoucher, setIsFreePlanVoucher] = useState(false);
  const [discountType, setDiscountType] = useState<"percentage" | "fixed" | "percentage_capped">("percentage_capped");
  const [percent, setPercent] = useState("10");
  const [fixedDollars, setFixedDollars] = useState("2");
  const [maxDollars, setMaxDollars] = useState("3");
  const [appliesTo, setAppliesTo] = useState<"all" | "subscription" | "topup">("all");
  const [expiresAt, setExpiresAt] = useState("");
  const [maxTotalUses, setMaxTotalUses] = useState("");
  const [maxUsesPerUser, setMaxUsesPerUser] = useState("1");
  const [firstPurchaseOnly, setFirstPurchaseOnly] = useState(false);
  const [isPublicPromo, setIsPublicPromo] = useState(false);
  const [autoSyncDodo, setAutoSyncDodo] = useState(true);
  const [dodoDiscountCode, setDodoDiscountCode] = useState("");
  const [editingDodoId, setEditingDodoId] = useState<string | null>(null);
  const [editingDodoValue, setEditingDodoValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function refreshLogs(q = logQuery, st = logStatus) {
    setLoadingLogs(true);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set("q", q.trim());
      if (st) qs.set("status", st);
      const res = await fetch(`/api/v1/admin/vouchers/logs?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as { data?: { items: VoucherLogRow[] } };
        if (json.data?.items) setLogs(json.data.items);
      }
    } finally {
      setLoadingLogs(false);
    }
  }

  async function createVoucher(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const parsedExpiry = expiresAt ? parseJakartaDateTime(expiresAt) : null;
      const payload = {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        isFreePlanVoucher,
        discountType: isFreePlanVoucher ? "percentage" : discountType,
        percentBps: isFreePlanVoucher ? 10_000 : discountType === "fixed" ? null : Math.round((Number(percent) || 0) * 100),
        fixedAmountCents: !isFreePlanVoucher && discountType === "fixed" ? Math.round((Number(fixedDollars) || 0) * 100) : null,
        maxDiscountCents: !isFreePlanVoucher && discountType === "percentage_capped" ? Math.round((Number(maxDollars) || 0) * 100) : null,
        appliesTo: isFreePlanVoucher ? "subscription" : appliesTo,
        recurringCycles: isFreePlanVoucher ? 1 : null,
        expiresAt: parsedExpiry ? parsedExpiry.toISOString() : null,
        maxTotalUses: maxTotalUses ? Number(maxTotalUses) : null,
        maxUsesPerUser: maxUsesPerUser ? Number(maxUsesPerUser) : null,
        firstPurchaseOnly,
        isPublicPromo,
        autoSyncDodo,
        dodoDiscountCode: dodoDiscountCode.trim() || null,
        active: true,
      };
      await adminRequest("/api/v1/admin/vouchers", { method: "POST", body: JSON.stringify(payload) }, z.unknown());
      const fresh = await adminRequest("/api/v1/admin/vouchers", {}, z.object({ items: z.array(adminVoucherSchema) }));
      setVouchers(fresh.items);
      setCode("");
      setName("");
      setDodoDiscountCode("");
      setIsFreePlanVoucher(false);
      notifySuccess(isId ? "Voucher berhasil dibuat." : "Voucher created.");
      router.refresh();
    } catch {
      const msg = isId
        ? "Gagal membuat voucher. Periksa input atau batas margin minimum (kecuali Voucher Plan Gratis 100%)."
        : "Failed to create voucher. Check fields or minimum profit margin guardrail (bypassed for 100% Free Plan vouchers).";
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(item: AdminVoucherItem) {
    try {
      await adminRequest(
        `/api/v1/admin/vouchers/${item.id}`,
        { method: "PATCH", body: JSON.stringify({ active: !item.active }) },
        z.unknown(),
      );
      setVouchers((prev) => prev.map((v) => (v.id === item.id ? { ...v, active: !v.active } : v)));
      notifySuccess(isId ? "Status voucher diperbarui." : "Voucher status updated.");
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal memperbarui voucher." : "Failed to update voucher.");
    }
  }

  async function saveDodoCode(item: AdminVoucherItem) {
    const normalized = editingDodoValue.trim() || null;
    try {
      const updated = await adminRequest(
        `/api/v1/admin/vouchers/${item.id}`,
        { method: "PATCH", body: JSON.stringify({ dodoDiscountCode: normalized, autoSyncDodo: false }) },
        z.object({ dodoDiscountCode: z.string().nullable().optional(), dodoDiscountId: z.string().nullable().optional() }),
      );
      setVouchers((prev) => prev.map((v) => (
        v.id === item.id
          ? { ...v, dodoDiscountCode: updated.dodoDiscountCode ?? normalized, dodoDiscountId: updated.dodoDiscountId ?? null }
          : v
      )));
      setEditingDodoId(null);
      notifySuccess(isId ? "Kode diskon Dodo terverifikasi & diperbarui." : "Dodo discount code verified & updated.");
      router.refresh();
    } catch {
      notifyError(isId ? "Kode diskon Dodo tidak valid." : "Dodo discount code is invalid or mismatched.");
    }
  }

  const csvQs = new URLSearchParams({ format: "csv" });
  if (logQuery.trim()) csvQs.set("q", logQuery.trim());
  if (logStatus) csvQs.set("status", logStatus);

  return (
    <div className={styles.pageStack}>
      <AdminHeading icon="tag" title={title} description={description} />

      <div style={{ display: "flex", gap: 8 }} role="tablist">
        <button type="button" role="tab" aria-selected={activeTab === "vouchers"} className={activeTab === "vouchers" ? workspace.primary : workspace.secondary} onClick={() => setActiveTab("vouchers")}>
          {isId ? "Kelola Voucher" : "Manage Vouchers"} ({vouchers.length})
        </button>
        <button type="button" role="tab" aria-selected={activeTab === "logs"} className={activeTab === "logs" ? workspace.primary : workspace.secondary} onClick={() => { setActiveTab("logs"); void refreshLogs(); }}>
          {isId ? "Log Klaim Voucher" : "Voucher Claim Logs"} ({logs.length})
        </button>
      </div>

      {activeTab === "logs" ? (
        <section className={`${workspace.panel} ${styles.adminForm}`}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input
                value={logQuery}
                onChange={(e) => setLogQuery(e.target.value)}
                placeholder={isId ? "Cari kode voucher / email user..." : "Search voucher code / user email..."}
              />
              <select value={logStatus} onChange={(e) => setLogStatus(e.target.value)}>
                <option value="">{isId ? "Semua Status" : "All Statuses"}</option>
                <option value="REDEEMED">REDEEMED</option>
                <option value="RESERVED">RESERVED</option>
                <option value="RELEASED">RELEASED</option>
                <option value="REFUNDED">REFUNDED</option>
              </select>
              <button type="button" className={workspace.primary} disabled={loadingLogs} onClick={() => void refreshLogs()}>
                <Icon name="search" size={14} />{isId ? "Filter" : "Filter"}
              </button>
            </div>
            <a className={workspace.secondary} href={`/api/v1/admin/vouchers/logs?${csvQs.toString()}`}>
              <Icon name="download" size={14} />CSV
            </a>
          </div>

          {logs.length === 0 ? (
            <AdminEmpty icon="clock" title={isId ? "Belum ada log klaim voucher" : "No voucher claim logs yet"} />
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid #2A3530" }}>
                    <th style={{ padding: "0.5rem" }}>{isId ? "Waktu Klaim (UTC+7)" : "Claimed At (UTC+7)"}</th>
                    <th style={{ padding: "0.5rem" }}>{isId ? "Voucher" : "Voucher"}</th>
                    <th style={{ padding: "0.5rem" }}>{isId ? "Pengguna" : "User"}</th>
                    <th style={{ padding: "0.5rem" }}>{isId ? "Produk" : "Item"}</th>
                    <th style={{ padding: "0.5rem" }}>{isId ? "Diskon / Final" : "Discount / Final"}</th>
                    <th style={{ padding: "0.5rem" }}>Status</th>
                    <th style={{ padding: "0.5rem" }}>Mode</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((row) => (
                    <tr key={row.id} style={{ borderBottom: "1px solid #1E2622" }}>
                      <td style={{ padding: "0.5rem" }}>{formatAppDateTime(row.createdAt, fmtLocale)}</td>
                      <td style={{ padding: "0.5rem", fontFamily: "monospace" }}>
                        {row.voucherCode}
                        {row.isFreePlanVoucher && <> <AdminStatus tone="warning">$0 Free</AdminStatus></>}
                      </td>
                      <td style={{ padding: "0.5rem" }}>
                        <strong>{row.userName || "—"}</strong>
                        <div style={{ opacity: 0.78 }}>{row.userEmail}</div>
                      </td>
                      <td style={{ padding: "0.5rem" }}>
                        {row.itemKind ? `${row.itemKind}:${row.itemCode}` : "—"}
                        {row.billingInterval ? ` (${row.billingInterval})` : ""}
                      </td>
                      <td style={{ padding: "0.5rem" }}>
                        -${(row.discountCents / 100).toFixed(2)} → <strong>${(row.finalPriceCents / 100).toFixed(2)}</strong>
                      </td>
                      <td style={{ padding: "0.5rem" }}>
                        <AdminStatus tone={row.status === "REDEEMED" ? "success" : row.status === "RESERVED" ? "warning" : "neutral"}>
                          {row.status}
                        </AdminStatus>
                      </td>
                      <td style={{ padding: "0.5rem" }}>{row.paymentMode}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <>
          <form className={`${workspace.panel} ${styles.adminForm}`} onSubmit={createVoucher} aria-busy={busy}>
            <h2 className={styles.sectionTitle}>{isId ? "Buat Voucher Baru" : "Create New Voucher"}</h2>

            <label className={styles.checkbox} style={{ padding: "0.65rem 0.85rem", borderRadius: 10, border: "1px solid rgba(223,190,120,0.3)", background: "rgba(16,37,31,0.45)" }}>
              <input
                type="checkbox"
                checked={isFreePlanVoucher}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setIsFreePlanVoucher(checked);
                  if (checked) {
                    setDiscountType("percentage");
                    setPercent("100");
                    setAppliesTo("subscription");
                    if (!maxUsesPerUser) setMaxUsesPerUser("1");
                  }
                }}
              />
              <span>
                <strong>{isId ? "Voucher Plan Gratis 100% ($0.00 + $0 Pajak)" : "100% Free Plan Voucher ($0.00 + $0 Tax)"}</strong>
                {" — "}
                {isId
                  ? "Bulan pertama benar-benar gratis $0 tanpa pajak eksternal; metode pembayaran tetap wajib untuk perpanjangan otomatis bulan berikutnya."
                  : "First billing cycle is truly $0.00 with zero external tax; payment method remains required for automatic renewal next cycle."}
              </span>
            </label>

            <div className={styles.adminFormGrid}>
              <label>
                <FieldCaption required>{isId ? "Kode Voucher" : "Voucher Code"}</FieldCaption>
                <input required minLength={3} maxLength={32} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="FREE5USERS" />
              </label>
              <label>
                <FieldCaption required>{isId ? "Nama Promo" : "Campaign Name"}</FieldCaption>
                <input required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="VIP 5-User Free Launch" />
              </label>
              {!isFreePlanVoucher && (
                <label>
                  <FieldCaption required>{isId ? "Jenis Diskon" : "Discount Type"}</FieldCaption>
                  <select value={discountType} onChange={(e) => setDiscountType(e.target.value as typeof discountType)}>
                    <option value="percentage_capped">{isId ? "Persentase + Batas Maks" : "Percentage + Max Cap"}</option>
                    <option value="percentage">{isId ? "Persentase" : "Percentage"}</option>
                    <option value="fixed">{isId ? "Nominal Tetap (USD)" : "Fixed Amount (USD)"}</option>
                  </select>
                </label>
              )}
              {!isFreePlanVoucher && discountType !== "fixed" && (
                <label>
                  <FieldCaption required>{isId ? "Diskon (%)" : "Percent (%)"}</FieldCaption>
                  <input type="number" min={1} max={100} value={percent} onChange={(e) => setPercent(e.target.value)} required />
                </label>
              )}
              {!isFreePlanVoucher && discountType === "percentage_capped" && (
                <label>
                  <FieldCaption required>{isId ? "Potongan Maks (USD)" : "Max Cap (USD)"}</FieldCaption>
                  <input type="number" step="0.01" min={0.1} value={maxDollars} onChange={(e) => setMaxDollars(e.target.value)} required />
                </label>
              )}
              {!isFreePlanVoucher && discountType === "fixed" && (
                <label>
                  <FieldCaption required>{isId ? "Potongan Tetap (USD)" : "Fixed Off (USD)"}</FieldCaption>
                  <input type="number" step="0.01" min={0.1} value={fixedDollars} onChange={(e) => setFixedDollars(e.target.value)} required />
                </label>
              )}
              {!isFreePlanVoucher && (
                <label>
                  <FieldCaption>{isId ? "Berlaku Untuk" : "Applies To"}</FieldCaption>
                  <select value={appliesTo} onChange={(e) => setAppliesTo(e.target.value as typeof appliesTo)}>
                    <option value="all">{isId ? "Semua (Paket & Top-up)" : "All (Plans & Top-ups)"}</option>
                    <option value="subscription">{isId ? "Langganan Saja" : "Subscriptions Only"}</option>
                    <option value="topup">{isId ? "Top-up Saja" : "Top-ups Only"}</option>
                  </select>
                </label>
              )}
              <label>
                <FieldCaption>{isId ? "Kedaluwarsa UTC+7 (kosong = selamanya)" : "Expires At UTC+7 (blank = forever)"}</FieldCaption>
                <input type="datetime-local" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
              </label>
              <label>
                <FieldCaption>{isId ? "Maks Total Klaim (kosong = tanpa batas)" : "Max Total Claims (blank = unlimited)"}</FieldCaption>
                <input type="number" min={1} value={maxTotalUses} onChange={(e) => setMaxTotalUses(e.target.value)} placeholder="∞" />
              </label>
              <label>
                <FieldCaption>{isId ? "Maks Klaim per User (1 = user berbeda)" : "Max Claims per User (1 = distinct users)"}</FieldCaption>
                <input type="number" min={1} value={maxUsesPerUser} onChange={(e) => setMaxUsesPerUser(e.target.value)} placeholder="∞" />
              </label>
              <label>
                <FieldCaption>{isId ? "Kode Diskon Dodo (opsional)" : "Dodo Discount Code (optional)"}</FieldCaption>
                <input maxLength={32} value={dodoDiscountCode} onChange={(e) => setDodoDiscountCode(e.target.value.trim())} placeholder="Auto-synced if blank" />
              </label>
            </div>

            <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
              <label className={styles.checkbox}>
                <input type="checkbox" checked={firstPurchaseOnly} onChange={(e) => setFirstPurchaseOnly(e.target.checked)} />
                {isId ? "Hanya pembelian pertama" : "First purchase only"}
              </label>
              <label className={styles.checkbox}>
                <input type="checkbox" checked={isPublicPromo} onChange={(e) => setIsPublicPromo(e.target.checked)} />
                {isId ? "Tampilkan di promo publik" : "Show in public promo banner"}
              </label>
              <label className={styles.checkbox}>
                <input type="checkbox" checked={autoSyncDodo} onChange={(e) => setAutoSyncDodo(e.target.checked)} />
                {isId ? "Auto-sinkron ke Dodo Payments API" : "Auto-sync to Dodo Payments API"}
              </label>
            </div>

            {error && <p className={styles.error} role="alert">{error}</p>}

            <div className={styles.formActions}>
              <button type="submit" className={workspace.primary} disabled={busy}>
                <Icon name="plus" size={15} />
                {busy ? (isId ? "Menyimpan..." : "Saving...") : (isId ? "Buat Voucher" : "Create Voucher")}
              </button>
            </div>
          </form>

          {vouchers.length ? (
            <section className={styles.sectionStack} aria-label={isId ? "Daftar voucher" : "Voucher list"}>
              <div className={styles.modelList}>
                {vouchers.map((v) => {
                  const summary = v.isFreePlanVoucher
                    ? "100% FREE ($0.00 + $0 tax)"
                    : v.discountType === "fixed"
                      ? `$${((v.fixedAmountCents ?? 0) / 100).toFixed(2)} off`
                      : v.discountType === "percentage_capped"
                        ? `${((v.percentBps ?? 0) / 100).toFixed(0)}% (max $${((v.maxDiscountCents ?? 0) / 100).toFixed(2)})`
                        : `${((v.percentBps ?? 0) / 100).toFixed(0)}%`;
                  const appliesLabel = v.appliesTo === "subscription"
                    ? (isId ? "Langganan" : "Subscriptions")
                    : v.appliesTo === "topup"
                      ? "Top-up"
                      : (isId ? "Semua" : "All");

                  return (
                    <article key={v.id} className={`${workspace.panel} ${styles.voucherCard}`}>
                      <header className={styles.voucherHeader}>
                        <div className={styles.voucherIdentity}>
                          <h3 className={styles.voucherCodeTitle}>
                            <span className={styles.voucherCodeMono}>{v.code}</span>
                            <span>{v.name}</span>
                            {v.isFreePlanVoucher && <AdminStatus tone="warning">100% FREE</AdminStatus>}
                          </h3>
                          <p className={styles.muted} style={{ margin: 0 }}>
                            {summary} · {appliesLabel} · {v.expiresAt ? formatAppDateTime(v.expiresAt, fmtLocale) : (isId ? "Berlaku selamanya" : "Never expires")}
                          </p>
                        </div>
                        <div className={styles.voucherHeaderActions}>
                          <AdminStatus tone={v.active ? "success" : "neutral"}>
                            {v.active ? (isId ? "Aktif" : "Active") : (isId ? "Nonaktif" : "Inactive")}
                          </AdminStatus>
                          <button type="button" className={workspace.secondary} onClick={() => void toggleActive(v)}>
                            {v.active ? (isId ? "Nonaktifkan" : "Disable") : (isId ? "Aktifkan" : "Enable")}
                          </button>
                        </div>
                      </header>

                      <dl className={styles.voucherStatsGrid}>
                        <div>
                          <dt>{isId ? "Diskon" : "Discount"}</dt>
                          <dd>{summary}</dd>
                        </div>
                        <div>
                          <dt>{isId ? "Terpakai / Batas" : "Claimed / Cap"}</dt>
                          <dd>{v.redeemedCount} / {v.maxTotalUses ?? "∞"}</dd>
                        </div>
                        <div>
                          <dt>{isId ? "Per User" : "Per User"}</dt>
                          <dd>{v.maxUsesPerUser ?? "∞"}</dd>
                        </div>
                        <div>
                          <dt>{isId ? "Total diskon" : "Total discount"}</dt>
                          <dd>${(v.totalDiscountCents / 100).toFixed(2)}</dd>
                        </div>
                        <div>
                          <dt>{isId ? "Kode Dodo" : "Dodo code"}</dt>
                          <dd>
                            {editingDodoId === v.id ? (
                              <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                                <input maxLength={32} value={editingDodoValue} onChange={(e) => setEditingDodoValue(e.target.value)} style={{ width: 120 }} />
                                <button type="button" className={workspace.secondary} onClick={() => void saveDodoCode(v)}>{isId ? "Simpan" : "Save"}</button>
                                <button type="button" className={workspace.secondary} onClick={() => setEditingDodoId(null)}>{isId ? "Batal" : "Cancel"}</button>
                              </span>
                            ) : (
                              <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                                <span>{v.dodoDiscountCode || (isId ? "Belum diatur" : "Not set")}</span>
                                {v.dodoDiscountId && <AdminStatus tone="success">{v.dodoDiscountId.slice(0, 14)}</AdminStatus>}
                                <button type="button" className={workspace.secondary} onClick={() => { setEditingDodoId(v.id); setEditingDodoValue(v.dodoDiscountCode ?? ""); }}>
                                  {isId ? "Ubah" : "Edit"}
                                </button>
                              </span>
                            )}
                          </dd>
                        </div>
                      </dl>
                    </article>
                  );
                })}
              </div>
            </section>
          ) : (
            <AdminEmpty icon="tag" title={isId ? "Belum ada voucher" : "No vouchers yet"} />
          )}
        </>
      )}
    </div>
  );
}
