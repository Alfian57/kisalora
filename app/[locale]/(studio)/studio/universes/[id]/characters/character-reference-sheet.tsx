"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { CustomTaxonomyItem } from "@/modules/universe/creative-config";
import { CharacterCustomLooks, type CustomLookItem } from "./character-custom-looks";
import { useCharacterQuotePreview } from "./use-character-quote-preview";
import prodCss from "../production.module.css";
import css from "./character-tabs.module.css";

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

const coreKitSlots = ["front", "back", "sideLeft", "sideRight", "faceDetail", "bodyDetail"] as const;

type SlotItem = {
  slot: string;
  assetId: string;
  notes?: string;
};

const slotLabels: Record<string, { en: string; id: string; hintEn: string; hintId: string }> = {
  front: { en: "Front View", id: "Tampak Depan", hintEn: "Full body facing forward", hintId: "Badan penuh menghadap depan" },
  back: { en: "Back View", id: "Tampak Belakang", hintEn: "Rear silhouette, hair & outfit back", hintId: "Siluet belakang, rambut & bagian belakang kostum" },
  sideLeft: { en: "Left Side", id: "Samping Kiri", hintEn: "Full left profile", hintId: "Profil samping kiri penuh" },
  sideRight: { en: "Right Side", id: "Samping Kanan", hintEn: "Full right profile", hintId: "Profil samping kanan penuh" },
  threeQuarter: { en: "3/4 Angle", id: "Sudut 3/4", hintEn: "45° turnaround angle", hintId: "Sudut putar 45 derajat" },
  faceDetail: { en: "Face Details", id: "Detail Wajah", hintEn: "Eyes, features & hair close-up", hintId: "Close-up mata, rambut & ciri wajah" },
  bodyDetail: { en: "Body Details", id: "Detail Tubuh", hintEn: "Proportions, hands, posture, marks", hintId: "Proporsi, tangan, postur & tanda tubuh" },
  outfitDetail: { en: "Outfit & Props", id: "Detail Kostum", hintEn: "Fabric, attire & key accessories", hintId: "Tekstur kain, busana & aksesori utama" },
  expression: { en: "Expressions", id: "Ekspresi", hintEn: "Mood & facial range", hintId: "Variasi ekspresi emosi" },
  pose: { en: "Action Pose", id: "Pose Aksi", hintEn: "Signature dynamic stance", hintId: "Pose gerakan khas karakter" },
};

const terminalJobStatuses = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

