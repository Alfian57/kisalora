"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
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
  active: z.boolean(),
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

export function VouchersConsole({
  initialVouchers,
  locale,
  title,
  description,
}: {
  initialVouchers: AdminVoucherItem[];
  locale: string;
  title: string;
  description: string;
}) {
  const isId = locale === "id";
  const router = useRouter();
  const [vouchers, setVouchers] = useState(initialVouchers);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [discountType, setDiscountType] = useState<"percentage" | "fixed" | "percentage_capped">("percentage_capped");
  const [percent, setPercent] = useState("10");
  const [fixedDollars, setFixedDollars] = useState("2");
  const [maxDollars, setMaxDollars] = useState("3");
  const [appliesTo, setAppliesTo] = useState<"all" | "subscription" | "topup">("all");
  const [expiresAt, setExpiresAt] = useState("");
  const [maxTotalUses, setMaxTotalUses] = useState("");
  const [maxUsesPerUser, setMaxUsesPerUser] = useState("");
  const [firstPurchaseOnly, setFirstPurchaseOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function createVoucher(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const payload = {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        discountType,
        percentBps: discountType === "fixed" ? null : Math.round((Number(percent) || 0) * 100),
        fixedAmountCents: discountType === "fixed" ? Math.round((Number(fixedDollars) || 0) * 100) : null,
        maxDiscountCents: discountType === "percentage_capped" ? Math.round((Number(maxDollars) || 0) * 100) : null,
        appliesTo,
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        maxTotalUses: maxTotalUses ? Number(maxTotalUses) : null,
        maxUsesPerUser: maxUsesPerUser ? Number(maxUsesPerUser) : null,
        firstPurchaseOnly,
        active: true,
      };
      await adminRequest("/api/v1/admin/vouchers", { method: "POST", body: JSON.stringify(payload) }, z.unknown());
      const fresh = await adminRequest("/api/v1/admin/vouchers", {}, z.object({ items: z.array(adminVoucherSchema) }));
      setVouchers(fresh.items);
      setCode("");
      setName("");
      notifySuccess(isId ? "Voucher berhasil dibuat." : "Voucher created.");
      router.refresh();
    } catch {
      const msg = isId
        ? "Gagal membuat voucher. Periksa input atau batas margin minimum (20% / $1.00)."
        : "Failed to create voucher. Check fields or minimum profit margin guardrail (20% / $1.00).";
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

  return (
    <div className={styles.pageStack}>
      <AdminHeading icon="sparkles" title={title} description={description} />

      <form className={workspace.panel} onSubmit={createVoucher} style={{ display: "grid", gap: 12, padding: 16 }}>
        <h2 className={workspace.cardTitle}>{isId ? "Buat Voucher Baru" : "Create New Voucher"}</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
          <label>
            <FieldCaption required>{isId ? "Kode Voucher" : "Voucher Code"}</FieldCaption>
            <input required minLength={3} maxLength={32} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="SAVE15" />
          </label>
          <label>
            <FieldCaption required>{isId ? "Nama Promo" : "Campaign Name"}</FieldCaption>
            <input required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Launch Discount" />
          </label>
          <label>
            <FieldCaption required>{isId ? "Jenis Diskon" : "Discount Type"}</FieldCaption>
            <select value={discountType} onChange={(e) => setDiscountType(e.target.value as typeof discountType)}>
              <option value="percentage_capped">{isId ? "Persentase + Batas Maks" : "Percentage + Max Cap"}</option>
              <option value="percentage">{isId ? "Persentase" : "Percentage"}</option>
              <option value="fixed">{isId ? "Nominal Tetap (USD)" : "Fixed Amount (USD)"}</option>
            </select>
          </label>
          {discountType !== "fixed" && (
            <label>
              <FieldCaption required>{isId ? "Diskon (%)" : "Percent (%)"}</FieldCaption>
              <input type="number" min={1} max={100} value={percent} onChange={(e) => setPercent(e.target.value)} required />
            </label>
          )}
          {discountType === "percentage_capped" && (
            <label>
              <FieldCaption required>{isId ? "Potongan Maks (USD)" : "Max Cap (USD)"}</FieldCaption>
              <input type="number" step="0.01" min={0.1} value={maxDollars} onChange={(e) => setMaxDollars(e.target.value)} required />
            </label>
          )}
          {discountType === "fixed" && (
            <label>
              <FieldCaption required>{isId ? "Potongan Tetap (USD)" : "Fixed Off (USD)"}</FieldCaption>
              <input type="number" step="0.01" min={0.1} value={fixedDollars} onChange={(e) => setFixedDollars(e.target.value)} required />
            </label>
          )}
          <label>
            <FieldCaption>{isId ? "Berlaku Untuk" : "Applies To"}</FieldCaption>
            <select value={appliesTo} onChange={(e) => setAppliesTo(e.target.value as typeof appliesTo)}>
              <option value="all">{isId ? "Semua (Paket & Top-up)" : "All (Plans & Top-ups)"}</option>
              <option value="subscription">{isId ? "Langganan Saja" : "Subscriptions Only"}</option>
              <option value="topup">{isId ? "Top-up Saja" : "Top-ups Only"}</option>
            </select>
          </label>
          <label>
            <FieldCaption>{isId ? "Kedaluwarsa (kosong = selamanya)" : "Expires At (blank = forever)"}</FieldCaption>
            <input type="datetime-local" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
          </label>
          <label>
            <FieldCaption>{isId ? "Batas Total Pakai" : "Total Usage Limit"}</FieldCaption>
            <input type="number" min={1} value={maxTotalUses} onChange={(e) => setMaxTotalUses(e.target.value)} placeholder="∞" />
          </label>
          <label>
            <FieldCaption>{isId ? "Batas per User" : "Per-User Limit"}</FieldCaption>
            <input type="number" min={1} value={maxUsesPerUser} onChange={(e) => setMaxUsesPerUser(e.target.value)} placeholder="∞" />
          </label>
        </div>
        <label className={styles.checkbox}>
          <input type="checkbox" checked={firstPurchaseOnly} onChange={(e) => setFirstPurchaseOnly(e.target.checked)} />
          {isId ? "Hanya pembelian pertama" : "First purchase only"}
        </label>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div>
          <button type="submit" className={workspace.primary} disabled={busy}>
            <Icon name="plus" size={15} />
            {busy ? (isId ? "Menyimpan..." : "Saving...") : (isId ? "Buat Voucher" : "Create Voucher")}
          </button>
        </div>
      </form>

      {vouchers.length ? (
        <div className={styles.modelList}>
          {vouchers.map((v) => {
            const summary =
              v.discountType === "fixed"
                ? `$${((v.fixedAmountCents ?? 0) / 100).toFixed(2)} off`
                : v.discountType === "percentage_capped"
                  ? `${((v.percentBps ?? 0) / 100).toFixed(0)}% off (max $${((v.maxDiscountCents ?? 0) / 100).toFixed(2)})`
                  : `${((v.percentBps ?? 0) / 100).toFixed(0)}% off`;
            return (
              <article key={v.id} className={workspace.panel} style={{ padding: 14, display: "grid", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div>
                    <h3 className={workspace.cardTitle} style={{ margin: 0 }}>{v.code} — {v.name}</h3>
                    <p className={styles.muted} style={{ margin: "2px 0 0" }}>
                      {summary} · {v.appliesTo} · {v.expiresAt ? `${isId ? "s.d." : "until"} ${v.expiresAt.slice(0, 10)}` : (isId ? "Berlaku selamanya" : "Never expires")}
                    </p>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <AdminStatus tone={v.active ? "success" : "neutral"}>{v.active ? (isId ? "Aktif" : "Active") : (isId ? "Nonaktif" : "Inactive")}</AdminStatus>
                    <AdminStatus tone={v.margin.safe ? "success" : "danger"}>
                      {isId ? "Margin min" : "Min margin"}: {v.margin.lowestContributionPct}% (${(v.margin.lowestContributionCents / 100).toFixed(2)})
                    </AdminStatus>
                    <button type="button" className={workspace.secondary} onClick={() => void toggleActive(v)}>
                      {v.active ? (isId ? "Nonaktifkan" : "Disable") : (isId ? "Aktifkan" : "Enable")}
                    </button>
                  </div>
                </div>
                <small className={styles.muted}>
                  {isId ? "Terpakai" : "Redeemed"}: {v.redeemedCount} · {isId ? "Reservasi" : "Reserved"}: {v.reservedCount} · {isId ? "Total diskon" : "Total discount"}: ${(v.totalDiscountCents / 100).toFixed(2)}
                </small>
              </article>
            );
          })}
        </div>
      ) : (
        <AdminEmpty icon="folder" title={isId ? "Belum ada voucher" : "No vouchers yet"} />
      )}
    </div>
  );
}
