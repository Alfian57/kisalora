"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { requestError } from "../../../../studio-actions";
import css from "../../production.module.css";
import toolCss from "./storyboard-tools.module.css";

export function ShotPreviewActions({
  shotId,
  shotPrompt,
  pictureId,
  videoId,
  previewPictureId,
  previewVideoId,
  editable,
  canGenerate,
  provider,
}: {
  shotId: string;
  shotPrompt: string;
  pictureId?: string | null;
  videoId?: string | null;
  previewPictureId?: string | null;
  previewVideoId?: string | null;
  editable: boolean;
  canGenerate: boolean;
  provider: "mock" | "live";
}) {
  const isId = useLocale() === "id";
  const router = useRouter();
  const [busy, setBusy] = useState<"" | "draft" | "promotePic" | "promoteVid" | "multiTake" | "autoChunk">("");
  const [consent, setConsent] = useState(false);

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
          </>
        )}
      </div>
    </div>
  );
}
