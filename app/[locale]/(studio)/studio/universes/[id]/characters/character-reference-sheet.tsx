"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { QuoteBreakdownSkeleton } from "@/app/studio-skeletons";
import { Tooltip } from "@/app/studio-tooltip";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { AiCapabilityFlags } from "@/modules/generation/provider-availability";
import type { CustomTaxonomyItem, NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { CharacterCustomLooks, type CustomLookItem } from "./character-custom-looks";
import { CharacterDirectorTools } from "./character-director-tools";
import { useCharacterQuotePreview } from "./use-character-quote-preview";
import prodCss from "../production.module.css";
import css from "./character-tabs.module.css";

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
  aiCapabilities,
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
  aiCapabilities?: AiCapabilityFlags;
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
  const imageAiAllowed = aiAllowed && (aiCapabilities?.image ?? true);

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
  const [pickingSlot, setPickingSlot] = useState<"" | "masterSheet" | "accessoriesSheet" | "faceOnly">("");
  const [zeroCreditBusy, setZeroCreditBusy] = useState<"" | "extractFace" | "sliceAcc">("");
  const [pendingAction, setPendingAction] = useState<
    { slot: "masterSheet" | "accessoriesSheet" | "faceOnly" | "referenceKit"; label: string; idempotencyKey: string } | null
  >(null);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const pollTimers = useRef<Map<string, number>>(new Map());
  const [candidates, setCandidates] = useState<Array<{ id: string; assetId: string; targetSlot: string | null }>>([]);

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
  const faceOnlyEntry = bySlot.get("faceOnly");
  const filledConsolidated =
    Number(Boolean(masterEntry?.assetId))
    + Number(Boolean(accessoriesEntry?.assetId))
    + Number(Boolean(faceOnlyEntry?.assetId));

  const { loading: quoteLoading, preview: quotePreview } = useCharacterQuotePreview(
    universeId,
    Boolean(pendingAction),
    pendingAction
      ? pendingAction.slot === "referenceKit"
        ? Math.max(1, 2 - filledConsolidated)
        : 1
      : 0,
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

  async function assignExistingAsset(slot: "masterSheet" | "accessoriesSheet" | "faceOnly", assetId: string | null) {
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

  async function runZeroCreditFaceOrSlice(action: "extract" | "slice_accessories") {
    if (!editable || zeroCreditBusy) return;
    setZeroCreditBusy(action === "extract" ? "extractFace" : "sliceAcc");
    try {
      const res = await fetch(`/api/v1/character-versions/${encodeURIComponent(versionId)}/face-only`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        notifyError(
          action === "extract"
            ? (isId ? "Butuh Master Sheet atau potret yang disetujui untuk ekstrak wajah." : "Approve a Master Sheet or portrait first to extract face-only crop.")
            : (isId ? "Butuh Accessories Sheet terlebih dahulu untuk slice item." : "Assign an Accessories Sheet first to slice individual items."),
        );
        return;
      }
      notifySuccess(
        action === "extract"
          ? (isId ? "Potret Face-Only (di atas leher) diekstrak — 0 kredit!" : "Above-neckline Face-Only portrait extracted — 0 credits!")
          : (isId ? "Grid Aksesoris di-slice menjadi aset per item — 0 kredit!" : "Accessories grid sliced into individual item refs — 0 credits!"),
      );
      onMutated?.();
      router.refresh();
    } finally {
      setZeroCreditBusy("");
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
    slot: "masterSheet" | "accessoriesSheet" | "faceOnly",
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
            : code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
              ? isId ? "Provider gambar AI sedang dinonaktifkan sementara." : "Image AI providers are temporarily unavailable."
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

  async function executeReferenceKit(label: string, idempotencyKey: string, accepted: boolean) {
    if (!editable || generatingSlots.masterSheet || generatingSlots.accessoriesSheet) return;
    if (provider === "live" && !accepted) return;
    const missingSlots: Array<"masterSheet" | "accessoriesSheet"> = [];
    if (!masterEntry?.assetId) missingSlots.push("masterSheet");
    if (!accessoriesEntry?.assetId) missingSlots.push("accessoriesSheet");
    if (!missingSlots.length) return;
    setGeneratingSlots((prev) => {
      const next = { ...prev };
      for (const s of missingSlots) next[s] = "starting";
      return next;
    });
    try {
      const res = await fetch(`/api/v1/character-versions/${encodeURIComponent(versionId)}/reference-kit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          slots: missingSlots,
          includeAccessories: missingSlots.includes("accessoriesSheet"),
          ...(accessoryItems.length > 0 ? { accessoryItems } : {}),
          ...(provider === "live" && accepted ? { providerProcessingAccepted: true as const } : {}),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = err?.error?.code;
        setGeneratingSlots((prev) => {
          const next = { ...prev };
          for (const s of missingSlots) delete next[s];
          return next;
        });
        notifyError(
          code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? (isId ? "Provider gambar AI sedang dinonaktifkan sementara." : "Image AI providers are temporarily unavailable.")
            : (isId ? `Gagal menjadwalkan ${label}.` : `Failed to queue ${label}.`),
        );
        return;
      }
      const json = (await res.json()) as {
        data: {
          queued: Array<{ slot: string; jobId: string; creditsReserved: number }>;
          failed: Array<{ slot: string; code: string }>;
          pendingSlots: string[];
        };
      };
      setGeneratingSlots((prev) => {
        const next = { ...prev };
        for (const s of missingSlots) delete next[s];
        for (const q of json.data.queued) next[q.slot] = q.jobId;
        return next;
      });
      for (const q of json.data.queued) {
        const slotLabel = q.slot === "masterSheet"
          ? (isId ? "Master Character Sheet" : "Master Character Sheet")
          : (isId ? "Accessories Sheet" : "Accessories Sheet");
        scheduleJobPoll(q.slot, q.jobId, slotLabel);
      }
      if (json.data.queued.length > 0) {
        notifySuccess(
          isId
            ? `${json.data.queued.length} lembar referensi masuk antrean.`
            : `${json.data.queued.length} reference sheet(s) queued.`,
        );
      } else if (json.data.failed.length > 0) {
        notifyError(isId ? `Gagal menjadwalkan ${label}.` : `Failed to queue ${label}.`);
      }
    } catch {
      setGeneratingSlots((prev) => {
        const next = { ...prev };
        for (const s of missingSlots) delete next[s];
        return next;
      });
      notifyError(isId ? `Gagal menjadwalkan ${label}.` : `Failed to queue ${label}.`);
    }
  }

  function requestGeneration(slot: "masterSheet" | "accessoriesSheet" | "faceOnly" | "referenceKit") {
    if (!editable) return;
    if (slot !== "referenceKit" && generatingSlots[slot]) return;
    if (slot === "referenceKit" && (generatingSlots.masterSheet || generatingSlots.accessoriesSheet)) return;
    const label =
      slot === "referenceKit"
        ? (isId ? "Reference Kit Lengkap (Master + Aksesoris)" : "Full Reference Kit (Master + Accessories)")
        : slot === "masterSheet"
          ? (isId ? "Master Character Sheet (1 Gambar)" : "Master Character Sheet (1 Image)")
          : slot === "faceOnly"
            ? (isId ? "Face-Only Portrait (Anti-Spoiler)" : "Face-Only Portrait (Spoiler-Free)")
            : (isId ? "Consolidated Accessories Sheet (1 Foto)" : "Consolidated Accessories Sheet (1 Photo)");
    setConsentAccepted(false);
    setPendingAction({ slot, label, idempotencyKey: crypto.randomUUID() });
  }

  function confirmPendingAction() {
    if (!pendingAction) return;
    if (provider === "live" && !consentAccepted) return;
    const action = pendingAction;
    setPendingAction(null);
    if (action.slot === "referenceKit") {
      void executeReferenceKit(action.label, action.idempotencyKey, consentAccepted);
      return;
    }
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
          {editable && imageAiAllowed && filledConsolidated < 2 && (
            <button
              type="button"
              className={prodCss.btn}
              disabled={Boolean(generatingSlots.masterSheet || generatingSlots.accessoriesSheet)}
              onClick={() => requestGeneration("referenceKit")}
            >
              <Icon name="sparkles" size={14} />
              {isId ? "Generate Reference Kit" : "Generate Reference Kit"}
            </button>
          )}
          <span className={css.countPill}>{`${filledConsolidated} / 3`}</span>
        </div>
      </div>

      <div className={css.sheetGrid}>
        {/* Card 1: Master Character Turnaround Sheet */}
        <article className={css.slotCard} data-filled={Boolean(masterEntry?.assetId) || undefined}>
          <div className={css.slotFrameWide}>
            {masterEntry?.assetId ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/v1/assets/${masterEntry.assetId}/content`}
                alt={isId ? "Master Character Sheet" : "Master Character Sheet"}
                className={css.sheetImg}
                data-inspect={inspectMode !== "color" ? inspectMode : undefined}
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
                <div className={css.sheetInspectBar}>
                  {(["color", "grayscale", "silhouette"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={`${prodCss.tab} ${css.sheetInspectBtn}`}
                      aria-pressed={inspectMode === mode}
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
              <div className={css.sheetControls}>
                <div className={css.sheetModeRow}>
                  <select
                    aria-label={isId ? "Mode Master Sheet" : "Master Sheet Mode"}
                    value={sheetMode}
                    onChange={(e) => setSheetMode(e.target.value as "headless_3panel" | "classic_turnaround")}
                    className={css.sheetModeSelect}
                  >
                    <option value="headless_3panel">
                      {isId ? "3-Panel Headless (Default Anti-Drift)" : "3-Panel Headless (Default Anti-Drift)"}
                    </option>
                    <option value="classic_turnaround">
                      {isId ? "Classic Full Turnaround" : "Classic Full Turnaround"}
                    </option>
                  </select>
                  <label className={css.sheetCheckbox}>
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
                {imageAiAllowed && (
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
          <div className={css.slotFrameWide}>
            {accessoriesEntry?.assetId ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/v1/assets/${accessoriesEntry.assetId}/content`}
                alt={isId ? "Accessories Sheet" : "Accessories Sheet"}
                className={css.sheetImg}
              />
            ) : (
              <div className={css.slotEmptyPlaceholder}>
                <Icon name="tag" size={24} className={css.slotEmptyIcon} />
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
              <div className={css.accessoryList}>
                {accessoryItems.map((item) => (
                  <span key={item} className={css.accessoryItem}>
                    <span>{item}</span>
                    {editable && (
                      <Tooltip content={isId ? `Hapus ${item}` : `Remove ${item}`} side="top">
                        <button
                          type="button"
                          aria-label={isId ? `Hapus ${item}` : `Remove ${item}`}
                          onClick={() => setAccessoryItems((prev) => prev.filter((x) => x !== item))}
                          className={css.accessoryRemoveBtn}
                        >
                          <Icon name="close" size={12} />
                        </button>
                      </Tooltip>
                    )}
                  </span>
                ))}
              </div>
            )}

            {editable && (
              <div className={css.sheetControls}>
                <div className={css.accessoryAddRow}>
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
                  />
                  <Tooltip content={isId ? "Tambah aksesoris" : "Add accessory"} side="top" wrapDisabled>
                    <button
                      type="button"
                      className={prodCss.btn}
                      aria-label={isId ? "Tambah aksesoris" : "Add accessory"}
                      onClick={addAccessoryChip}
                      disabled={!accessoryDraft.trim() || accessoryItems.length >= 12}
                    >
                      <Icon name="plus" size={14} />
                    </button>
                  </Tooltip>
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
                {imageAiAllowed && (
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
                {accessoriesEntry?.assetId && (
                  <button
                    type="button"
                    className={prodCss.tab}
                    disabled={Boolean(zeroCreditBusy)}
                    onClick={() => void runZeroCreditFaceOrSlice("slice_accessories")}
                  >
                    <Icon name="layers" size={13} />
                    {zeroCreditBusy === "sliceAcc"
                      ? (isId ? "Memotong Grid..." : "Slicing Grid...")
                      : (isId ? "Slice Aksesoris Per Item (0 cr · Anti-Spoiler)" : "Slice Accessories Per Item (0 cr · Anti-Spoiler)")}
                  </button>
                )}
              </div>
            )}
          </div>
        </article>

        {/* Card 3: Spoiler-Free Face-Only Reference Slot */}
        <article className={css.slotCard} data-filled={Boolean(faceOnlyEntry?.assetId) || undefined}>
          <div className={css.slotFrameWide}>
            {faceOnlyEntry?.assetId ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/v1/assets/${faceOnlyEntry.assetId}/content`}
                alt={isId ? "Face-Only Portrait" : "Face-Only Portrait"}
                className={css.sheetImg}
              />
            ) : (
              <div className={css.slotEmptyPlaceholder}>
                <Icon name="user" size={24} className={css.slotEmptyIcon} />
                <span>{isId ? "Potret Wajah Saja (Di Atas Leher · Anti-Spoiler)" : "Face-Only Portrait (Above Neckline · Anti-Spoiler)"}</span>
              </div>
            )}
            {generatingSlots.faceOnly && (
              <div className={css.slotGeneratingOverlay} role="status">
                <span className={css.slotSpinner} aria-hidden="true" />
                <span>{isId ? "Membuat Face-Only Portrait..." : "Generating Face-Only Portrait..."}</span>
              </div>
            )}
          </div>
          <div className={css.slotBody}>
            <div className={css.slotHead}>
              <strong className={css.slotTitle}>
                {isId ? "3. Wajah Saja / Face-Only (Anti-Spoiler)" : "3. Face-Only Identity Lock (Spoiler-Free)"}
              </strong>
              <small className={css.slotHint}>
                {isId
                  ? "Terpotong bersih di atas kerah/leher agar artefak/kalung masa depan tidak bocor ke adegan awal, sekaligus dipakai oleh Face-Detailer Patch."
                  : "Cropped cleanly above the collar/neckline so future chest props/artifacts never leak into early scenes, and powers Zero-Drift Face-Detailer Patch."}
              </small>
            </div>
            {editable && (
              <div className={css.sheetControls}>
                <button
                  type="button"
                  className={prodCss.primary}
                  disabled={Boolean(zeroCreditBusy)}
                  onClick={() => void runZeroCreditFaceOrSlice("extract")}
                >
                  <Icon name="user" size={14} />
                  {zeroCreditBusy === "extractFace"
                    ? (isId ? "Mengekstrak Wajah..." : "Extracting Face...")
                    : (isId ? "Ekstrak Wajah Di Atas Leher (0 cr)" : "Extract Above-Neckline Face (0 cr)")}
                </button>
                <select
                  aria-label={isId ? "Pilih gambar untuk Face-Only" : "Pick image for Face-Only"}
                  value={faceOnlyEntry?.assetId ?? ""}
                  disabled={pickingSlot === "faceOnly"}
                  onChange={(e) => void assignExistingAsset("faceOnly", e.target.value || null)}
                >
                  <option value="">{isId ? "Pilih dari Media Library..." : "Select from Media Library..."}</option>
                  {images.map((img) => (
                    <option key={img.value} value={img.value}>{img.label}</option>
                  ))}
                </select>
                {imageAiAllowed && (
                  <button
                    type="button"
                    className={prodCss.btn}
                    disabled={Boolean(generatingSlots.faceOnly)}
                    onClick={() => requestGeneration("faceOnly")}
                  >
                    <Icon name="sparkles" size={14} />
                    {isId ? "Generate Face-Only AI (~8 cr)" : "Generate AI Face-Only (~8 cr)"}
                  </button>
                )}
              </div>
            )}
          </div>
        </article>
      </div>

      {candidates.length > 0 && (
        <section>
          <h3>{isId ? "Referensi menunggu persetujuan" : "References awaiting approval"}</h3>
          <div className={css.slotGrid}>
            {candidates.map((candidate) => (
              <article key={candidate.id} className={css.slotCard}>
                <div className={css.slotFrame}>
                  {candidate.targetSlot === "characterVideoId" ? (
                    <video
                      controls
                      playsInline
                      preload="metadata"
                      src={`/api/v1/assets/${candidate.assetId}/content`}
                      style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    />
                  ) : (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={`/api/v1/assets/${candidate.assetId}/content`}
                      alt={candidate.targetSlot ?? (isId ? "Kandidat referensi" : "Reference candidate")}
                    />
                  )}
                </div>
                <button type="button" className={prodCss.btn} onClick={() => void approveCandidate(candidate.assetId)}>
                  {candidate.targetSlot === "characterVideoId"
                    ? (isId ? "Setujui & Pasang Video ID" : "Approve & Bind Video ID")
                    : (isId ? "Setujui referensi" : "Approve reference")}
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
        aiCapabilities={aiCapabilities}
        provider={provider}
        onMutated={onMutated}
      />

      <CharacterCustomLooks
        universeId={universeId}
        versionId={versionId}
        editable={editable}
        aiAllowed={imageAiAllowed}
        provider={provider}
        customLookKinds={customLookKinds}
        looks={looks}
        images={images}
        onMutated={onMutated}
      />

      <StudioActionDialog
        open={Boolean(pendingAction)}
        title={isId ? "Konfirmasi Generate Lembar Referensi" : "Confirm Reference Sheet Generation"}
        onClose={() => setPendingAction(null)}
      >
        <p className={css.quoteIntro}>
          {pendingAction
            ? (isId
                ? `Akan membuat ${pendingAction.label} (1 gambar 16:9 2K) menggunakan kredit tersedia.`
                : `This will generate ${pendingAction.label} (1 image 16:9 2K) using available credits.`)
            : null}
        </p>
        {quoteLoading && (
          <div className={css.quoteSkeletonWrap}>
            <QuoteBreakdownSkeleton label={t("loading")} />
          </div>
        )}
        {!quoteLoading && quotePreview && (
          <dl className={css.quoteBreakdown}>
            <dt>{isId ? "Model" : "Model"}</dt>
            <dd>{quotePreview.modelName}</dd>
            <dt>{isId ? "Biaya kredit" : "Credit cost"}</dt>
            <dd>{`${quotePreview.totalCredits} ${isId ? "kredit" : "credits"}`}</dd>
            <dt>{isId ? "Saldo tersedia" : "Available balance"}</dt>
            <dd>{`${quotePreview.availableCredits} ${isId ? "kredit" : "credits"}`}</dd>
            <dt>{isId ? "Sisa setelah ini" : "Remaining after"}</dt>
            <dd>{`${quotePreview.remainingCredits} ${isId ? "kredit" : "credits"}`}</dd>
          </dl>
        )}
        {!quoteLoading && quotePreview?.insufficient && (
          <p role="alert" className={css.quoteError}>
            {isId ? "Saldo kredit tidak mencukupi untuk aksi ini." : "Insufficient credits for this generation."}
          </p>
        )}
        {provider === "mock" && (
          <p role="note" className={css.quoteNote}>
            {isId ? "Mode mock aktif — hasil bersifat simulasi deterministik." : "Mock mode active — output is a deterministic simulation."}
          </p>
        )}
        {provider === "live" && (
          <label className={css.quoteConsent}>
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
        <div className={css.dialogFooter}>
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
      </StudioActionDialog>
    </div>
  );
}
