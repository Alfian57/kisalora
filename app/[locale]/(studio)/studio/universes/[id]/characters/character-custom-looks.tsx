"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { CustomTaxonomyItem } from "@/modules/universe/creative-config";
import { CardField, StudioEmptyState } from "../studio-cards";
import { ReferenceGalleryPicker } from "../ai/reference-gallery-picker";
import { useCharacterQuotePreview } from "./use-character-quote-preview";
import prodCss from "../production.module.css";
import cardCss from "../studio-cards.module.css";
import css from "./character-tabs.module.css";

export type CustomLookItem = {
  kind: string;
  name: string;
  imageId?: string | null;
  referenceImageIds?: string[];
  notes?: string;
};

const builtinLookKinds = ["wardrobe", "expression", "pose"] as const;
const builtinLookSet = new Set<string>(builtinLookKinds);
const terminalJobStatuses = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

export function CharacterCustomLooks({
  universeId,
  versionId,
  editable,
  aiAllowed = false,
  provider,
  customLookKinds = [],
  looks,
  images,
  onMutated,
}: {
  universeId: string;
  versionId: string;
  editable: boolean;
  aiAllowed?: boolean;
  provider: "mock" | "elevenlabs";
  customLookKinds?: CustomTaxonomyItem[];
  looks: CustomLookItem[];
  images: Array<{ value: string; label: string }>;
  onMutated?: () => void;
}) {
  const locale = useLocale();
  const isId = locale === "id";
  const t = useTranslations("production");
  const c = useTranslations("creative");
  const pt = useTranslations("persona");
  const router = useRouter();

  const [items, setItems] = useState<CustomLookItem[]>(looks);
  const [busy, setBusy] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [deleteIndex, setDeleteIndex] = useState<number | null>(null);
  const [generatingMap, setGeneratingMap] = useState<Record<number, string>>({});
  const [sheetBusy, setSheetBusy] = useState(false);
  const [pendingLook, setPendingLook] = useState<
    | { kind: "single"; index: number; name: string; idempotencyKey: string }
    | { kind: "sheet"; indices: number[]; idempotencyKey: string }
    | null
  >(null);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const { loading: quoteLoading, preview: quotePreview } = useCharacterQuotePreview(
    universeId,
    Boolean(pendingLook),
    1,
    images.length > 0,
  );

  // Create dialog state
  const [createOpen, setCreateOpen] = useState(false);
  const createDialogRef = useRef<HTMLDialogElement>(null);
  const [newKind, setNewKind] = useState<CustomLookItem["kind"]>("wardrobe");
  const [newName, setNewName] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [newReferenceIds, setNewReferenceIds] = useState<string[]>([]);

  // Inline edit state
  const [editKind, setEditKind] = useState<CustomLookItem["kind"]>("wardrobe");
  const [editName, setEditName] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editReferenceIds, setEditReferenceIds] = useState<string[]>([]);

  const galleryOptions = images.map((img) => ({ id: img.value, title: img.label }));

  const pollTimers = useRef<Map<number, number>>(new Map());

  const [prevLooks, setPrevLooks] = useState(looks);
  if (looks !== prevLooks) {
    setPrevLooks(looks);
    setItems(looks);
  }

  useEffect(() => {
    const el = createDialogRef.current;
    if (!el) return;
    if (createOpen) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [createOpen]);

  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (!dialog) return;
    if (pendingLook) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [pendingLook]);

  useEffect(() => {
    const timers = pollTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  async function persistLooks(nextLooks: CustomLookItem[], successMessage: string) {
    if (!editable || busy) return false;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/character-versions/${encodeURIComponent(versionId)}/looks`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          looks: nextLooks.map((item) => ({
            kind: item.kind,
            name: item.name.trim(),
            imageId: item.imageId || null,
            ...(item.referenceImageIds && item.referenceImageIds.length > 0
              ? { referenceImageIds: item.referenceImageIds }
              : {}),
            notes: (item.notes ?? "").trim(),
          })),
        }),
      });
      if (!res.ok) {
        notifyError(t("customLooksSaveFailed"));
        return false;
      }
      const json = (await res.json()) as { data?: { looks?: CustomLookItem[] } };
      setItems(json.data?.looks ?? nextLooks);
      notifySuccess(successMessage);
      onMutated?.();
      router.refresh();
      return true;
    } catch {
      notifyError(t("customLooksSaveFailed"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName || items.length >= 48) return;
    const next: CustomLookItem[] = [
      ...items,
      {
        kind: newKind,
        name: cleanName,
        imageId: newReferenceIds[0] ?? null,
        referenceImageIds: newReferenceIds,
        notes: newNotes.trim(),
      },
    ];
    const ok = await persistLooks(next, t("customLooksAdded"));
    if (ok) {
      setCreateOpen(false);
      setNewKind("wardrobe");
      setNewName("");
      setNewNotes("");
      setNewReferenceIds([]);
    }
  }

  function startEdit(index: number) {
    const item = items[index];
    if (!item) return;
    setEditingIndex(index);
    setEditKind(item.kind);
    setEditName(item.name);
    setEditNotes(item.notes ?? "");
    const refs = item.referenceImageIds && item.referenceImageIds.length > 0
      ? item.referenceImageIds
      : item.imageId
        ? [item.imageId]
        : [];
    setEditReferenceIds(refs);
  }

  async function handleEditSubmit(event: FormEvent<HTMLFormElement>, index: number) {
    event.preventDefault();
    const cleanName = editName.trim();
    if (!cleanName) return;
    const next = items.map((item, idx) =>
      idx === index
        ? {
            kind: editKind,
            name: cleanName,
            imageId: editReferenceIds[0] ?? null,
            referenceImageIds: editReferenceIds,
            notes: editNotes.trim(),
          }
        : item,
    );
    const ok = await persistLooks(next, t("customLooksUpdated"));
    if (ok) setEditingIndex(null);
  }

  async function handleConfirmDelete() {
    if (deleteIndex === null) return;
    const next = items.filter((_, idx) => idx !== deleteIndex);
    const ok = await persistLooks(next, t("customLooksDeleted"));
    if (ok) {
      if (editingIndex === deleteIndex) setEditingIndex(null);
      setDeleteIndex(null);
    }
  }

  function scheduleJobPoll(lookIndex: number, jobId: string, label: string, attempt = 0) {
    const existing = pollTimers.current.get(lookIndex);
    if (existing) window.clearTimeout(existing);

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/v1/generation/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" });
        if (!res.ok) throw new Error("poll failed");
        const json = (await res.json()) as { data?: { status?: string } };
        const status = json.data?.status ?? "";

        if (status === "COMPLETED") {
          pollTimers.current.delete(lookIndex);
          setGeneratingMap((prev) => {
            const next = { ...prev };
            delete next[lookIndex];
            return next;
          });
          notifySuccess(isId ? `${label} berhasil digenerate dan disimpan.` : `${label} generated and saved.`);
          onMutated?.();
          router.refresh();
          return;
        }
        if (terminalJobStatuses.has(status)) {
          pollTimers.current.delete(lookIndex);
          setGeneratingMap((prev) => {
            const next = { ...prev };
            delete next[lookIndex];
            return next;
          });
          notifyError(isId ? `Gagal generate ${label}.` : `Failed to generate ${label}.`);
          return;
        }
        if (attempt < 90) scheduleJobPoll(lookIndex, jobId, label, attempt + 1);
      } catch {
        if (attempt < 6) scheduleJobPoll(lookIndex, jobId, label, attempt + 1);
      }
    }, 2000);

    pollTimers.current.set(lookIndex, timer);
  }

  async function executeLookGeneration(index: number, idempotencyKey: string, accepted: boolean) {
    const item = items[index];
    if (!editable || !item || generatingMap[index]) return;
    if (provider === "elevenlabs" && !accepted) return;
    setGeneratingMap((prev) => ({ ...prev, [index]: "starting" }));
    try {
      const res = await fetch(`/api/v1/character-versions/${encodeURIComponent(versionId)}/looks/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          lookIndex: index,
          ...(provider === "elevenlabs" && accepted ? { providerProcessingAccepted: true as const } : {}),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = err?.error?.code;
        setGeneratingMap((prev) => {
          const next = { ...prev };
          delete next[index];
          return next;
        });
        notifyError(
          code === "INSUFFICIENT_CREDITS"
            ? isId ? "Kredit tidak mencukupi untuk generate gambar ini." : "Not enough credits to generate this image."
            : code === "JOB_LIMIT_REACHED"
              ? isId ? "Batas antrean aktif tercapai. Tunggu proses lain selesai." : "Active job limit reached."
              : isId ? `Gagal menjadwalkan generate ${item.name}.` : `Failed to start generation for ${item.name}.`,
        );
        return;
      }
      const json = (await res.json()) as { data: { jobId: string; creditsReserved: number } };
      setGeneratingMap((prev) => ({ ...prev, [index]: json.data.jobId }));
      notifySuccess(
        isId
          ? `Membuat ${item.name} (${json.data.creditsReserved} kredit)...`
          : `Generating ${item.name} (${json.data.creditsReserved} credits)...`,
      );
      scheduleJobPoll(index, json.data.jobId, item.name);
    } catch {
      setGeneratingMap((prev) => {
        const next = { ...prev };
        delete next[index];
        return next;
      });
      notifyError(isId ? `Gagal menjadwalkan generate ${item.name}.` : `Failed to start generation for ${item.name}.`);
    }
  }

  function generateLook(index: number) {
    const item = items[index];
    if (!editable || !item || generatingMap[index]) return;
    setConsentAccepted(false);
    setPendingLook({ kind: "single", index, name: item.name, idempotencyKey: crypto.randomUUID() });
  }

  const missingLookIndices = items
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => !item.imageId)
    .map(({ idx }) => idx)
    .slice(0, 4);

  function requestLookbookSheet() {
    if (!editable || sheetBusy || missingLookIndices.length < 2) return;
    setConsentAccepted(false);
    setPendingLook({ kind: "sheet", indices: missingLookIndices, idempotencyKey: crypto.randomUUID() });
  }

  async function executeLookbookSheet(indices: number[], idempotencyKey: string, accepted: boolean) {
    if (!editable || sheetBusy) return;
    if (provider === "elevenlabs" && !accepted) return;
    setSheetBusy(true);
    try {
      const res = await fetch(`/api/v1/character-versions/${encodeURIComponent(versionId)}/looks/sheet`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          lookIndices: indices,
          ...(provider === "elevenlabs" && accepted ? { providerProcessingAccepted: true as const } : {}),
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menjadwalkan Lookbook Sheet." : "Failed to queue Lookbook Sheet.");
        return;
      }
      const json = (await res.json()) as { data: { jobId: string; creditsReserved: number } };
      notifySuccess(
        isId
          ? `Lookbook Sheet 1 gambar (${indices.length} look · ${json.data.creditsReserved} kredit) masuk antrean!`
          : `1-image Lookbook Sheet (${indices.length} looks · ${json.data.creditsReserved} credits) queued!`,
      );
      onMutated?.();
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal menjadwalkan Lookbook Sheet." : "Failed to queue Lookbook Sheet.");
    } finally {
      setSheetBusy(false);
    }
  }

  function confirmLookGeneration() {
    if (!pendingLook) return;
    if (provider === "elevenlabs" && !consentAccepted) return;
    const action = pendingLook;
    setPendingLook(null);
    if (action.kind === "sheet") {
      void executeLookbookSheet(action.indices, action.idempotencyKey, consentAccepted);
    } else {
      void executeLookGeneration(action.index, action.idempotencyKey, consentAccepted);
    }
  }

  const kindOptions = [
    ...builtinLookKinds.map((value) => ({ value, label: t(value) })),
    ...customLookKinds
      .filter((item) => !builtinLookSet.has(item.slug))
      .map((item) => ({ value: item.slug, label: item.label })),
  ];
  const resolveKindLabel = (kind: string) => {
    if (builtinLookSet.has(kind)) return t(kind as (typeof builtinLookKinds)[number]);
    const custom = customLookKinds.find((item) => item.slug === kind);
    return custom?.label ?? kind;
  };

  return (
    <div className={css.panelStack}>
      <div className={css.sectionHeader}>
        <div className={css.sectionHeaderMeta}>
          <div className={css.sectionHeaderTitle}>
            <h3>{t("customLooksTitle")}</h3>
          </div>
          <small>{t("customLooksSubtitle")}</small>
        </div>
        <div className={css.sectionHeaderRight}>
          <span className={css.countPill}>{items.length} / 48</span>
          {editable && aiAllowed && missingLookIndices.length >= 2 && (
            <button
              type="button"
              className={prodCss.btn}
              disabled={sheetBusy || busy}
              onClick={requestLookbookSheet}
            >
              <Icon name="sparkles" size={14} />
              {sheetBusy
                ? (isId ? "Mengantrekan..." : "Queueing...")
                : (isId
                    ? `Generate 1 Foto Semua Look (${missingLookIndices.length})`
                    : `1-Photo Lookbook Sheet (${missingLookIndices.length})`)}
            </button>
          )}
          {editable && items.length < 48 && (
            <button type="button" className={prodCss.primary} onClick={() => setCreateOpen(true)}>
              <Icon name="plus" size={14} />
              {t("addLook")}
            </button>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <StudioEmptyState
          icon="layers"
          title={t("customLooksEmptyTitle")}
          body={t("customLooksEmptyBody")}
          actions={editable ? (
            <button type="button" className={prodCss.primary} onClick={() => setCreateOpen(true)}>
              <Icon name="plus" size={14} />
              {t("addLook")}
            </button>
          ) : undefined}
        />
      ) : (
        <div className={css.slotGrid}>
          {items.map((look, index) => {
            const isEditing = editingIndex === index;
            const isGenerating = Boolean(generatingMap[index]);
            const noteText = look.notes?.trim() || "";

            return (
              <article
                key={`${look.kind}-${look.name}-${index}`}
                className={css.slotCard}
                data-filled={Boolean(look.imageId) || undefined}
              >
                <div className={css.slotFrame}>
                  {look.imageId ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/v1/assets/${look.imageId}/content`} alt={look.name} />
                  ) : (
                    <div className={css.slotEmptyPlaceholder}>
                      <span className={css.slotEmptyIcon}>
                        <Icon name="image" size={18} />
                      </span>
                      <span>{t("galleryEmptySlot")}</span>
                    </div>
                  )}
                  <span className={css.lookKindPill}>{resolveKindLabel(look.kind)}</span>
                  {editable && (
                    <div className={css.lookOverlayActions}>
                      <Tooltip content={isEditing ? t("close") : t("edit")} wrapDisabled>
                        <button
                          type="button"
                          className={css.lookIconBtn}
                          disabled={busy || isGenerating}
                          aria-label={isEditing ? t("close") : t("edit")}
                          onClick={() => (isEditing ? setEditingIndex(null) : startEdit(index))}
                        >
                          <Icon name={isEditing ? "close" : "edit"} size={13} />
                        </button>
                      </Tooltip>
                      <Tooltip content={t("customLooksDelete")} wrapDisabled>
                        <button
                          type="button"
                          className={css.lookIconBtn}
                          data-danger="true"
                          disabled={busy || isGenerating}
                          aria-label={t("customLooksDelete")}
                          onClick={() => setDeleteIndex(index)}
                        >
                          <Icon name="trash" size={13} />
                        </button>
                      </Tooltip>
                    </div>
                  )}
                  {isGenerating && (
                    <div className={css.slotGeneratingOverlay} role="status">
                      <span className={css.slotSpinner} aria-hidden="true" />
                      <span>{isId ? "Membuat gambar..." : "Generating..."}</span>
                    </div>
                  )}
                </div>

                <div className={css.slotBody}>
                  {isEditing ? (
                    <form className={css.lookInlineForm} onSubmit={(e) => void handleEditSubmit(e, index)}>
                      <CardField
                        title={t("kind")}
                        value={editKind}
                        controlled
                        onChange={(val) => setEditKind(val || "wardrobe")}
                        options={kindOptions}
                        required
                        disabled={busy}
                      />
                      <CardField
                        title={c("name")}
                        value={editName}
                        controlled
                        onChange={setEditName}
                        max={120}
                        required
                        disabled={busy}
                      />
                      <ReferenceGalleryPicker
                        label={c("image")}
                        images={galleryOptions}
                        selectedIds={editReferenceIds}
                        max={6}
                        compact
                        disabled={busy}
                        onChange={setEditReferenceIds}
                      />
                      <CardField
                        title={t("notes")}
                        value={editNotes}
                        controlled
                        onChange={setEditNotes}
                        multiline
                        rows={2}
                        max={400}
                        disabled={busy}
                      />
                      <div className={cardCss.footerActions}>
                        <button type="button" className={prodCss.btn} onClick={() => setEditingIndex(null)} disabled={busy}>
                          {pt("cancel")}
                        </button>
                        <button type="submit" className={prodCss.primary} disabled={busy || !editName.trim()}>
                          <Icon name="save" size={13} />
                          {t("save")}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className={css.slotHead}>
                        <Tooltip content={look.name}>
                          <strong className={css.slotTitle}>{look.name}</strong>
                        </Tooltip>
                        <small className={css.slotHint}>{resolveKindLabel(look.kind)}</small>
                      </div>

                      {noteText && (
                        <Tooltip content={noteText}>
                          <div className={css.slotNotesWrap} tabIndex={0}>
                            <div className={css.slotNotes}>
                              <span className={css.slotNotesText}>{noteText}</span>
                            </div>
                          </div>
                        </Tooltip>
                      )}

                      {editable && aiAllowed && (
                        <div className={css.slotActions}>
                          <button
                            type="button"
                            className={`${prodCss.btn} ${css.slotActionBtn}`}
                            disabled={isGenerating || busy}
                            onClick={() => void generateLook(index)}
                          >
                            <Icon name="sparkles" size={13} />
                            {isGenerating
                              ? isId ? "Generating..." : "Generating..."
                              : isId ? "Generate Tampilan" : "Generate Look"}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <WorkspaceDialog
        ref={createDialogRef}
        wide
        busy={busy}
        title={t("addLook")}
        description={t("customLooksDialogHint")}
        onClose={() => setCreateOpen(false)}
      >
        <form className={cardCss.panelStack} onSubmit={(e) => void handleCreateSubmit(e)} style={{ marginTop: 10 }}>
          <div className={dialogStyles.cols2}>
            <CardField
              title={t("kind")}
              value={newKind}
              controlled
              onChange={(val) => setNewKind(val || "wardrobe")}
              options={kindOptions}
              required
              disabled={busy}
            />
            <CardField
              title={c("name")}
              value={newName}
              controlled
              onChange={setNewName}
              max={120}
              required
              disabled={busy}
              placeholder={t("customLookNamePlaceholder")}
            />
          </div>
          <div className={dialogStyles.cols2}>
            <CardField
              title={t("notes")}
              value={newNotes}
              controlled
              onChange={setNewNotes}
              multiline
              rows={4}
              max={400}
              disabled={busy}
              placeholder={t("customLookNotesPlaceholder")}
            />
            <ReferenceGalleryPicker
              label={c("image")}
              images={galleryOptions}
              selectedIds={newReferenceIds}
              max={6}
              disabled={busy}
              hint={isId
                ? "Pilih 1 atau lebih gambar referensi (maks 6). Gambar pertama tampil sebagai pratinjau dan seluruh pilihan dipakai untuk Generate AI."
                : "Pick 1 or more reference images (up to 6). The first image is used as preview and all selections guide AI generation."}
              onChange={setNewReferenceIds}
            />
          </div>
          <div className={cardCss.footerActions}>
            <button type="button" className={prodCss.btn} onClick={() => setCreateOpen(false)} disabled={busy}>
              {pt("cancel")}
            </button>
            <button type="submit" className={prodCss.primary} disabled={busy || !newName.trim()}>
              <Icon name="plus" size={14} />
              {t("addLook")}
            </button>
          </div>
        </form>
      </WorkspaceDialog>

      {deleteIndex !== null && items[deleteIndex] && (
        <ConfirmationDialog
          title={t("customLooksDeleteTitle")}
          message={t("customLooksDeleteBody", { name: items[deleteIndex].name })}
          label={t("customLooksDelete")}
          cancelLabel={pt("cancel")}
          destructive
          onClose={() => setDeleteIndex(null)}
          onConfirm={handleConfirmDelete}
        />
      )}

      <WorkspaceDialog
        ref={confirmDialogRef}
        title={isId ? "Konfirmasi Generate Tampilan" : "Confirm Look Generation"}
        onClose={() => setPendingLook(null)}
      >
        <p style={{ margin: 0 }}>
          {pendingLook?.kind === "sheet"
            ? (isId
                ? `Akan menggabungkan ${pendingLook.indices.length} tampilan ke dalam 1 gambar Lookbook Sheet 2K lalu memotong otomatis (0 kredit).`
                : `This will combine ${pendingLook.indices.length} looks into ONE 2K Lookbook Sheet image and auto-slice each panel at 0 credits.`)
            : pendingLook?.kind === "single"
              ? (isId
                  ? `Akan membuat gambar tampilan "${pendingLook.name}" menggunakan kredit yang tersedia.`
                  : `This will generate the "${pendingLook.name}" look using available credits.`)
              : null}
        </p>
        {quoteLoading && (
          <p style={{ margin: "10px 0 0", opacity: 0.75 }}>
            {isId ? "Menghitung estimasi kredit…" : "Calculating credit estimate…"}
          </p>
        )}
        {!quoteLoading && quotePreview && (
          <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px", margin: "12px 0 0", fontSize: "0.9rem" }}>
            <dt style={{ opacity: 0.75 }}>{isId ? "Model" : "Model"}</dt>
            <dd style={{ margin: 0 }}>{quotePreview.modelName}</dd>
            <dt style={{ opacity: 0.75 }}>{isId ? "Biaya kredit" : "Credit cost"}</dt>
            <dd style={{ margin: 0 }}>{quotePreview.totalCredits} {isId ? "kredit" : "credits"}</dd>
            <dt style={{ opacity: 0.75 }}>{isId ? "Saldo tersedia" : "Available balance"}</dt>
            <dd style={{ margin: 0 }}>{quotePreview.availableCredits} {isId ? "kredit" : "credits"}</dd>
            <dt style={{ opacity: 0.75 }}>{isId ? "Sisa setelah ini" : "Remaining after"}</dt>
            <dd style={{ margin: 0 }}>{quotePreview.remainingCredits} {isId ? "kredit" : "credits"}</dd>
          </dl>
        )}
        {!quoteLoading && quotePreview?.insufficient && (
          <p role="alert" style={{ margin: "10px 0 0", color: "var(--danger, #c62828)" }}>
            {isId ? "Saldo kredit tidak mencukupi untuk aksi ini." : "Insufficient credits for this generation."}
          </p>
        )}
        {provider === "mock" && (
          <p role="note" style={{ margin: "10px 0 0", opacity: 0.85 }}>
            {isId ? "Mode mock aktif — hasil bersifat simulasi deterministik." : "Mock mode active — output is a deterministic simulation."}
          </p>
        )}
        {provider === "elevenlabs" && (
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 12 }}>
            <input
              type="checkbox"
              checked={consentAccepted}
              onChange={(event) => setConsentAccepted(event.target.checked)}
            />
            <span>
              {isId
                ? "Saya menyetujui prompt dan gambar referensi diproses oleh penyedia AI eksternal (ElevenLabs)."
                : "I agree to send the prompt and reference images to the external AI provider (ElevenLabs) for processing."}
            </span>
          </label>
        )}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
          <button type="button" className={prodCss.btn} onClick={() => setPendingLook(null)}>
            {isId ? "Batal" : "Cancel"}
          </button>
          <button
            type="button"
            className={prodCss.primary}
            disabled={quoteLoading || Boolean(quotePreview?.insufficient) || (provider === "elevenlabs" && !consentAccepted)}
            onClick={confirmLookGeneration}
          >
            {isId ? "Lanjutkan Generate" : "Confirm & Generate"}
          </button>
        </div>
      </WorkspaceDialog>
    </div>
  );
}
