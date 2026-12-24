"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLocale } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import css from "../production.module.css";

const referenceSlots = [
  "front",
  "back",
  "sideLeft",
  "sideRight",
  "threeQuarter",
  "faceDetail",
  "bodyDetail",
  "outfitDetail",
  "expression",
  "pose",
] as const;

type SlotItem = {
  slot: string;
  assetId: string;
  notes?: string;
};

const slotLabels: Record<string, { en: string; id: string; hintEn: string; hintId: string }> = {
  front: { en: "Front View", id: "Tampak Depan", hintEn: "Full body facing forward", hintId: "Badan penuh menghadap depan" },
  back: { en: "Back View", id: "Tampak Belakang", hintEn: "Rear silhouette & cape/hair", hintId: "Siluet belakang, rambut & jubah" },
  sideLeft: { en: "Left Side", id: "Samping Kiri", hintEn: "Full left profile", hintId: "Profil samping kiri penuh" },
  sideRight: { en: "Right Side", id: "Samping Kanan", hintEn: "Full right profile", hintId: "Profil samping kanan penuh" },
  threeQuarter: { en: "3/4 Angle", id: "Sudut 3/4", hintEn: "45° turnaround angle", hintId: "Sudut putar 45 derajat" },
  faceDetail: { en: "Face Details", id: "Detail Wajah", hintEn: "Eyes, scars, hair close-up", hintId: "Close-up mata, rambut & ciri wajah" },
  bodyDetail: { en: "Body Details", id: "Detail Tubuh", hintEn: "Proportions, hands, posture, marks", hintId: "Proporsi, tangan, postur & tanda tubuh" },
  outfitDetail: { en: "Outfit & Props", id: "Detail Kostum", hintEn: "Fabric, emblem, belt, accessories", hintId: "Tekstur kain, emblem & aksesori" },
  expression: { en: "Expressions", id: "Ekspresi", hintEn: "Mood & facial range", hintId: "Variasi ekspresi emosi" },
  pose: { en: "Action Pose", id: "Pose Aksi", hintEn: "Signature dynamic stance", hintId: "Pose gerakan khas karakter" },
};

export function CharacterReferenceSheet({
  versionId,
  editable,
  approved,
  fullReferenceKit,
  slots,
  images,
  onGenerateSlot,
}: {
  versionId: string;
  editable: boolean;
  approved: boolean;
  fullReferenceKit: boolean;
  slots: SlotItem[];
  images: Array<{ value: string; label: string }>;
  onGenerateSlot: (slot: string) => void;
}) {
  const locale = useLocale();
  const router = useRouter();
  const isId = locale === "id";
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [kitBusy, setKitBusy] = useState(false);

  const bySlot = new Map(slots.map((s) => [s.slot, s]));

  async function assignSlot(slot: string, assetId: string | null, notes?: string) {
    if (!editable || approved || busySlot) return;
    setBusySlot(slot);
    try {
      const res = await fetch(`/api/v1/character-versions/${versionId}/references`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slot, assetId, ...(notes !== undefined ? { notes } : {}) }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menyimpan slot referensi." : "Failed to save reference slot.");
        return;
      }
      notifySuccess(isId ? "Slot referensi diperbarui." : "Reference slot updated.");
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal menyimpan slot referensi." : "Failed to save reference slot.");
    } finally {
      setBusySlot(null);
    }
  }

  async function generateFullKit() {
    if (!editable || kitBusy) return;
    setKitBusy(true);
    try {
      const res = await fetch(`/api/v1/character-versions/${versionId}/reference-kit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelCode: "image-reference",
          slots: ["front", "back", "sideLeft", "sideRight", "faceDetail", "bodyDetail"],
        }),
      });
      if (!res.ok) {
        notifyError(
          res.status === 403
            ? isId
              ? "Paket saat ini tidak mencakup Full Reference Kit."
              : "Your current plan does not include the Full Reference Kit."
            : isId
              ? "Gagal menjadwalkan reference kit."
              : "Failed to queue reference kit.",
        );
        return;
      }
      const json = (await res.json()) as { data: { queued: unknown[]; failed: unknown[] } };
      notifySuccess(
        isId
          ? `${json.data.queued.length} sudut referensi masuk antrean AI.`
          : `${json.data.queued.length} reference views queued for AI generation.`,
      );
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal menjadwalkan reference kit." : "Failed to queue reference kit.");
    } finally {
      setKitBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15 }}>
            {isId ? "Lembar Referensi Multi-Sudut & Detail Tubuh" : "Multi-Angle Turnaround & Body Detail Sheet"}
          </h3>
          <p className={css.text} style={{ margin: "2px 0 0", opacity: 0.78 }}>
            {isId
              ? "Simpan tampak depan, belakang, samping, dan detail tubuh agar seluruh hasil generate AI konsisten."
              : "Store front, back, side views, and body details so AI generation stays consistent across shots."}
          </p>
        </div>
        {editable && (
          <button
            type="button"
            className={css.btn}
            disabled={kitBusy || !fullReferenceKit}
            onClick={generateFullKit}
            title={fullReferenceKit ? undefined : isId ? "Tersedia di Starter+" : "Available on Starter+"}
          >
            <Icon name={fullReferenceKit ? "sparkles" : "lock"} size={14} />
            {kitBusy
              ? isId ? "Menjadwalkan..." : "Queuing..."
              : isId ? "Generate Reference Kit" : "Generate Reference Kit"}
          </button>
        )}
      </div>

      <div className={css.gallery}>
        {referenceSlots.map((slot) => {
          const entry = bySlot.get(slot);
          const meta = slotLabels[slot] ?? { en: slot, id: slot, hintEn: "", hintId: "" };
          const label = isId ? meta.id : meta.en;
          const hint = isId ? meta.hintId : meta.hintEn;
          const isBusy = busySlot === slot;
          return (
            <div key={slot} className={css.slot} style={{ display: "grid", gap: 6, padding: 8 }}>
              <span className={css.slotFrame}>
                {entry?.assetId ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/api/v1/assets/${entry.assetId}/content`} alt={label} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                ) : (
                  <Icon name="image" size={24} />
                )}
              </span>
              <strong style={{ fontSize: 12 }}>{label}</strong>
              <small style={{ fontSize: 11, opacity: 0.72 }}>{hint}</small>
              {entry?.notes && (
                <small style={{ fontSize: 11, opacity: 0.85, fontStyle: "italic" }}>{entry.notes}</small>
              )}
              {editable && (
                <div style={{ display: "grid", gap: 4 }}>
                  <button
                    type="button"
                    className={css.btn}
                    style={{ fontSize: 11, padding: "4px 8px" }}
                    onClick={() => onGenerateSlot(slot)}
                  >
                    <Icon name="sparkles" size={12} />
                    {isId ? "Generate AI" : "AI Generate"}
                  </button>
                  {!approved && (
                    <select
                      aria-label={label}
                      disabled={isBusy}
                      value={entry?.assetId ?? ""}
                      onChange={(e) => void assignSlot(slot, e.target.value || null, entry?.notes)}
                      style={{ fontSize: 11 }}
                    >
                      <option value="">{isId ? "Pilih aset..." : "Assign asset..."}</option>
                      {images.map((img) => (
                        <option key={img.value} value={img.value}>{img.label}</option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
