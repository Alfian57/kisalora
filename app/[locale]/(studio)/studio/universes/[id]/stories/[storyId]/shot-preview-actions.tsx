"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { requestError } from "../../../../studio-actions";
import { TakeCompareDialog } from "./take-compare-dialog";
import css from "../../production.module.css";
import toolCss from "./storyboard-tools.module.css";

export function ShotPreviewActions({
  shotId,
  sceneId,
  shotTitle,
  shotPrompt,
  shotDurationMs,
  characterVersionId,
  characterPosture,
  scaleAnchorNote,
  cameraAngle,
  lighting,
  pictureId,
  videoId,
  previewPictureId,
  previewVideoId,
  editable,
  canGenerate,
  planCode = "explorer",
  provider,
}: {
  shotId: string;
  sceneId?: string;
  shotTitle?: string;
  shotPrompt: string;
  shotDurationMs?: number;
  characterVersionId?: string | null;
  characterPosture?: string;
  scaleAnchorNote?: string;
  cameraAngle?: string | null;
  lighting?: string;
  pictureId?: string | null;
  videoId?: string | null;
  previewPictureId?: string | null;
  previewVideoId?: string | null;
  editable: boolean;
  canGenerate: boolean;
  planCode?: string;
  provider: "mock" | "live";
}) {
  const isId = useLocale() === "id";
  const router = useRouter();
  const [busy, setBusy] = useState<"" | "draft" | "promotePic" | "promoteVid" | "multiTake" | "autoChunk" | "kfBudget" | "kfPro" | "bridgeStart" | "coverageCut" | "splitSrs">("");
  const [consent, setConsent] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);

  async function splitToSrsShots() {
    if (busy) return;
    setBusy("splitSrs");
    try {
      const res = await fetch(`/api/v1/shots/${encodeURIComponent(shotId)}/split-srs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        notifyError(
          isId
            ? "Butuh minimal 2 pembicara/karakter pada shot ini untuk dipecah ke Shot-Reverse-Shot."
            : "Requires at least 2 speakers or cast members on this shot to split into Shot-Reverse-Shot beats.",
        );
        return;
      }
      const json = (await res.json()) as { data?: { totalBeats?: number } };
      notifySuccess(
        isId
          ? `Shot dipecah menjadi ${json.data?.totalBeats ?? 2} beat Shot-Reverse-Shot pembicara tunggal (0 cr)!`
          : `Shot split into ${json.data?.totalBeats ?? 2} single-speaker Shot-Reverse-Shot beats (0 cr)!`,
      );
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function runKeyframeVariants(mode: "budget" | "pro") {
    if (busy) return;
    if (provider === "live" && !consent) {
      notifyError(isId ? "Centang persetujuan pemrosesan AI terlebih dahulu." : "Check provider processing consent first.");
      return;
    }
    setBusy(mode === "budget" ? "kfBudget" : "kfPro");
    try {
      const res = await fetch(`/api/v1/shots/${encodeURIComponent(shotId)}/keyframe-variants`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          mode,
          ...(mode === "pro" ? { variantCount: 4 } : {}),
          ...(provider === "live" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const code = await requestError(res);
        notifyError(code || (isId ? "Gagal membuat 4-Up Keyframe Variants." : "Failed to queue 4-Up Keyframe Variants."));
        return;
      }
      notifySuccess(
        mode === "budget"
          ? (isId ? "4-Up Keyframes Hemat (Grid 2×2 · 1× kredit) masuk antrean — 4 varian akan terpotong otomatis!" : "4-Up Budget Keyframes (2×2 Grid · 1× credit) queued — 4 variants auto-slice into Takes!")
          : (isId ? "4-Up Keyframes Pro (4× paralel full-res) masuk antrean!" : "4-Up Pro Keyframes (4× parallel full-res) queued!"),
      );
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function runBridgeStartFrame() {
    if (busy || !pictureId) return;
    if (provider === "live" && !consent) {
      notifyError(isId ? "Centang persetujuan pemrosesan AI terlebih dahulu." : "Check provider processing consent first.");
      return;
    }
    setBusy("bridgeStart");
    try {
      const res = await fetch(`/api/v1/shots/${encodeURIComponent(shotId)}/bridge-start-frame`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          endFrameAssetId: pictureId,
          secondsEarlier: 4,
          ...(provider === "live" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const code = await requestError(res);
        notifyError(code || (isId ? "Gagal membuat Bridge Start Frame." : "Failed to queue Bridge Start Frame."));
        return;
      }
      notifySuccess(
        isId
          ? "Auto Bridge Start Frame (-4d, properti terlihat di tangan) masuk antrean!"
          : "Auto Bridge Start Frame (-4s, prop visibly held) queued!",
      );
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function createCoverageCut() {
    if (busy || !sceneId) return;
    setBusy("coverageCut");
    try {
      const nextAngle = cameraAngle === "wide_shot" || cameraAngle === "establishing"
        ? "medium_shot"
        : cameraAngle === "medium_shot"
          ? "medium_close_up"
          : cameraAngle === "medium_close_up"
            ? "close_up"
            : "medium_shot";
      const res = await fetch(`/api/v1/scenes/${encodeURIComponent(sceneId)}/shots`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `${(shotTitle || "Shot").slice(0, 92)} (30° Coverage)`.slice(0, 120),
          action: shotPrompt || "Continue scene beat from a 30-degree shifted camera angle on the same 180-degree axis.",
          visualPrompt: `${shotPrompt ? `${shotPrompt.slice(0, 1600)}. ` : ""}30-degree coverage cut shifting angle cleanly on the same 180-degree axis (zero micro-shift jump cut).`,
          camera: `${nextAngle.replaceAll("_", " ")}, 30-degree coverage shift`,
          durationMs: shotDurationMs ?? 5000,
          characterVersionId: characterVersionId ?? null,
          production: {
            cameraAngleMode: "manual",
            cameraAngle: nextAngle,
            ...(characterPosture ? { characterPosture } : {}),
            ...(scaleAnchorNote ? { scaleAnchorNote } : {}),
            ...(lighting ? { lighting } : {}),
          },
        }),
      });
      if (!res.ok) {
        const code = await requestError(res);
        notifyError(code || (isId ? "Gagal membuat 30° Coverage Cut." : "Failed to create 30° Coverage Cut."));
        return;
      }
      notifySuccess(
        isId
          ? "Shot 30° Coverage Cut berhasil dibuat dengan kontinuitas postur & poros 180°!"
          : "30° Coverage Cut shot created preserving posture, lighting & 180° axis!",
      );
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function runTakesBatch(mode: "multi_take" | "auto_chunk") {
    if (busy) return;
    if (provider === "live" && !consent) {
      notifyError(isId ? "Centang persetujuan pemrosesan AI terlebih dahulu." : "Check provider processing consent first.");
      return;
    }
    setBusy(mode === "multi_take" ? "multiTake" : "autoChunk");
    try {
      const res = await fetch(`/api/v1/shots/${encodeURIComponent(shotId)}/takes-batch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          mode,
          ...(mode === "multi_take" ? { takeCount: 2, durationSeconds: 5 } : {}),
          ...(provider === "live" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const code = await requestError(res);
        notifyError(
          code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? (isId ? "Provider video AI sedang dinonaktifkan sementara." : "Video AI providers are temporarily unavailable.")
            : code || (isId ? "Gagal mengantrekan batch video." : "Failed to queue video batch."),
        );
        return;
      }
      notifySuccess(
        mode === "multi_take"
          ? (isId ? "Multi-Take 2× (seed berbeda) masuk antrean untuk intercutting!" : "2× Multi-Take batch queued for intercutting!")
          : (isId ? "Auto-Chunk durasi panjang dimulai — beat berikutnya tersambung otomatis!" : "Long-shot Auto-Chunk started — next beats relay automatically!"),
      );
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal menghubungi server." : "Network error.");
    } finally {
      setBusy("");
    }
  }

  const hasDraftPic = Boolean(previewPictureId && previewPictureId !== pictureId);
  const hasDraftVid = Boolean(previewVideoId && previewVideoId !== videoId);
  if (!editable) return null;

  async function generateDraftMotion() {
    if (busy) return;
    if (provider === "live" && !consent) {
      notifyError(isId ? "Centang persetujuan pemrosesan AI terlebih dahulu." : "Check provider processing consent first.");
      return;
    }
    setBusy("draft");
    try {
      const res = await fetch(`/api/v1/shots/${encodeURIComponent(shotId)}/draft-preview`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          action: "generate",
          durationSeconds: 4,
          ...(provider === "live" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const code = await requestError(res);
        notifyError(
          code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? (isId ? "Provider video AI sedang dinonaktifkan sementara." : "Video AI providers are temporarily unavailable.")
            : code || (isId ? "Gagal membuat Draft Preview." : "Failed to queue Draft Preview."),
        );
        return;
      }
      const json = (await res.json().catch(() => null)) as {
        data?: { modelDisplayName?: string; creditsReserved?: number };
      } | null;
      const modelLabel = json?.data?.modelDisplayName;
      const cr = json?.data?.creditsReserved;
      notifySuccess(
        isId
          ? `Preview Motion Hemat${modelLabel ? ` (${modelLabel}${typeof cr === "number" ? ` · ${cr} cr` : ""})` : ""} masuk antrean!`
          : `Draft Motion Preview${modelLabel ? ` (${modelLabel}${typeof cr === "number" ? ` · ${cr} cr` : ""})` : ""} queued!`,
      );
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal menghubungi server." : "Network error.");
    } finally {
      setBusy("");
    }
  }

  async function promote(kind: "picture" | "video") {
    if (busy) return;
    setBusy(kind === "picture" ? "promotePic" : "promoteVid");
    try {
      const res = await fetch(`/api/v1/shots/${encodeURIComponent(shotId)}/draft-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "promote", promoteKind: kind }),
      });
      if (!res.ok) {
        const code = await requestError(res);
        notifyError(code || (isId ? "Gagal mempromosikan preview." : "Failed to promote preview."));
        return;
      }
      notifySuccess(
        isId ? "Preview dipromosikan menjadi aset final (0 kredit)!" : "Preview promoted to production asset (0 credits)!",
      );
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal menghubungi server." : "Network error.");
    } finally {
      setBusy("");
    }
  }

  function upgradeToProduction() {
    window.dispatchEvent(
      new CustomEvent("kisalora:upgrade-shot-production", {
        detail: {
          shotId,
          prompt: shotPrompt,
          startFrameId: pictureId ?? previewPictureId ?? "",
        },
      }),
    );
  }

  return (
    <div className={toolCss.previewActionsBox}>
      <div className={toolCss.row}>
        <strong className={toolCss.previewActionsTitle}>
          {isId ? "Preview Hemat & Upgrade Produksi" : "Low-Cost Preview & Production Upgrade"}
        </strong>
        {hasDraftVid && (
          <span className={toolCss.previewReadyNote}>
            {isId ? "Draft Preview (720p) siap" : "Draft Preview (720p) ready"}
          </span>
        )}
        {hasDraftPic && !hasDraftVid && (
          <span className={toolCss.previewReadyNote}>
            {isId ? "Panel Animatik siap" : "Animatic Panel ready"}
          </span>
        )}
      </div>

      {canGenerate && provider === "live" && (
        <label className={toolCss.checkLabel}>
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>{isId ? "Setuju pemrosesan AI eksternal untuk Draft Motion" : "Accept external AI processing for Draft Motion"}</span>
        </label>
      )}

      <div className={toolCss.row}>
        {canGenerate && (
          <button
            type="button"
            className={hasDraftVid || videoId ? css.tab : css.primary}
            disabled={Boolean(busy)}
            onClick={() => void generateDraftMotion()}
          >
            <Icon name="film" size={14} />
            {busy === "draft"
              ? (isId ? "Mengantrekan Draft..." : "Queueing Draft...")
              : (isId ? "Cek Gerak Hemat (4d)" : "Draft Motion Check (4s)")}
          </button>
        )}
        {hasDraftPic && (
          <button
            type="button"
            className={css.tab}
            disabled={Boolean(busy)}
            onClick={() => void promote("picture")}
          >
            <Icon name="check" size={14} />
            {isId ? "Pakai Panel Sebagai Final (0 cr)" : "Use Panel as Final (0 cr)"}
          </button>
        )}
        {hasDraftVid && (
          <button
            type="button"
            className={css.primary}
            disabled={Boolean(busy)}
            onClick={() => void promote("video")}
          >
            <Icon name="check" size={14} />
            {isId ? "Pakai Draft Video Sebagai Final (0 cr)" : "Use Draft Video as Final (0 cr)"}
          </button>
        )}
        {canGenerate && (
          <>
            <button
              type="button"
              className={css.tab}
              disabled={Boolean(busy)}
              onClick={upgradeToProduction}
            >
              <Icon name="sparkles" size={14} />
              {isId ? "Upgrade ke Video Produksi" : "Upgrade to Production Video"}
            </button>
            <button
              type="button"
              className={css.tab}
              disabled={Boolean(busy)}
              onClick={() => void runTakesBatch("multi_take")}
            >
              <Icon name="layers" size={14} />
              {busy === "multiTake"
                ? (isId ? "Mengantrekan 2× Take..." : "Queueing 2× Takes...")
                : (isId ? "Multi-Take 2× (Intercut)" : "Multi-Take 2× (Intercut)")}
            </button>
            <button
              type="button"
              className={css.tab}
              disabled={Boolean(busy)}
              onClick={() => void runTakesBatch("auto_chunk")}
            >
              <Icon name="film" size={14} />
              {busy === "autoChunk"
                ? (isId ? "Memulai Auto-Chunk..." : "Starting Auto-Chunk...")
                : (isId ? "Auto-Chunk Shot Panjang" : "Auto-Chunk Long Shot")}
            </button>
            <button
              type="button"
              className={css.tab}
              disabled={Boolean(busy)}
              onClick={() => void runKeyframeVariants("budget")}
            >
              <Icon name="image" size={14} />
              {busy === "kfBudget"
                ? (isId ? "Membuat 4-Up..." : "Queueing 4-Up...")
                : (isId ? "4-Up Keyframes · Hemat 2×2 (1× cr)" : "4-Up Keyframes · Budget 2×2 (1× cr)")}
            </button>
            {planCode !== "explorer" && (
              <button
                type="button"
                className={css.tab}
                disabled={Boolean(busy)}
                onClick={() => void runKeyframeVariants("pro")}
              >
                <Icon name="sparkles" size={14} />
                {busy === "kfPro"
                  ? (isId ? "Membuat 4× Pro..." : "Queueing 4× Pro...")
                  : (isId ? "4-Up Keyframes · Pro 4×" : "4-Up Keyframes · Pro 4×")}
              </button>
            )}
            {pictureId && (
              <button
                type="button"
                className={css.tab}
                disabled={Boolean(busy)}
                onClick={() => void runBridgeStartFrame()}
              >
                <Icon name="link" size={14} />
                {busy === "bridgeStart"
                  ? (isId ? "Membuat Bridge..." : "Queueing Bridge...")
                  : (isId ? "Auto Bridge Start Frame (-4d)" : "Auto Bridge Start Frame (-4s)")}
              </button>
            )}
          </>
        )}
        {sceneId && (
          <button
            type="button"
            className={css.tab}
            disabled={Boolean(busy)}
            onClick={() => void createCoverageCut()}
          >
            <Icon name="plus" size={14} />
            {busy === "coverageCut"
              ? (isId ? "Membuat Cut..." : "Creating Cut...")
              : (isId ? "+ 30° Coverage Cut (0 cr)" : "+ 30° Coverage Cut (0 cr)")}
          </button>
        )}
        <button
          type="button"
          className={css.tab}
          disabled={Boolean(busy)}
          onClick={() => void splitToSrsShots()}
        >
          <Icon name="layers" size={14} />
          {busy === "splitSrs"
            ? (isId ? "Memecah SRS..." : "Splitting SRS...")
            : (isId ? "Pecah ke Shot-Reverse-Shot (0 cr)" : "Split Multi-Speaker → SRS (0 cr)")}
        </button>
        <button
          type="button"
          className={css.tab}
          onClick={() => setCompareOpen(true)}
        >
          <Icon name="image" size={14} />
          {isId ? "Bandingkan Take A/B (0 cr)" : "Compare Takes A/B (0 cr)"}
        </button>
      </div>
      <TakeCompareDialog shotId={shotId} open={compareOpen} onClose={() => setCompareOpen(false)} />
    </div>
  );
}
