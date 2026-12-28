"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { requestError } from "../../../../studio-actions";
import css from "../../production.module.css";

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
  provider: "mock" | "elevenlabs";
}) {
  const isId = useLocale() === "id";
  const router = useRouter();
  const [busy, setBusy] = useState<"" | "draft" | "promotePic" | "promoteVid" | "multiTake" | "autoChunk">("");
  const [consent, setConsent] = useState(false);

  async function runTakesBatch(mode: "multi_take" | "auto_chunk") {
    if (busy) return;
    if (provider === "elevenlabs" && !consent) {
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
          ...(provider === "elevenlabs" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const code = await requestError(res);
        notifyError(code || (isId ? "Gagal mengantrekan batch video." : "Failed to queue video batch."));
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
    if (provider === "elevenlabs" && !consent) {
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
          ...(provider === "elevenlabs" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const code = await requestError(res);
        notifyError(code || (isId ? "Gagal membuat Draft Preview 480p." : "Failed to queue 480p Draft Preview."));
        return;
      }
      notifySuccess(
        isId
          ? "Preview Motion Hemat (480p · 4d · 44 cr) masuk antrean!"
          : "Draft Motion Preview (480p · 4s · 44 cr) queued!",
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
    <div
      style={{
        display: "grid",
        gap: 8,
        padding: "10px 12px",
        borderRadius: 10,
        border: "1px solid rgba(223, 190, 120, 0.28)",
        background: "rgba(22, 25, 28, 0.82)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <strong style={{ fontSize: 12.5, color: "#DFBE78" }}>
          {isId ? "Preview Hemat & Upgrade Produksi" : "Low-Cost Preview & Production Upgrade"}
        </strong>
        {hasDraftVid && (
          <span
            style={{
              fontSize: 11,
              padding: "2px 8px",
              borderRadius: 999,
              background: "rgba(16, 37, 31, 0.7)",
              color: "#8EC4A0",
            }}
          >
            {isId ? "Draft Preview (480p) siap" : "Draft Preview (480p) ready"}
          </span>
        )}
        {hasDraftPic && !hasDraftVid && (
          <span
            style={{
              fontSize: 11,
              padding: "2px 8px",
              borderRadius: 999,
              background: "rgba(16, 37, 31, 0.7)",
              color: "#8EC4A0",
            }}
          >
            {isId ? "Panel Animatik siap" : "Animatic Panel ready"}
          </span>
        )}
      </div>

      {canGenerate && provider === "elevenlabs" && (
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>{isId ? "Setuju pemrosesan AI ElevenLabs untuk Draft Motion 480p" : "Accept ElevenLabs AI processing for 480p Draft Motion"}</span>
        </label>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {canGenerate && (
          <button
            type="button"
            className={css.tab}
            disabled={Boolean(busy)}
            onClick={() => void generateDraftMotion()}
          >
            <Icon name="film" size={14} />
            {busy === "draft"
              ? (isId ? "Mengantrekan Draft..." : "Queueing Draft...")
              : (isId ? "Preview Motion Hemat (480p · 4d · 44 cr)" : "Draft Motion Preview (480p · 4s · 44 cr)")}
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
            className={css.tab}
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
              className={css.primary}
              disabled={Boolean(busy)}
              onClick={upgradeToProduction}
            >
              <Icon name="sparkles" size={14} />
              {isId ? "Upgrade ke Generate Asli (Produksi)" : "Upgrade to Production Generate"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
