"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { CustomTaxonomyItem, NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { CharacterCustomLooks, type CustomLookItem } from "./character-custom-looks";
import { CharacterDirectorTools } from "./character-director-tools";
import { useCharacterQuotePreview } from "./use-character-quote-preview";
import prodCss from "../production.module.css";
import css from "./character-tabs.module.css";

const legacySlotNames = new Set([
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
]);

type SlotItem = {
  slot: string;
  assetId: string;
  notes?: string;
};

const terminalJobStatuses = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

function parseInitialAccessories(items?: string[], text?: string): string[] {
  const fromText = text
    ? text
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  return [...new Set([...(items ?? []), ...fromText])].slice(0, 12);
}

export function CharacterReferenceSheet({
  universeId,
  universeRevision,
  creativeConfig,
  characterId,
  characterName,
  videoIdAssetId,
  versionId,
  editable,
  aiAllowed = false,
  provider,
  customLookKinds = [],
  slots,
  looks = [],
  images,
  initialAccessoryItems = [],
  initialAccessoriesText = "",
  onMutated,
}: {
  universeId: string;
  universeRevision?: number;
  creativeConfig?: NormalizedCreativeConfig;
  characterId?: string;
  characterName?: string;
  videoIdAssetId?: string | null;
  versionId: string;
  editable: boolean;
  aiAllowed?: boolean;
  fullReferenceKit?: boolean;
  provider: "mock" | "live";
  customLookKinds?: CustomTaxonomyItem[];
  slots: SlotItem[];
  looks?: CustomLookItem[];
  images: Array<{ value: string; label: string }>;
  initialAccessoryItems?: string[];
  initialAccessoriesText?: string;
  onMutated?: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations("production");
  const router = useRouter();
  const isId = locale === "id";

  const [generatingSlots, setGeneratingSlots] = useState<Record<string, string>>({});
  const [sheetMode, setSheetMode] = useState<"headless_3panel" | "classic_turnaround">(
    creativeConfig?.filmmakingDefaults?.headlessSheetDefault === false ? "classic_turnaround" : "headless_3panel",
  );
  const [organicRealism, setOrganicRealism] = useState<boolean>(
    creativeConfig?.filmmakingDefaults?.organicRealismDefault ?? true,
  );
  const [inspectMode, setInspectMode] = useState<"color" | "grayscale" | "silhouette">("color");
  const [accessoryItems, setAccessoryItems] = useState<string[]>(() =>
    parseInitialAccessories(initialAccessoryItems, initialAccessoriesText),
  );
  const [accessoryDraft, setAccessoryDraft] = useState("");
  const [pickingSlot, setPickingSlot] = useState<"" | "masterSheet" | "accessoriesSheet">("");
  const [pendingAction, setPendingAction] = useState<
    { slot: "masterSheet" | "accessoriesSheet"; label: string; idempotencyKey: string } | null
  >(null);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const pollTimers = useRef<Map<string, number>>(new Map());
  const [candidates, setCandidates] = useState<Array<{ id: string; assetId: string; targetSlot: string | null }>>([]);

  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (!dialog) return;
    if (pendingAction) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [pendingAction]);

  useEffect(() => {
    const timers = pollTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (!editable) return;
    let active = true;
    async function refresh() {
      const response = await fetch(`/api/v1/generation/jobs?characterVersionId=${versionId}`);
      if (!response.ok || !active) return;
      const { data } = (await response.json()) as {
        data: Array<{ id: string; assetId: string | null; targetSlot: string | null; status: string; approvedAt: string | null }>;
      };
      if (active) {
        setCandidates(
          data
            .filter((item) => item.status === "COMPLETED" && item.assetId && !item.approvedAt)
            .map((item) => ({ ...item, assetId: item.assetId! })),
        );
      }
    }
    void refresh().catch(() => undefined);
    const timer = window.setInterval(() => void refresh().catch(() => undefined), 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [versionId, editable]);

  const bySlot = new Map(slots.map((s) => [s.slot, s]));
  const masterEntry = bySlot.get("masterSheet");
  const accessoriesEntry = bySlot.get("accessoriesSheet");
  const legacyEntries = slots.filter((s) => legacySlotNames.has(s.slot) && Boolean(s.assetId));
  const filledConsolidated = Number(Boolean(masterEntry?.assetId)) + Number(Boolean(accessoriesEntry?.assetId));

  const { loading: quoteLoading, preview: quotePreview } = useCharacterQuotePreview(
    universeId,
    Boolean(pendingAction),
    pendingAction ? 1 : 0,
    Boolean(masterEntry?.assetId) || images.length > 0,
  );

  async function approveCandidate(id: string) {
    const response = await fetch(`/api/v1/asset-versions/${id}/approve`, { method: "POST" });
    if (!response.ok) {
      notifyError(isId ? "Gagal menyetujui referensi." : "Could not approve reference.");
      return;
    }
    setCandidates((items) => items.filter((item) => item.assetId !== id));
    onMutated?.();
    router.refresh();
  }

  async function assignExistingAsset(slot: "masterSheet" | "accessoriesSheet", assetId: string | null) {
    if (!editable) return;
    setPickingSlot(slot);
    try {
      const res = await fetch(`/api/v1/character-versions/${encodeURIComponent(versionId)}/references`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slot,
          assetId: assetId || null,
          ...(slot === "accessoriesSheet" && accessoryItems.length > 0
            ? { notes: accessoryItems.join(", ").slice(0, 500) }
            : {}),
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menyimpan lembar referensi." : "Could not save reference sheet.");
        return;
      }
      notifySuccess(isId ? "Lembar referensi diperbarui." : "Reference sheet updated.");
      onMutated?.();
      router.refresh();
    } finally {
      setPickingSlot("");
    }
  }

  function scheduleJobPoll(slot: string, jobId: string, label: string, attempt = 0) {
    const existing = pollTimers.current.get(slot);
    if (existing) window.clearTimeout(existing);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/v1/generation/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" });
        if (!res.ok) throw new Error("poll failed");
        const json = (await res.json()) as { data?: { status?: string } };
        const status = json.data?.status ?? "";
        if (status === "COMPLETED") {
          pollTimers.current.delete(slot);
          setGeneratingSlots((prev) => {
            const next = { ...prev };
            delete next[slot];
            return next;
          });
          notifySuccess(isId ? `${label} siap ditinjau.` : `${label} ready for review.`);
          onMutated?.();
          router.refresh();
          return;
        }
        if (terminalJobStatuses.has(status)) {
          pollTimers.current.delete(slot);
          setGeneratingSlots((prev) => {
            const next = { ...prev };
            delete next[slot];
            return next;
          });
          notifyError(isId ? `Gagal generate ${label}.` : `Failed to generate ${label}.`);
          return;
        }
        if (attempt < 90) scheduleJobPoll(slot, jobId, label, attempt + 1);
      } catch {
        if (attempt < 6) scheduleJobPoll(slot, jobId, label, attempt + 1);
      }
    }, 2000);
    pollTimers.current.set(slot, timer);
  }

  async function executeSlotGeneration(
    slot: "masterSheet" | "accessoriesSheet",
    label: string,
    idempotencyKey: string,
    accepted: boolean,
  ) {
    if (!editable || generatingSlots[slot]) return;
    if (provider === "live" && !accepted) return;
    setGeneratingSlots((prev) => ({ ...prev, [slot]: "starting" }));
    try {
      const res = await fetch(`/api/v1/character-versions/${versionId}/references/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          slot,
          ...(slot === "masterSheet" ? { sheetMode, organicRealism } : { organicRealism }),
          ...(slot === "accessoriesSheet" && accessoryItems.length > 0 ? { accessoryItems } : {}),
          ...(provider === "live" && accepted ? { providerProcessingAccepted: true as const } : {}),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = err?.error?.code;
        setGeneratingSlots((prev) => {
          const next = { ...prev };
          delete next[slot];
          return next;
        });
        notifyError(
          code === "INSUFFICIENT_CREDITS"
            ? isId ? "Kredit tidak mencukupi untuk generate gambar ini." : "Not enough credits to generate this image."
            : code === "JOB_LIMIT_REACHED"
              ? isId ? "Batas antrean aktif tercapai." : "Active job limit reached."
              : isId ? `Gagal menjadwalkan generate ${label}.` : `Failed to start generation for ${label}.`,
        );
        return;
      }
      const json = (await res.json()) as { data: { jobId: string; creditsReserved: number } };
      setGeneratingSlots((prev) => ({ ...prev, [slot]: json.data.jobId }));
      notifySuccess(
        isId
          ? `Membuat ${label} (${json.data.creditsReserved} kredit)...`
          : `Generating ${label} (${json.data.creditsReserved} credits)...`,
      );
      scheduleJobPoll(slot, json.data.jobId, label);
    } catch {
      setGeneratingSlots((prev) => {
        const next = { ...prev };
        delete next[slot];
        return next;
      });
      notifyError(isId ? `Gagal menjadwalkan generate ${label}.` : `Failed to start generation for ${label}.`);
    }
  }

  function addAccessoryChip() {
    const clean = accessoryDraft.trim();
    if (!clean || accessoryItems.length >= 12) return;
    if (!accessoryItems.includes(clean)) setAccessoryItems((prev) => [...prev, clean]);
    setAccessoryDraft("");
  }

  function requestGeneration(slot: "masterSheet" | "accessoriesSheet") {
    if (!editable || generatingSlots[slot]) return;
    const label =
      slot === "masterSheet"
        ? (isId ? "Master Character Sheet (1 Gambar)" : "Master Character Sheet (1 Image)")
        : (isId ? "Consolidated Accessories Sheet (1 Foto)" : "Consolidated Accessories Sheet (1 Photo)");
    setConsentAccepted(false);
    setPendingAction({ slot, label, idempotencyKey: crypto.randomUUID() });
  }

  function confirmPendingAction() {
    if (!pendingAction) return;
    if (provider === "live" && !consentAccepted) return;
    const action = pendingAction;
    setPendingAction(null);
    void executeSlotGeneration(action.slot, action.label, action.idempotencyKey, consentAccepted);
  }

  return (
    <div className={css.panelStack}>
      <div className={css.sectionHeader}>
        <div className={css.sectionHeaderMeta}>
          <div className={css.sectionHeaderTitle}>
            <h3>{isId ? "Lembar Referensi Karakter 1 Gambar (Hemat Token)" : "Consolidated 1-Image Character Reference Studio"}</h3>
          </div>
          <small>
            {isId
              ? "Tampak depan, belakang, samping, sudut 3/4, detail wajah & ekspresi digabung dalam 1 gambar 2K (~85% lebih hemat kredit & token)."
              : "Front, back, side profiles, 3/4 view, face close-up & expressions unified into ONE 2K image (~85% credit & token savings)."}
          </small>
        </div>
        <div className={css.sectionHeaderRight}>
          <span className={css.countPill}>{`${filledConsolidated} / 2`}</span>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 14 }}>
        {/* Card 1: Master Character Turnaround Sheet */}
        <article className={css.slotCard} data-filled={Boolean(masterEntry?.assetId) || undefined}>
          <div
            style={{
              position: "relative",
              aspectRatio: "16 / 9",
              background: "#101214",
              overflow: "hidden",
              borderBottom: "1px solid rgba(223, 190, 120, 0.16)",
            }}
          >
            {masterEntry?.assetId ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/v1/assets/${masterEntry.assetId}/content`}
                alt={isId ? "Master Character Sheet" : "Master Character Sheet"}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                  background: inspectMode === "silhouette" ? "#808080" : undefined,
                  filter:
                    inspectMode === "grayscale"
                      ? "grayscale(1) contrast(1.12)"
                      : inspectMode === "silhouette"
                        ? "grayscale(1) contrast(1.45)"
                        : undefined,
                  transform: inspectMode === "silhouette" ? "scale(0.28)" : undefined,
                  transition: "transform 160ms ease, filter 160ms ease",
                }}
              />
            ) : (
              <div className={css.slotEmptyPlaceholder}>
                <Icon name="user" size={24} className={css.slotEmptyIcon} />
                <span>{isId ? "Belum ada Master Sheet (16:9 · 2K)" : "No Master Sheet yet (16:9 · 2K)"}</span>
              </div>
            )}
            {generatingSlots.masterSheet && (
              <div className={css.slotGeneratingOverlay} role="status">
                <span className={css.slotSpinner} aria-hidden="true" />
                <span>{isId ? "Membuat Master Sheet..." : "Generating Master Sheet..."}</span>
              </div>
            )}
          </div>
          <div className={css.slotBody}>
            <div className={css.slotHead}>
              <strong className={css.slotTitle}>
                {sheetMode === "headless_3panel"
                  ? (isId ? "1. Master Sheet (3-Panel Headless Anti-Drift)" : "1. Master Sheet (3-Panel Headless Anti-Drift)")
                  : (isId ? "1. Master Character Sheet (Classic Turnaround)" : "1. Master Character Sheet (Classic Turnaround)")}
              </strong>
              <small className={css.slotHint}>
                {sheetMode === "headless_3panel"
                  ? (isId
                      ? "Latar abu-abu #808080: Close-Up Wajah 4K + Tubuh Depan Tanpa Kepala + Tubuh Belakang Tanpa Kepala agar model video selalu mengambil wajah HD."
                      : "Neutral #808080 backdrop: Hi-Res Face Close-Up + Headless Front Body + Headless Back Body to prevent face drift in wide shots.")
                  : (isId
                      ? "Depan · Belakang · Samping Kiri/Kanan · 3/4 · Close-Up Wajah & Ekspresi · Kostum Utama dalam 1 gambar."
                      : "Front · Back · Left/Right Sides · 3/4 · Face Close-Up & Expressions · Core Outfit in ONE image.")}
              </small>
              {masterEntry?.assetId && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  {(["color", "grayscale", "silhouette"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={prodCss.tab}
                      aria-pressed={inspectMode === mode}
                      style={{ padding: "2px 8px", fontSize: 11, minHeight: 28 }}
                      onClick={() => setInspectMode(mode)}
                    >
                      {mode === "color"
                        ? (isId ? "Warna" : "Color")
                        : mode === "grayscale"
                          ? (isId ? "Grayscale" : "Grayscale")
                          : (isId ? "Siluet 25%" : "25% Silhouette")}
                    </button>
                  ))}
                  <a href={`/api/v1/assets/${masterEntry.assetId}/content`} target="_blank" rel="noopener noreferrer">
                    {isId ? "Lihat ukuran penuh" : "View full size"}
                  </a>
                </div>
              )}
            </div>
            {editable && (
              <div style={{ display: "grid", gap: 8 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <select
                    aria-label={isId ? "Mode Master Sheet" : "Master Sheet Mode"}
                    value={sheetMode}
                    onChange={(e) => setSheetMode(e.target.value as "headless_3panel" | "classic_turnaround")}
                    style={{ flex: 1, minWidth: 180 }}
                  >
                    <option value="headless_3panel">
                      {isId ? "3-Panel Headless (Default Anti-Drift)" : "3-Panel Headless (Default Anti-Drift)"}
                    </option>
                    <option value="classic_turnaround">
                      {isId ? "Classic Full Turnaround" : "Classic Full Turnaround"}
                    </option>
                  </select>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5 }}>
                    <input
                      type="checkbox"
                      checked={organicRealism}
                      onChange={(e) => setOrganicRealism(e.target.checked)}
                    />
                    <span>{isId ? "Realisme Organik" : "Organic Realism"}</span>
                  </label>
                </div>
                <select
                  aria-label={isId ? "Pilih gambar untuk Master Sheet" : "Pick image for Master Sheet"}
                  value={masterEntry?.assetId ?? ""}
                  disabled={pickingSlot === "masterSheet"}
                  onChange={(e) => void assignExistingAsset("masterSheet", e.target.value || null)}
                >
                  <option value="">{isId ? "Pilih dari Media Library..." : "Select from Media Library..."}</option>
                  {images.map((img) => (
                    <option key={img.value} value={img.value}>{img.label}</option>
                  ))}
                </select>
                {aiAllowed && (
                  <button
                    type="button"
                    className={prodCss.primary}
                    disabled={Boolean(generatingSlots.masterSheet)}
                    onClick={() => requestGeneration("masterSheet")}
                  >
                    <Icon name="sparkles" size={14} />
                    {generatingSlots.masterSheet
                      ? (isId ? "Generating..." : "Generating...")
                      : (isId ? "Generate Master Sheet (1 Gambar · ~8 cr)" : "Generate Master Sheet (1 Image · ~8 cr)")}
                  </button>
                )}
              </div>
            )}
          </div>
        </article>

        {/* Card 2: Consolidated Accessories & Extra Details Sheet */}
        <article className={css.slotCard} data-filled={Boolean(accessoriesEntry?.assetId) || undefined}>
          <div
            style={{
              position: "relative",
              aspectRatio: "16 / 9",
              background: "#101214",
              overflow: "hidden",
              borderBottom: "1px solid rgba(223, 190, 120, 0.16)",
            }}
          >
            {accessoriesEntry?.assetId ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/v1/assets/${accessoriesEntry.assetId}/content`}
                alt={isId ? "Accessories Sheet" : "Accessories Sheet"}
                style={{ width: "100%", height: "100%", objectFit: "contain" }}
              />
            ) : (
              <div className={css.slotEmptyPlaceholder}>
                <span className={css.slotEmptyIcon}><Icon name="tag" size={20} /></span>
                <span>{isId ? "1 Foto untuk Semua Aksesoris & Detail" : "1 Photo for All Accessories & Details"}</span>
              </div>
            )}
            {generatingSlots.accessoriesSheet && (
              <div className={css.slotGeneratingOverlay} role="status">
                <span className={css.slotSpinner} aria-hidden="true" />
                <span>{isId ? "Membuat Accessories Sheet..." : "Generating Accessories Sheet..."}</span>
              </div>
            )}
          </div>
          <div className={css.slotBody}>
            <div className={css.slotHead}>
              <strong className={css.slotTitle}>
                {isId ? "2. Aksesoris & Detail Tambahan (1 Foto)" : "2. Accessories & Extra Details (1 Photo)"}
              </strong>
              <small className={css.slotHint}>
                {isId
                  ? "Punya beberapa aksesoris (senjata, jimat, tas, sepatu, emblem)? Semua digabung dalam 1 foto flat-lay rapi."
                  : "Have multiple accessories (weapon, amulet, satchel, boots, crest)? All combined into ONE flat-lay photo."}
              </small>
              {accessoriesEntry?.assetId && (
                <a href={`/api/v1/assets/${accessoriesEntry.assetId}/content`} target="_blank" rel="noopener noreferrer">
                  {isId ? "Lihat ukuran penuh" : "View full size"}
                </a>
              )}
            </div>

            {accessoryItems.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {accessoryItems.map((item) => (
                  <span
                    key={item}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      fontSize: 11.5,
                      padding: "2px 8px",
                      borderRadius: 999,
                      border: "1px solid rgba(142, 196, 160, 0.35)",
                      background: "rgba(16, 37, 31, 0.55)",
                    }}
                  >
                    <span>{item}</span>
                    {editable && (
                      <button
                        type="button"
                        aria-label={isId ? `Hapus ${item}` : `Remove ${item}`}
                        onClick={() => setAccessoryItems((prev) => prev.filter((x) => x !== item))}
                        style={{ background: "none", border: 0, color: "inherit", cursor: "pointer", padding: 0 }}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}

            {editable && (
              <div style={{ display: "grid", gap: 8 }}>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    type="text"
                    value={accessoryDraft}
                    maxLength={120}
                    placeholder={isId ? "Tambah aksesoris (mis. Pedang Perak, Jimat Emas)..." : "Add accessory (e.g. Silver Sword, Gold Amulet)..."}
                    onChange={(e) => setAccessoryDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addAccessoryChip();
                      }
                    }}
                    style={{ flex: 1 }}
                  />
                  <button type="button" className={prodCss.btn} onClick={addAccessoryChip} disabled={!accessoryDraft.trim() || accessoryItems.length >= 12}>
                    <Icon name="plus" size={14} />
                  </button>
                </div>
                <select
                  aria-label={isId ? "Pilih gambar untuk Accessories Sheet" : "Pick image for Accessories Sheet"}
                  value={accessoriesEntry?.assetId ?? ""}
                  disabled={pickingSlot === "accessoriesSheet"}
                  onChange={(e) => void assignExistingAsset("accessoriesSheet", e.target.value || null)}
                >
                  <option value="">{isId ? "Pilih dari Media Library..." : "Select from Media Library..."}</option>
                  {images.map((img) => (
                    <option key={img.value} value={img.value}>{img.label}</option>
                  ))}
                </select>
                {aiAllowed && (
                  <button
                    type="button"
                    className={prodCss.btn}
                    disabled={Boolean(generatingSlots.accessoriesSheet)}
                    onClick={() => requestGeneration("accessoriesSheet")}
                  >
                    <Icon name="sparkles" size={14} />
                    {generatingSlots.accessoriesSheet
                      ? (isId ? "Generating..." : "Generating...")
                      : (isId ? "Generate 1 Foto Semua Aksesoris (~8 cr)" : "Generate 1 Photo for All Accessories (~8 cr)")}
                  </button>
                )}
              </div>
            )}
          </div>
        </article>
      </div>

      {!masterEntry?.assetId && legacyEntries.length > 0 && (
        <div
          role="note"
          style={{
            padding: "10px 12px",
            borderRadius: 10,
            border: "1px solid rgba(223, 190, 120, 0.3)",
            background: "rgba(22, 25, 28, 0.75)",
            display: "grid",
            gap: 8,
          }}
        >
          <small style={{ color: "#DFBE78" }}>
            {isId
              ? `${legacyEntries.length} sudut referensi lama tersimpan dan tetap kompatibel. Anda dapat membuat Master Sheet 1 gambar kapan saja untuk lebih hemat token.`
              : `${legacyEntries.length} legacy angle references are preserved and still compatible. Generate a 1-image Master Sheet anytime to save tokens.`}
          </small>
          <div style={{ display: "flex", gap: 8, overflowX: "auto" }}>
            {legacyEntries.map((item) => (
              <a
                key={item.slot}
                href={`/api/v1/assets/${item.assetId}/content`}
                target="_blank"
                rel="noopener noreferrer"
                style={{ width: 64, height: 64, flexShrink: 0, borderRadius: 6, overflow: "hidden", border: "1px solid rgba(241, 239, 231, 0.14)" }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/v1/assets/${item.assetId}/content`} alt={item.slot} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
              </a>
            ))}
          </div>
        </div>
      )}

      {candidates.length > 0 && (
        <section>
          <h3>{isId ? "Referensi menunggu persetujuan" : "References awaiting approval"}</h3>
          <div className={css.slotGrid}>
            {candidates.map((candidate) => (
              <article key={candidate.id} className={css.slotCard}>
                <div className={css.slotFrame}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/v1/assets/${candidate.assetId}/content`}
                    alt={candidate.targetSlot ?? (isId ? "Kandidat referensi" : "Reference candidate")}
                  />
                </div>
                <button type="button" className={prodCss.btn} onClick={() => void approveCandidate(candidate.assetId)}>
                  {isId ? "Setujui referensi" : "Approve reference"}
                </button>
              </article>
            ))}
          </div>
        </section>
      )}

      <CharacterDirectorTools
        universeId={universeId}
        universeRevision={universeRevision}
        creativeConfig={creativeConfig}
        characterId={characterId}
        characterName={characterName}
        versionId={versionId}
        masterAssetId={masterEntry?.assetId ?? null}
        videoIdAssetId={videoIdAssetId}
        editable={editable}
        aiAllowed={aiAllowed}
        provider={provider}
        onMutated={onMutated}
      />

      <CharacterCustomLooks
        universeId={universeId}
        versionId={versionId}
        editable={editable}
        aiAllowed={aiAllowed}
        provider={provider}
        customLookKinds={customLookKinds}
        looks={looks}
        images={images}
        onMutated={onMutated}
      />

      <WorkspaceDialog
        ref={confirmDialogRef}
        title={isId ? "Konfirmasi Generate Lembar Referensi" : "Confirm Reference Sheet Generation"}
        onClose={() => setPendingAction(null)}
      >
        <p style={{ margin: 0 }}>
          {pendingAction
            ? (isId
                ? `Akan membuat ${pendingAction.label} (1 gambar 16:9 2K) menggunakan kredit tersedia.`
                : `This will generate ${pendingAction.label} (1 image 16:9 2K) using available credits.`)
            : null}
        </p>
        {quoteLoading && (
          <p style={{ margin: "10px 0 0", opacity: 0.75 }}>{t("loading")}</p>
        )}
        {!quoteLoading && quotePreview && (
          <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px", margin: "12px 0 0", fontSize: "0.9rem" }}>
            <dt style={{ opacity: 0.75 }}>{isId ? "Model" : "Model"}</dt>
            <dd style={{ margin: 0 }}>{quotePreview.modelName}</dd>
            <dt style={{ opacity: 0.75 }}>{isId ? "Biaya kredit" : "Credit cost"}</dt>
            <dd style={{ margin: 0 }}>{`${quotePreview.totalCredits} ${isId ? "kredit" : "credits"}`}</dd>
            <dt style={{ opacity: 0.75 }}>{isId ? "Saldo tersedia" : "Available balance"}</dt>
            <dd style={{ margin: 0 }}>{`${quotePreview.availableCredits} ${isId ? "kredit" : "credits"}`}</dd>
            <dt style={{ opacity: 0.75 }}>{isId ? "Sisa setelah ini" : "Remaining after"}</dt>
            <dd style={{ margin: 0 }}>{`${quotePreview.remainingCredits} ${isId ? "kredit" : "credits"}`}</dd>
          </dl>
        )}
        {!quoteLoading && quotePreview?.insufficient && (
          <p role="alert" style={{ margin: "10px 0 0", color: "var(--studio-danger)" }}>
            {isId ? "Saldo kredit tidak mencukupi untuk aksi ini." : "Insufficient credits for this generation."}
          </p>
        )}
        {provider === "mock" && (
          <p role="note" style={{ margin: "10px 0 0", opacity: 0.85 }}>
            {isId ? "Mode mock aktif — hasil bersifat simulasi deterministik." : "Mock mode active — output is a deterministic simulation."}
          </p>
        )}
        {provider === "live" && (
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 12 }}>
            <input
              type="checkbox"
              checked={consentAccepted}
              onChange={(event) => setConsentAccepted(event.target.checked)}
            />
            <span>
              {isId
                ? "Saya menyetujui prompt dan gambar referensi diproses oleh penyedia AI eksternal (Vertex AI / Alibaba Model Studio)."
                : "I agree to send the prompt and reference images to the external AI provider (Vertex AI / Alibaba Model Studio) for processing."}
            </span>
          </label>
        )}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
          <button type="button" className={prodCss.btn} onClick={() => setPendingAction(null)}>
            {isId ? "Batal" : "Cancel"}
          </button>
          <button
            type="button"
            className={prodCss.primary}
            disabled={quoteLoading || Boolean(quotePreview?.insufficient) || (provider === "live" && !consentAccepted)}
            onClick={confirmPendingAction}
          >
            {isId ? "Lanjutkan Generate" : "Confirm & Generate"}
          </button>
        </div>
      </WorkspaceDialog>
    </div>
  );
}