export function CharacterReferenceSheet({
  universeId,
  versionId,
  editable,
  aiAllowed = false,
  fullReferenceKit,
  provider,
  customLookKinds = [],
  slots,
  looks = [],
  images,
  onMutated,
}: {
  universeId: string;
  versionId: string;
  editable: boolean;
  aiAllowed?: boolean;
  fullReferenceKit: boolean;
  provider: "mock" | "fal";
  customLookKinds?: CustomTaxonomyItem[];
  slots: SlotItem[];
  looks?: CustomLookItem[];
  images: Array<{ value: string; label: string }>;
  onMutated?: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations("production");
  const router = useRouter();
  const isId = locale === "id";
  const [generatingSlots, setGeneratingSlots] = useState<Record<string, string>>({});
  const [kitBusy, setKitBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<
    | { kind: "slot"; slot: string; label: string; idempotencyKey: string }
    | { kind: "kit"; idempotencyKey: string }
    | null
  >(null);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const pollTimers = useRef<Map<string, number>>(new Map());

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
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const [candidates, setCandidates] = useState<Array<{ id: string; assetId: string; targetSlot: string | null }>>([]);
  useEffect(() => {
    if (!editable) return;
    let active = true;
    async function refresh() {
      const response = await fetch(`/api/v1/generation/jobs?characterVersionId=${versionId}`);
      if (!response.ok || !active) return;
      const { data } = await response.json() as { data: Array<{ id: string; assetId: string | null; targetSlot: string | null; status: string; approvedAt: string | null }> };
      if (active) setCandidates(data.filter((item) => item.status === "COMPLETED" && item.assetId && !item.approvedAt)
        .map((item) => ({ ...item, assetId: item.assetId! })));
    }
    void refresh().catch(() => undefined);
    const timer = window.setInterval(() => void refresh().catch(() => undefined), 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [versionId, editable]);

  async function approveCandidate(id: string) {
    const response = await fetch(`/api/v1/asset-versions/${id}/approve`, { method: "POST" });
    if (!response.ok) { notifyError(isId ? "Gagal menyetujui referensi." : "Could not approve reference."); return; }
    setCandidates((items) => items.filter((item) => item.assetId !== id));
    onMutated?.();
    router.refresh();
  }

  const bySlot = new Map(slots.map((s) => [s.slot, s]));
  const filledCount = referenceSlots.filter((slot) => Boolean(bySlot.get(slot)?.assetId)).length;
  const missingCoreCount = coreKitSlots.filter((slot) => !bySlot.get(slot)?.assetId).length;
  const pendingCount = pendingAction?.kind === "kit" ? missingCoreCount : pendingAction?.kind === "slot" ? 1 : 0;
  const { loading: quoteLoading, preview: quotePreview } = useCharacterQuotePreview(
    universeId,
    Boolean(pendingAction),
    pendingCount,
    filledCount > 0 || images.length > 0,
  );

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
          notifySuccess(
            isId
              ? `${label} siap ditinjau.`
              : `${label} ready for review.`,
          );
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

        if (attempt < 90) {
          scheduleJobPoll(slot, jobId, label, attempt + 1);
        } else {
          pollTimers.current.delete(slot);
          setGeneratingSlots((prev) => {
            const next = { ...prev };
            delete next[slot];
            return next;
          });
        }
      } catch {
        if (attempt < 6) {
          scheduleJobPoll(slot, jobId, label, attempt + 1);
        } else {
          pollTimers.current.delete(slot);
          setGeneratingSlots((prev) => {
            const next = { ...prev };
            delete next[slot];
            return next;
          });
        }
      }
    }, 2000);

    pollTimers.current.set(slot, timer);
  }

  async function executeSlotGeneration(slot: string, label: string, idempotencyKey: string, accepted: boolean) {
    if (!editable || generatingSlots[slot]) return;
    if (provider === "fal" && !accepted) return;
    setGeneratingSlots((prev) => ({ ...prev, [slot]: "starting" }));
    try {
      const res = await fetch(`/api/v1/character-versions/${versionId}/references/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          slot,
          ...(provider === "fal" && accepted ? { providerProcessingAccepted: true as const } : {}),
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
              ? isId ? "Batas antrean aktif tercapai. Tunggu proses lain selesai." : "Active job limit reached. Wait for current jobs to finish."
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

  async function executeFullKit(idempotencyKey: string, accepted: boolean) {
    if (!editable || kitBusy || !fullReferenceKit || missingCoreCount === 0) return;
    if (provider === "fal" && !accepted) return;
    setKitBusy(true);
    try {
      const res = await fetch(`/api/v1/character-versions/${versionId}/reference-kit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          modelCode: "image-reference",
          slots: [...coreKitSlots],
          ...(provider === "fal" && accepted ? { providerProcessingAccepted: true as const } : {}),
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
      const json = (await res.json()) as {
        data: {
          queued: Array<{ slot: string; jobId: string }>;
          failed: Array<{ slot: string; code: string }>;
          pendingSlots?: string[];
          anchorFirst?: boolean;
        };
      };
      for (const item of json.data.queued) {
        const meta = slotLabels[item.slot];
        const label = meta ? (isId ? meta.id : meta.en) : item.slot;
        setGeneratingSlots((prev) => ({ ...prev, [item.slot]: item.jobId }));
        scheduleJobPoll(item.slot, item.jobId, label);
      }
      if (json.data.anchorFirst) {
        notifySuccess(
          isId
            ? `Tampak Depan (jangkar identitas) diantrekan terlebih dahulu untuk tinjauan. Setujui hasilnya sebelum membuat sudut lainnya.`
            : `Front View anchor queued first for review. Approve it before generating remaining angles.`,
        );
      } else if (json.data.queued.length > 0) {
        const extraPending = json.data.pendingSlots?.length ?? 0;
        notifySuccess(
          isId
            ? `${json.data.queued.length} sudut referensi masuk antrean AI${extraPending > 0 ? ` (${extraPending} menunggu slot antrean berikutnya)` : ""}.`
            : `${json.data.queued.length} reference views queued for AI generation${extraPending > 0 ? ` (${extraPending} queued for next batch)` : ""}.`,
        );
      }
      if (json.data.failed.length > 0) {
        notifyError(
          isId
            ? `${json.data.failed.length} sudut gagal diantrekan (${json.data.failed[0]?.code}).`
            : `${json.data.failed.length} slots could not be queued (${json.data.failed[0]?.code}).`,
        );
      }
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal menjadwalkan reference kit." : "Failed to queue reference kit.");
    } finally {
      setKitBusy(false);
    }
  }

  function requestSlotGeneration(slot: string, label: string) {
    if (!editable || generatingSlots[slot]) return;
    setConsentAccepted(false);
    setPendingAction({ kind: "slot", slot, label, idempotencyKey: crypto.randomUUID() });
  }

  function requestFullKit() {
    if (!editable || kitBusy || !fullReferenceKit || missingCoreCount === 0) return;
    setConsentAccepted(false);
    setPendingAction({ kind: "kit", idempotencyKey: crypto.randomUUID() });
  }

  function confirmPendingAction() {
    if (!pendingAction) return;
    if (provider === "fal" && !consentAccepted) return;
    const action = pendingAction;
    setPendingAction(null);
    if (action.kind === "slot") {
      void executeSlotGeneration(action.slot, action.label, action.idempotencyKey, consentAccepted);
    } else {
      void executeFullKit(action.idempotencyKey, consentAccepted);
    }
  }

  const anyNotes = referenceSlots.some((slot) => Boolean(bySlot.get(slot)?.notes));
  const kitTooltipText = !fullReferenceKit
    ? t("referenceKitTooltipLocked")
    : missingCoreCount > 0
      ? t("referenceKitTooltipReady", { count: missingCoreCount })
      : t("referenceKitTooltipComplete");

  return (
    <div className={css.panelStack}>
      <div className={css.sectionHeader}>
        <div className={css.sectionHeaderMeta}>
          <div className={css.sectionHeaderTitle}>
            <h3>
              {isId ? "Lembar Referensi Multi-Sudut & Detail Tubuh" : "Multi-Angle Turnaround & Body Detail Sheet"}
            </h3>
          </div>
          <small>
            {isId
              ? "Simpan tampak depan, belakang, samping, dan detail tubuh agar seluruh hasil generate AI konsisten."
              : "Store front, back, side views, and body details so AI generation stays consistent across shots."}
          </small>
        </div>
        <div className={css.sectionHeaderRight}>
          <span className={css.countPill}>
            {t("galleryProgress", { filled: filledCount, total: referenceSlots.length })}
          </span>
          {editable && aiAllowed && (
            <Tooltip
              content={kitTooltipText}
              description={!fullReferenceKit ? t("referenceKitMinPlan") : undefined}
              wrapDisabled
            >
              <button
                type="button"
                className={prodCss.btn}
                disabled={kitBusy || !fullReferenceKit || missingCoreCount === 0}
                onClick={requestFullKit}
              >
                <Icon name={fullReferenceKit ? "sparkles" : "lock"} size={14} />
                {kitBusy
                  ? t("loading")
                  : t("generateReferenceKit")}
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      <div className={css.slotGrid}>
        {referenceSlots.map((slot) => {
          const entry = bySlot.get(slot);
          const meta = slotLabels[slot] ?? { en: slot, id: slot, hintEn: "", hintId: "" };
          const label = isId ? meta.id : meta.en;
          const hint = isId ? meta.hintId : meta.hintEn;
          const isGenerating = Boolean(generatingSlots[slot]);
          const filled = Boolean(entry?.assetId);

          return (
            <article key={slot} className={css.slotCard} data-filled={filled || undefined}>
              <div className={css.slotFrame} data-full-body={["front", "back", "sideLeft", "sideRight", "threeQuarter", "pose", "bodyDetail"].includes(slot) || undefined}>
                {entry?.assetId ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/api/v1/assets/${entry.assetId}/content`} alt={label} />
                ) : (
                  <div className={css.slotEmptyPlaceholder}>
                    <span className={css.slotEmptyIcon}>
                      <Icon name="image" size={18} />
                    </span>
                    <span>{t("galleryEmptySlot")}</span>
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
                <div className={css.slotHead}>
                  <strong className={css.slotTitle}>{label}</strong>
                  <small className={css.slotHint}>{hint}</small>
                  {entry?.assetId && <a href={`/api/v1/assets/${entry.assetId}/content`} target="_blank" rel="noopener noreferrer">{isId ? "Lihat ukuran penuh" : "View full size"}</a>}
                </div>

                {anyNotes && (
                  <Tooltip content={entry?.notes || hint}>
                    <div className={css.slotNotesWrap} tabIndex={0}>
                      <div className={css.slotNotes}>
                        <span className={css.slotNotesText}>{entry?.notes || hint}</span>
                      </div>
                    </div>
                  </Tooltip>
                )}

                {editable && aiAllowed && (
                  <div className={css.slotActions}>
                    <button
                      type="button"
                      className={`${prodCss.btn} ${css.slotActionBtn}`}
                      disabled={isGenerating}
                      onClick={() => requestSlotGeneration(slot, label)}
                    >
                      <Icon name="sparkles" size={13} />
                      {isGenerating
                        ? isId ? "Generating..." : "Generating..."
                        : isId ? "Generate Referensi" : "Generate Reference"}
                    </button>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {candidates.length > 0 && <section>
        <h3>{isId ? "Referensi menunggu persetujuan" : "References awaiting approval"}</h3>
        <div className={css.slotGrid}>{candidates.map((candidate) => <article key={candidate.id} className={css.slotCard}>
          <div className={css.slotFrame}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/v1/assets/${candidate.assetId}/content`} alt={candidate.targetSlot ?? (isId ? "Kandidat penampilan" : "Look candidate")} />
          </div>
          <button type="button" className={prodCss.btn} onClick={() => void approveCandidate(candidate.assetId)}>
            {isId ? "Setujui referensi" : "Approve reference"}
          </button>
        </article>)}</div>
      </section>}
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
        title={pendingAction?.kind === "kit"
          ? (isId ? "Konfirmasi Reference Kit" : "Confirm Reference Kit")
          : (isId ? "Konfirmasi Generate Referensi" : "Confirm Reference Generation")}
        onClose={() => setPendingAction(null)}
      >
        <p style={{ margin: 0 }}>
          {pendingAction?.kind === "kit"
            ? (isId
                ? `Akan mengantrekan ${missingCoreCount} sudut referensi karakter menggunakan kredit paket aktif.`
                : `This will queue ${missingCoreCount} character reference views using credits from your active plan.`)
            : pendingAction?.kind === "slot"
              ? (isId
                  ? `Akan membuat gambar referensi "${pendingAction.label}" menggunakan kredit yang tersedia.`
                  : `This will generate the "${pendingAction.label}" reference image using available credits.`)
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
            <dd style={{ margin: 0 }}>
              {quotePreview.totalCredits} {isId ? "kredit" : "credits"}
              {pendingAction?.kind === "kit" && missingCoreCount > 1
                ? ` (${missingCoreCount} × ${quotePreview.creditsPerView})`
                : ""}
            </dd>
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
        {provider === "fal" && (
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 12 }}>
            <input
              type="checkbox"
              checked={consentAccepted}
              onChange={(event) => setConsentAccepted(event.target.checked)}
            />
            <span>
              {isId
                ? "Saya menyetujui prompt dan gambar referensi diproses oleh penyedia AI eksternal (fal.ai)."
                : "I agree to send the prompt and reference images to the external AI provider (fal.ai) for processing."}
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
            disabled={quoteLoading || Boolean(quotePreview?.insufficient) || (provider === "fal" && !consentAccepted)}
            onClick={confirmPendingAction}
          >
            {isId ? "Lanjutkan Generate" : "Confirm & Generate"}
          </button>
        </div>
      </WorkspaceDialog>
    </div>
  );
}
