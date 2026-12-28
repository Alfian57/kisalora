"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { TopUpPackView } from "@/modules/billing/topups";
import { adminRequest } from "./admin-api";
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
  const [savingCode, setSavingCode] = useState<string | null>(null);

  async function savePack(pack: TopUpPackView) {
    setSavingCode(pack.code);
    try {
      await adminRequest(
        "/api/v1/admin/topups",
        {
          method: "PATCH",
          body: JSON.stringify({
            code: pack.code,
            name: pack.name,
            credits: pack.credits,
            priceCents: pack.priceCents,
            active: pack.active,
            dodoProductIdTest: pack.dodoProductIdTest || null,
            dodoProductIdLive: pack.dodoProductIdLive || null,
          }),
        },
        z.unknown(),
      );
      notifySuccess(isId ? `Paket top-up ${pack.code} diperbarui.` : `Top-up pack ${pack.code} updated.`);
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal menyimpan paket top-up." : "Failed to save top-up pack.");
    } finally {
      setSavingCode(null);
    }
  }

  return (
    <section className={`${workspace.panel} ${styles.adminForm}`} style={{ marginTop: "1rem" }}>
      <h2 className={styles.sectionTitle}>{isId ? "Paket Top-Up Kredit (Semua Plan)" : "Credit Top-Up Packs (All Plans)"}</h2>
      <div className={styles.modelList}>
        {packs.map((pack, idx) => (
          <div key={pack.code} className={styles.voucherCard} style={{ border: "1px solid rgba(223,190,120,0.18)", borderRadius: 10, padding: "0.85rem" }}>
            <div className={styles.adminFormGrid}>
              <label>
                <FieldCaption>{pack.code.toUpperCase()} · {isId ? "Nama" : "Name"}</FieldCaption>
                <input
                  value={pack.name}
                  onChange={(e) => setPacks((prev) => prev.map((p, i) => (i === idx ? { ...p, name: e.target.value } : p)))}
                />
              </label>
              <label>
                <FieldCaption>{isId ? "Kredit" : "Credits"}</FieldCaption>
                <input
                  type="number"
                  min={50}
                  value={pack.credits}
                  onChange={(e) => setPacks((prev) => prev.map((p, i) => (i === idx ? { ...p, credits: Number(e.target.value) || 50 } : p)))}
                />
              </label>
              <label>
                <FieldCaption>{isId ? "Harga (USD cents)" : "Price (USD cents)"}</FieldCaption>
                <input
                  type="number"
                  min={100}
                  value={pack.priceCents}
                  onChange={(e) => setPacks((prev) => prev.map((p, i) => (i === idx ? { ...p, priceCents: Number(e.target.value) || 100 } : p)))}
                />
              </label>
              <label>
                <FieldCaption>{isId ? "ID Produk Dodo (Test)" : "Dodo Product ID (Test)"}</FieldCaption>
                <input
                  value={pack.dodoProductIdTest ?? ""}
                  onChange={(e) => setPacks((prev) => prev.map((p, i) => (i === idx ? { ...p, dodoProductIdTest: e.target.value || null } : p)))}
                />
              </label>
              <label>
                <FieldCaption>{isId ? "ID Produk Dodo (Live)" : "Dodo Product ID (Live)"}</FieldCaption>
                <input
                  value={pack.dodoProductIdLive ?? ""}
                  onChange={(e) => setPacks((prev) => prev.map((p, i) => (i === idx ? { ...p, dodoProductIdLive: e.target.value || null } : p)))}
                />
              </label>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "0.65rem" }}>
              <label className={styles.checkbox}>
                <input
                  type="checkbox"
                  checked={pack.active}
                  onChange={(e) => setPacks((prev) => prev.map((p, i) => (i === idx ? { ...p, active: e.target.checked } : p)))}
                />
                {isId ? "Aktif" : "Active"} (${(pack.priceCents / 100).toFixed(2)} · ${(pack.priceCents / 100 / Math.max(1, pack.credits)).toFixed(4)}/cr)
              </label>
              <button type="button" className={workspace.primary} disabled={savingCode === pack.code} onClick={() => void savePack(pack)}>
                <Icon name="save" size={14} />{savingCode === pack.code ? (isId ? "Menyimpan..." : "Saving...") : (isId ? "Simpan" : "Save")}
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
