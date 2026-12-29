"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Tooltip } from "@/app/studio-tooltip";
import dialogStyles from "@/app/dialog.module.css";
import workspace from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { TopUpPackView } from "@/modules/billing/topups";
import { adminRequest } from "./admin-api";
import { AdminEmpty, AdminStatus } from "./admin-ui";
import { useAdminReauth } from "./use-admin-reauth";
import styles from "./admin.module.css";

export function AdminTopUpsPanel({
  packs: initialPacks,
  locale,
}: {
  packs: TopUpPackView[];
  locale: string;
}) {
  const isId = locale === "id";
  const router = useRouter();
  const [packs, setPacks] = useState(initialPacks);
  const [editing, setEditing] = useState<TopUpPackView | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { handleReauthError, reauthDialog } = useAdminReauth(isId);

  async function savePack(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!editing || saving) return;
    setSaving(true);
    setError("");
    const snapshot = editing;
    try {
      await adminRequest(
        "/api/v1/admin/topups",
        {
          method: "PATCH",
          body: JSON.stringify({
            code: snapshot.code,
            name: snapshot.name.trim(),
            credits: snapshot.credits,
            priceCents: snapshot.priceCents,
            active: snapshot.active,
            dodoProductIdTest: snapshot.dodoProductIdTest?.trim() || null,
            dodoProductIdLive: snapshot.dodoProductIdLive?.trim() || null,
          }),
        },
        z.unknown(),
      );
      setPacks((prev) => prev.map((item) => (item.code === snapshot.code ? snapshot : item)));
      notifySuccess(isId ? `Paket top-up ${snapshot.code} diperbarui.` : `Top-up pack ${snapshot.code} updated.`);
      setEditing(null);
      router.refresh();
    } catch (err) {
      if (handleReauthError(err, () => savePack())) return;
      const msg = isId ? "Gagal menyimpan paket top-up." : "Failed to save top-up pack.";
      setError(msg);
      notifyError(msg);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="admin-topups-title" className={styles.sectionStack}>
      <header className={styles.panelHeader}>
        <div>
          <h2 id="admin-topups-title" className={styles.sectionTitle}>
            {isId ? "Paket Top-Up Kredit" : "Credit Top-Up Packs"}
          </h2>
          <p className={styles.cardSubtext}>
            {isId
              ? "Tersedia untuk semua paket aktif. Klik ikon edit untuk mengubah kredit, harga, atau ID produk Dodo."
              : "Available across all active plans. Edit any pack to update credits, pricing, or Dodo product IDs."}
          </p>
        </div>
      </header>

      {packs.length ? (
        <div className={styles.tableCard}>
          <table>
            <thead>
              <tr>
                <th scope="col">{isId ? "Paket" : "Pack"}</th>
                <th scope="col" className={styles.tableAmount}>{isId ? "Kredit" : "Credits"}</th>
                <th scope="col" className={styles.tableAmount}>{isId ? "Harga" : "Price"}</th>
                <th scope="col" className={styles.tableAmount}>{isId ? "Biaya / Kredit" : "Per Credit"}</th>
                <th scope="col">{isId ? "ID Dodo (Test / Live)" : "Dodo IDs (Test / Live)"}</th>
                <th scope="col">Status</th>
                <th scope="col" className={styles.tableActionsCell}>{isId ? "Aksi" : "Action"}</th>
              </tr>
            </thead>
            <tbody>
              {packs.map((pack) => (
                <tr key={pack.code}>
                  <td>
                    <div className={styles.tableUserCell}>
                      <strong>{pack.name}</strong>
                      <span className={`${styles.tableSubtext} ${styles.tableMono}`}>{pack.code.toUpperCase()}</span>
                    </div>
                  </td>
                  <td className={styles.tableAmount}>{pack.credits.toLocaleString(isId ? "id-ID" : "en-US")}</td>
                  <td className={styles.tableAmount}>${(pack.priceCents / 100).toFixed(2)}</td>
                  <td className={styles.tableAmount}>
                    ${(pack.priceCents / 100 / Math.max(1, pack.credits)).toFixed(4)}
                  </td>
                  <td>
                    <div className={styles.tableUserCell}>
                      <span className={`${styles.tableSubtext} ${styles.tableMono}`}>
                        T: {pack.dodoProductIdTest || "—"}
                      </span>
                      <span className={`${styles.tableSubtext} ${styles.tableMono}`}>
                        L: {pack.dodoProductIdLive || "—"}
                      </span>
                    </div>
                  </td>
                  <td>
                    <AdminStatus tone={pack.active ? "success" : "neutral"}>
                      {pack.active ? (isId ? "Aktif" : "Active") : (isId ? "Nonaktif" : "Inactive")}
                    </AdminStatus>
                  </td>
                  <td className={styles.tableActionsCell}>
                    <Tooltip content={isId ? "Ubah paket top-up" : "Edit top-up pack"} side="top">
                      <button
                        type="button"
                        className={styles.iconActionBtn}
                        aria-label={`${isId ? "Ubah" : "Edit"} ${pack.name}`}
                        onClick={() => {
                          setError("");
                          setEditing({ ...pack });
                        }}
                      >
                        <Icon name="edit" size={15} />
                      </button>
                    </Tooltip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <AdminEmpty icon="wallet" title={isId ? "Belum ada paket top-up" : "No top-up packs configured"} />
      )}

      <StudioActionDialog
        open={Boolean(editing)}
        wide
        busy={saving}
        title={editing ? `${isId ? "Ubah Paket Top-Up" : "Edit Top-Up Pack"} · ${editing.code.toUpperCase()}` : ""}
        onClose={() => setEditing(null)}
      >
        {editing && (
          <form className={`${styles.adminForm} ${styles.dialogForm}`} onSubmit={savePack} aria-busy={saving}>
            <div className={dialogStyles.cols2}>
              <label className={dialogStyles.span2}>
                <FieldCaption required>{isId ? "Nama Paket" : "Pack Name"}</FieldCaption>
                <input
                  required
                  disabled={saving}
                  placeholder={isId ? "Contoh: Starter Boost 500" : "e.g. Starter Boost 500"}
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                />
              </label>
              <label>
                <FieldCaption required>{isId ? "Jumlah Kredit" : "Credits"}</FieldCaption>
                <input
                  required
                  disabled={saving}
                  type="number"
                  min={50}
                  placeholder="500"
                  value={editing.credits}
                  onChange={(e) => setEditing({ ...editing, credits: Number(e.target.value) || 50 })}
                />
              </label>
              <label>
                <FieldCaption required>{isId ? "Harga (USD cents)" : "Price (USD cents)"}</FieldCaption>
                <input
                  required
                  disabled={saving}
                  type="number"
                  min={100}
                  placeholder="500"
                  value={editing.priceCents}
                  onChange={(e) => setEditing({ ...editing, priceCents: Number(e.target.value) || 100 })}
                />
              </label>
              <label>
                <FieldCaption>{isId ? "ID Produk Dodo (Test)" : "Dodo Product ID (Test)"}</FieldCaption>
                <input
                  disabled={saving}
                  placeholder="pdt_…"
                  value={editing.dodoProductIdTest ?? ""}
                  onChange={(e) => setEditing({ ...editing, dodoProductIdTest: e.target.value || null })}
                />
              </label>
              <label>
                <FieldCaption>{isId ? "ID Produk Dodo (Live)" : "Dodo Product ID (Live)"}</FieldCaption>
                <input
                  disabled={saving}
                  placeholder="pdt_…"
                  value={editing.dodoProductIdLive ?? ""}
                  onChange={(e) => setEditing({ ...editing, dodoProductIdLive: e.target.value || null })}
                />
              </label>
            </div>

            <label className={styles.checkbox}>
              <input
                type="checkbox"
                disabled={saving}
                checked={editing.active}
                onChange={(e) => setEditing({ ...editing, active: e.target.checked })}
              />
              {isId ? "Aktif" : "Active"} (${(editing.priceCents / 100).toFixed(2)} · ${(editing.priceCents / 100 / Math.max(1, editing.credits)).toFixed(4)}/cr)
            </label>

            {error && <p className={styles.error} role="alert">{error}</p>}

            <div className={styles.formActions}>
              <button type="button" className={workspace.secondary} disabled={saving} onClick={() => setEditing(null)}>
                {isId ? "Batal" : "Cancel"}
              </button>
              <button type="submit" className={workspace.primary} disabled={saving}>
                <Icon name="save" size={15} />
                {saving ? (isId ? "Menyimpan..." : "Saving...") : (isId ? "Simpan" : "Save")}
              </button>
            </div>
          </form>
        )}
      </StudioActionDialog>
      {reauthDialog}
    </section>
  );
}
