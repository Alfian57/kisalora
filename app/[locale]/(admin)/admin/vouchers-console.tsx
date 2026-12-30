"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useBrowseUrl, useLocalBrowseSearch } from "@/app/browse-url";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { TableRowsSkeleton } from "@/app/studio-skeletons";
import { Tooltip } from "@/app/studio-tooltip";
import { useClientPagination } from "@/app/use-client-pagination";
import dialogStyles from "@/app/dialog.module.css";
import workspace from "@/app/workspace.module.css";
import { parsePageParam } from "@/lib/pagination";
import { formatAppDateTime, parseJakartaDateTime } from "@/lib/time/jakarta";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { adminRequest } from "./admin-api";
import {
  billingIntervalLabel,
  itemKindLabel,
  paymentModeLabel,
  VOUCHER_LOG_STATUSES,
  voucherLogStatusLabel,
} from "./admin-enum-labels";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
import { useAdminReauth } from "./use-admin-reauth";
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
  initialLogsPagination,
  locale,
  title,
  description,
}: {
  initialVouchers: AdminVoucherItem[];
  initialLogs?: VoucherLogRow[];
  initialLogsPagination?: { page: number; totalPages: number; total: number; limit: number };
  locale: string;
  title: string;
  description: string;
}) {
  const isId = locale === "id";
  const fmtLocale = isId ? "id" : "en";
  const router = useRouter();
  const { params, pushLocal } = useBrowseUrl();
  const activeTab: "vouchers" | "logs" = params.get("tab") === "logs" ? "logs" : "vouchers";
  const logCode = (params.get("code") ?? "").trim().toUpperCase();
  const logStatus = params.get("status") ?? "";
  const urlPage = parsePageParam(params.get("page"), initialLogsPagination?.page ?? 1);
  const { query: logQuery, onSearch: onLogSearch } = useLocalBrowseSearch("q");

  const [vouchers, setVouchers] = useState(initialVouchers);
  const [logs, setLogs] = useState<VoucherLogRow[]>(initialLogs);
  const [logsPagination, setLogsPagination] = useState(
    initialLogsPagination ?? { page: 1, totalPages: 1, total: initialLogs.length, limit: 25 },
  );
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingDodo, setEditingDodo] = useState<AdminVoucherItem | null>(null);
  const [editingDodoValue, setEditingDodoValue] = useState("");
  const [savingDodo, setSavingDodo] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AdminVoucherItem | null>(null);
  const initializedLogsRef = useRef(false);
  const pagedVouchers = useClientPagination(vouchers, 15, "page");

  const refreshLogs = useCallback(async (code: string, q: string, st: string, targetPage: number) => {
    setLoadingLogs(true);
    try {
      const qs = new URLSearchParams();
      if (code.trim()) qs.set("code", code.trim());
      if (q.trim()) qs.set("q", q.trim());
      if (st) qs.set("status", st);
      qs.set("page", String(targetPage));
      qs.set("limit", String(initialLogsPagination?.limit ?? 25));
      const res = await fetch(`/api/v1/admin/vouchers/logs?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as {
          data?: { items: VoucherLogRow[]; total?: number; page?: number; totalPages?: number; limit?: number };
        };
        if (json.data?.items) {
          setLogs(json.data.items);
          if (typeof json.data.total === "number" && typeof json.data.totalPages === "number") {
            setLogsPagination({
              page: json.data.page ?? targetPage,
              totalPages: json.data.totalPages,
              total: json.data.total,
              limit: json.data.limit ?? (initialLogsPagination?.limit ?? 25),
            });
          }
        }
      }
    } finally {
      setLoadingLogs(false);
    }
  }, [initialLogsPagination?.limit]);

  useEffect(() => {
    if (activeTab !== "logs") return;
    if (!initializedLogsRef.current) {
      initializedLogsRef.current = true;
      return;
    }
    void refreshLogs(logCode, logQuery, logStatus, urlPage);
  }, [activeTab, logCode, logQuery, logStatus, urlPage, refreshLogs]);

  const { handleReauthError, reauthDialog } = useAdminReauth(isId);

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
    } catch (err) {
      if (handleReauthError(err, () => toggleActive(item))) return;
      notifyError(isId ? "Gagal memperbarui voucher." : "Failed to update voucher.");
    }
  }

  async function confirmDeleteVoucher(target: AdminVoucherItem) {
    try {
      await adminRequest(`/api/v1/admin/vouchers/${target.id}`, { method: "DELETE" }, z.unknown());
      setVouchers((prev) => prev.filter((v) => v.id !== target.id));
      setDeleteTarget(null);
      notifySuccess(isId ? "Voucher dihapus." : "Voucher deleted.");
      router.refresh();
    } catch (err) {
      if (handleReauthError(err, async () => { await confirmDeleteVoucher(target); })) return;
      const msg = isId ? "Gagal menghapus voucher." : "Failed to delete voucher.";
      notifyError(msg);
      return msg;
    }
  }

  async function saveDodoCode(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!editingDodo || savingDodo) return;
    setSavingDodo(true);
    const target = editingDodo;
    const normalized = editingDodoValue.trim() || null;
    try {
      const updated = await adminRequest(
        `/api/v1/admin/vouchers/${target.id}`,
        { method: "PATCH", body: JSON.stringify({ dodoDiscountCode: normalized, autoSyncDodo: false }) },
        z.object({ dodoDiscountCode: z.string().nullable().optional(), dodoDiscountId: z.string().nullable().optional() }),
      );
      setVouchers((prev) => prev.map((v) => (
        v.id === target.id
          ? { ...v, dodoDiscountCode: updated.dodoDiscountCode ?? normalized, dodoDiscountId: updated.dodoDiscountId ?? null }
          : v
      )));
      setEditingDodo(null);
      notifySuccess(isId ? "Kode diskon Dodo terverifikasi & diperbarui." : "Dodo discount code verified & updated.");
      router.refresh();
    } catch (err) {
      if (handleReauthError(err, () => saveDodoCode())) return;
      notifyError(isId ? "Kode diskon Dodo tidak valid." : "Dodo discount code is invalid or mismatched.");
    } finally {
      setSavingDodo(false);
    }
  }

  const csvQs = new URLSearchParams({ format: "csv" });
  if (logCode) csvQs.set("code", logCode);
  if (logQuery.trim()) csvQs.set("q", logQuery.trim());
  if (logStatus) csvQs.set("status", logStatus);
  const hasUnknownLogCode = Boolean(logCode) && !vouchers.some((v) => v.code === logCode);

  return (
    <div className={styles.pageStack}>
      <AdminHeading
        title={title}
        description={description}
        action={(
          <button type="button" className={workspace.primary} onClick={() => setCreateOpen(true)}>
            <Icon name="plus" size={15} />
            {isId ? "Buat Voucher" : "Create Voucher"}
          </button>
        )}
      />

      <div className={styles.reviewTabs} role="tablist" aria-label={title}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "vouchers"}
          onClick={() => pushLocal({ tab: null, code: null, q: null, status: null }, true)}
        >
          <span>{isId ? "Kelola Voucher" : "Manage Vouchers"}</span>
          <span className={styles.reviewTabCount}>{vouchers.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "logs"}
          onClick={() => pushLocal({ tab: "logs" }, true)}
        >
          <span>{isId ? "Log Klaim Voucher" : "Voucher Claim Logs"}</span>
          <span className={styles.reviewTabCount}>{logsPagination.total}</span>
        </button>
      </div>

      {activeTab === "logs" ? (
        <section className={styles.sectionStack}>
          <div className={`${workspace.panel} ${styles.filterBar}`}>
            <div className={styles.searchField}>
              <Icon name="search" size={15} className={styles.searchFieldIcon} />
              <BrowseSearchInput
                query={logQuery}
                onSearch={onLogSearch}
                label={isId ? "Cari log klaim voucher" : "Search voucher claim logs"}
                placeholder={isId ? "Cari kode voucher atau email pengguna..." : "Search voucher code or user email..."}
              />
            </div>

            <select
              aria-label={isId ? "Filter per voucher" : "Filter by voucher"}
              value={logCode}
              onChange={(e) => pushLocal({ code: e.target.value || null }, true)}
            >
              <option value="">{isId ? "Semua voucher" : "All vouchers"}</option>
              {hasUnknownLogCode && <option value={logCode}>{logCode}</option>}
              {vouchers.map((v) => (
                <option key={v.id} value={v.code}>
                  {v.code} — {v.name}
                </option>
              ))}
            </select>

            <select
              aria-label={isId ? "Filter status klaim" : "Filter claim status"}
              value={logStatus}
              onChange={(e) => pushLocal({ status: e.target.value || null }, true)}
            >
              <option value="">{isId ? "Semua status" : "All statuses"}</option>
              {VOUCHER_LOG_STATUSES.map((st) => (
                <option key={st} value={st}>{voucherLogStatusLabel(st, isId)}</option>
              ))}
            </select>

            <Tooltip content={isId ? "Muat ulang log" : "Refresh logs"} side="top">
              <button
                type="button"
                className={styles.iconActionBtn}
                aria-label={isId ? "Muat ulang log" : "Refresh logs"}
                disabled={loadingLogs}
                onClick={() => void refreshLogs(logCode, logQuery, logStatus, urlPage)}
              >
                <Icon name="refresh" size={15} />
              </button>
            </Tooltip>

            <a className={workspace.secondary} href={`/api/v1/admin/vouchers/logs?${csvQs.toString()}`}>
              <Icon name="download" size={14} />CSV
            </a>
          </div>

          {loadingLogs ? (
            <TableRowsSkeleton label={isId ? "Memuat log klaim voucher…" : "Loading voucher claim logs…"} cols={8} rows={6} />
          ) : logs.length === 0 ? (
            <AdminEmpty
              icon="clock"
              title={isId ? "Belum ada log klaim voucher" : "No voucher claim logs yet"}
            />
          ) : (
            <div className={styles.tableCard}>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{isId ? "Waktu Klaim (UTC+7)" : "Claimed At (UTC+7)"}</th>
                    <th scope="col">Voucher</th>
                    <th scope="col">{isId ? "Pengguna" : "User"}</th>
                    <th scope="col">{isId ? "Produk" : "Item"}</th>
                    <th scope="col" className={styles.tableAmount}>{isId ? "Diskon" : "Discount"}</th>
                    <th scope="col" className={styles.tableAmount}>{isId ? "Harga Akhir" : "Final Price"}</th>
                    <th scope="col">Status</th>
                    <th scope="col">Mode</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((row) => (
                    <tr key={row.id}>
                      <td className={styles.tableDate}>{formatAppDateTime(row.createdAt, fmtLocale)}</td>
                      <td>
                        <span className={styles.inlineActionRow}>
                          <span className={styles.tableMono}>{row.voucherCode}</span>
                          {row.isFreePlanVoucher && <AdminStatus tone="warning">$0 Free</AdminStatus>}
                        </span>
                      </td>
                      <td>
                        <div className={styles.tableUserCell}>
                          <strong>{row.userName || "—"}</strong>
                          <span className={styles.tableSubtext}>{row.userEmail}</span>
                        </div>
                      </td>
                      <td>
                        {row.itemKind ? `${itemKindLabel(row.itemKind, isId)}: ${row.itemCode}` : "—"}
                        {row.billingInterval ? ` (${billingIntervalLabel(row.billingInterval, isId)})` : ""}
                      </td>
                      <td className={styles.tableAmount}>-${(row.discountCents / 100).toFixed(2)}</td>
                      <td className={styles.tableAmount}><strong>${(row.finalPriceCents / 100).toFixed(2)}</strong></td>
                      <td>
                        <AdminStatus tone={row.status === "REDEEMED" ? "success" : row.status === "RESERVED" ? "warning" : "neutral"}>
                          {voucherLogStatusLabel(row.status, isId)}
                        </AdminStatus>
                      </td>
                      <td>{paymentModeLabel(row.paymentMode, isId)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <StudioPagination
            local
            page={logsPagination.page}
            totalPages={logsPagination.totalPages}
            total={logsPagination.total}
            pageSize={logsPagination.limit}
            itemCount={logs.length}
          />
        </section>
      ) : vouchers.length ? (
        <section className={styles.sectionStack} aria-label={isId ? "Daftar voucher" : "Voucher list"}>
          <div className={styles.modelList}>
            {pagedVouchers.items.map((v) => {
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
                      <p className={styles.mutedBlock}>
                        {summary} · {appliesLabel} · {v.expiresAt ? formatAppDateTime(v.expiresAt, fmtLocale) : (isId ? "Berlaku selamanya" : "Never expires")}
                      </p>
                    </div>
                    <div className={styles.voucherHeaderActions}>
                      <AdminStatus tone={v.active ? "success" : "neutral"}>
                        {v.active ? (isId ? "Aktif" : "Active") : (isId ? "Nonaktif" : "Inactive")}
                      </AdminStatus>
                      <button
                        type="button"
                        className={`${workspace.secondary} ${styles.voucherToggleBtn}`}
                        onClick={() => void toggleActive(v)}
                      >
                        {v.active ? (isId ? "Nonaktifkan" : "Disable") : (isId ? "Aktifkan" : "Enable")}
                      </button>
                      <Tooltip content={isId ? "Ubah kode diskon Dodo" : "Edit Dodo discount code"} side="top">
                        <button
                          type="button"
                          className={styles.iconActionBtn}
                          aria-label={`${isId ? "Ubah kode Dodo" : "Edit Dodo code"} ${v.code}`}
                          onClick={() => {
                            setEditingDodo(v);
                            setEditingDodoValue(v.dodoDiscountCode ?? "");
                          }}
                        >
                          <Icon name="edit" size={14} />
                        </button>
                      </Tooltip>
                      <Tooltip content={isId ? "Hapus voucher" : "Delete voucher"} side="top">
                        <button
                          type="button"
                          className={styles.iconActionBtn}
                          data-tone="danger"
                          aria-label={`${isId ? "Hapus voucher" : "Delete voucher"} ${v.code}`}
                          onClick={() => setDeleteTarget(v)}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </Tooltip>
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
                        <span className={styles.inlineActionRow}>
                          <span className={styles.tableMono}>{v.dodoDiscountCode || (isId ? "Belum diatur" : "Not set")}</span>
                          {v.dodoDiscountId && <AdminStatus tone="success">{v.dodoDiscountId.slice(0, 14)}</AdminStatus>}
                        </span>
                      </dd>
                    </div>
                  </dl>
                </article>
              );
            })}
          </div>
          <StudioPagination
            local
            page={pagedVouchers.pagination.page}
            totalPages={pagedVouchers.pagination.totalPages}
            total={pagedVouchers.pagination.total}
            pageSize={pagedVouchers.pagination.pageSize}
            itemCount={pagedVouchers.items.length}
          />
        </section>
      ) : (
        <AdminEmpty
          icon="tag"
          title={isId ? "Belum ada voucher" : "No vouchers yet"}
          description={isId ? "Buat kode promo untuk kampanye peluncuran atau diskon pelanggan." : "Create promotional codes for launch campaigns or subscriber discounts."}
        />
      )}

      <CreateVoucherDialog
        open={createOpen}
        isId={isId}
        onClose={() => setCreateOpen(false)}
        onCreated={(items) => {
          setVouchers(items);
          setCreateOpen(false);
          router.refresh();
        }}
      />

      <StudioActionDialog
        open={Boolean(editingDodo)}
        busy={savingDodo}
        title={editingDodo ? `${isId ? "Kode Diskon Dodo" : "Dodo Discount Code"} · ${editingDodo.code}` : ""}
        onClose={() => setEditingDodo(null)}
      >
        {editingDodo && (
          <form className={`${styles.adminForm} ${styles.dialogForm}`} onSubmit={saveDodoCode} aria-busy={savingDodo}>
            <label>
              <FieldCaption>{isId ? "Kode Diskon Dodo" : "Dodo Discount Code"}</FieldCaption>
              <input
                autoFocus
                disabled={savingDodo}
                placeholder="KISALORA10"
                maxLength={32}
                value={editingDodoValue}
                onChange={(e) => setEditingDodoValue(e.target.value)}
              />
            </label>
            <div className={styles.formActions}>
              <button type="button" className={workspace.secondary} disabled={savingDodo} onClick={() => setEditingDodo(null)}>
                {isId ? "Batal" : "Cancel"}
              </button>
              <button type="submit" className={workspace.primary} disabled={savingDodo}>
                <Icon name="save" size={14} />
                {savingDodo ? (isId ? "Menyimpan..." : "Saving...") : (isId ? "Simpan" : "Save")}
              </button>
            </div>
          </form>
        )}
      </StudioActionDialog>
      {deleteTarget && (
        <ConfirmationDialog
          title={isId ? "Hapus Voucher?" : "Delete Voucher?"}
          message={
            isId
              ? `Hapus permanen voucher ${deleteTarget.code} (${deleteTarget.name})?`
              : `Permanently delete voucher ${deleteTarget.code} (${deleteTarget.name})?`
          }
          label={isId ? "Hapus Voucher" : "Delete Voucher"}
          cancelLabel={isId ? "Batal" : "Cancel"}
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => confirmDeleteVoucher(deleteTarget)}
        />
      )}
      {reauthDialog}
    </div>
  );
}

function CreateVoucherDialog({
  open,
  isId,
  onClose,
  onCreated,
}: {
  open: boolean;
  isId: boolean;
  onClose: () => void;
  onCreated: (items: AdminVoucherItem[]) => void;
}) {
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { handleReauthError, reauthDialog } = useAdminReauth(isId);

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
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
      setCode("");
      setName("");
      setDodoDiscountCode("");
      setIsFreePlanVoucher(false);
      notifySuccess(isId ? "Voucher berhasil dibuat." : "Voucher created.");
      onCreated(fresh.items);
    } catch (err) {
      if (handleReauthError(err, () => submit())) return;
      const msg = isId
        ? "Gagal membuat voucher. Periksa input atau batas margin minimum."
        : "Failed to create voucher. Check fields or minimum profit margin guardrail.";
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <StudioActionDialog
      open={open}
      wide
      busy={busy}
      title={isId ? "Buat Voucher Baru" : "Create New Voucher"}
      onClose={onClose}
    >
      <form className={`${styles.adminForm} ${styles.dialogForm}`} onSubmit={submit} aria-busy={busy}>
        <label className={styles.freeVoucherBox}>
          <input
            type="checkbox"
            checked={isFreePlanVoucher}
            disabled={busy}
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
              ? "Bulan pertama gratis $0 tanpa pajak eksternal; metode pembayaran tetap wajib untuk perpanjangan berikutnya."
              : "First cycle is $0.00 with zero external tax; payment method remains required for automatic renewal."}
          </span>
        </label>

        <div className={dialogStyles.cols2}>
          <label>
            <FieldCaption required>{isId ? "Kode Voucher" : "Voucher Code"}</FieldCaption>
            <input
              required
              disabled={busy}
              minLength={3}
              maxLength={32}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="FREE5USERS"
            />
          </label>
          <label>
            <FieldCaption required>{isId ? "Nama Promo" : "Campaign Name"}</FieldCaption>
            <input
              required
              disabled={busy}
              minLength={2}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="VIP Launch Promo"
            />
          </label>

          {!isFreePlanVoucher && (
            <label>
              <FieldCaption required>{isId ? "Jenis Diskon" : "Discount Type"}</FieldCaption>
              <select disabled={busy} value={discountType} onChange={(e) => setDiscountType(e.target.value as typeof discountType)}>
                <option value="percentage_capped">{isId ? "Persentase + Batas Maks" : "Percentage + Max Cap"}</option>
                <option value="percentage">{isId ? "Persentase" : "Percentage"}</option>
                <option value="fixed">{isId ? "Nominal Tetap (USD)" : "Fixed Amount (USD)"}</option>
              </select>
            </label>
          )}
          {!isFreePlanVoucher && discountType !== "fixed" && (
            <label>
              <FieldCaption required>{isId ? "Diskon (%)" : "Percent (%)"}</FieldCaption>
              <input placeholder="10" disabled={busy} type="number" min={1} max={100} value={percent} onChange={(e) => setPercent(e.target.value)} required />
            </label>
          )}
          {!isFreePlanVoucher && discountType === "percentage_capped" && (
            <label>
              <FieldCaption required>{isId ? "Potongan Maks (USD)" : "Max Cap (USD)"}</FieldCaption>
              <input placeholder="3.00" disabled={busy} type="number" step="0.01" min={0.1} value={maxDollars} onChange={(e) => setMaxDollars(e.target.value)} required />
            </label>
          )}
          {!isFreePlanVoucher && discountType === "fixed" && (
            <label>
              <FieldCaption required>{isId ? "Potongan Tetap (USD)" : "Fixed Off (USD)"}</FieldCaption>
              <input placeholder="2.00" disabled={busy} type="number" step="0.01" min={0.1} value={fixedDollars} onChange={(e) => setFixedDollars(e.target.value)} required />
            </label>
          )}
          {!isFreePlanVoucher && (
            <label>
              <FieldCaption required>{isId ? "Berlaku Untuk" : "Applies To"}</FieldCaption>
              <select disabled={busy} value={appliesTo} onChange={(e) => setAppliesTo(e.target.value as typeof appliesTo)}>
                <option value="all">{isId ? "Semua (Paket & Top-up)" : "All (Plans & Top-ups)"}</option>
                <option value="subscription">{isId ? "Langganan Saja" : "Subscriptions Only"}</option>
                <option value="topup">{isId ? "Top-up Saja" : "Top-ups Only"}</option>
              </select>
            </label>
          )}

          <label>
            <FieldCaption>{isId ? "Kedaluwarsa (UTC+7)" : "Expires At (UTC+7)"}</FieldCaption>
            <input disabled={busy} type="datetime-local" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
          </label>
          <label>
            <FieldCaption>{isId ? "Maks Total Klaim" : "Max Total Claims"}</FieldCaption>
            <input disabled={busy} type="number" min={1} value={maxTotalUses} onChange={(e) => setMaxTotalUses(e.target.value)} placeholder={isId ? "Tanpa batas" : "Unlimited"} />
          </label>
          <label>
            <FieldCaption>{isId ? "Maks Klaim per User" : "Max Claims per User"}</FieldCaption>
            <input disabled={busy} type="number" min={1} value={maxUsesPerUser} onChange={(e) => setMaxUsesPerUser(e.target.value)} placeholder="1" />
          </label>
          <label>
            <FieldCaption>{isId ? "Kode Diskon Dodo" : "Dodo Discount Code"}</FieldCaption>
            <input disabled={busy} maxLength={32} value={dodoDiscountCode} onChange={(e) => setDodoDiscountCode(e.target.value.trim())} placeholder={isId ? "Otomatis jika kosong" : "Auto-synced if blank"} />
          </label>
        </div>

        <div className={styles.inlineCheckRow}>
          <label className={styles.checkbox}>
            <input type="checkbox" disabled={busy} checked={firstPurchaseOnly} onChange={(e) => setFirstPurchaseOnly(e.target.checked)} />
            {isId ? "Hanya pembelian pertama" : "First purchase only"}
          </label>
          <label className={styles.checkbox}>
            <input type="checkbox" disabled={busy} checked={isPublicPromo} onChange={(e) => setIsPublicPromo(e.target.checked)} />
            {isId ? "Tampilkan di promo publik" : "Show in public promo banner"}
          </label>
          <label className={styles.checkbox}>
            <input type="checkbox" disabled={busy} checked={autoSyncDodo} onChange={(e) => setAutoSyncDodo(e.target.checked)} />
            {isId ? "Auto-sinkron ke Dodo Payments" : "Auto-sync to Dodo Payments"}
          </label>
        </div>

        {error && <p className={styles.error} role="alert">{error}</p>}

        <div className={styles.formActions}>
          <button type="button" className={workspace.secondary} disabled={busy} onClick={onClose}>
            {isId ? "Batal" : "Cancel"}
          </button>
          <button type="submit" className={workspace.primary} disabled={busy}>
            <Icon name="plus" size={15} />
            {busy ? (isId ? "Menyimpan..." : "Saving...") : (isId ? "Buat Voucher" : "Create Voucher")}
          </button>
        </div>
      </form>
    </StudioActionDialog>
    {reauthDialog}
    </>
  );
}
