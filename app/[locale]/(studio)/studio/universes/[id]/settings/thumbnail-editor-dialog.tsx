"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from "react";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import ui from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { requestError } from "../../../studio-actions";
import {
  clampOutputDimensions,
  DEFAULT_THUMBNAIL_TRANSFORM,
  exportThumbnailBlob,
  formatExtension,
  getAspectRatio,
  MAX_UPLOAD_BYTES,
  renderThumbnailToCanvas,
  type ThumbnailTransform,
} from "./thumbnail-canvas";
import { ThumbnailControls } from "./thumbnail-controls";
import css from "./thumbnail-editor.module.css";

const uploadedSchema = z.object({ data: z.object({ id: z.uuid() }) });

type EditorDialogProps = {
  universeId: string;
  revision: number;
  sourceUrl: string;
  sourceName: string;
  onClose: () => void;
};

export function ThumbnailEditorDialog({
  universeId,
  revision,
  sourceUrl,
  sourceName,
  onClose,
}: EditorDialogProps) {
  const t = useTranslations("analytics.thumbnail");
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number; rectW: number; rectH: number } | null>(null);
  const cropDragRef = useRef<{ x: number; y: number; startW: number; startH: number; rectW: number; rectH: number } | null>(null);

  const [transform, setTransform] = useState<ThumbnailTransform>(DEFAULT_THUMBNAIL_TRANSFORM);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [estimatedKb, setEstimatedKb] = useState<number | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    const image = new window.Image();
    image.decoding = "async";
    image.onload = () => {
      if (!active) return;
      imgRef.current = image;
      setLoaded(true);
    };
    image.onerror = () => {
      if (!active) return;
      setError(t("loadError"));
    };
    image.src = sourceUrl;
    return () => {
      active = false;
    };
  }, [sourceUrl, t]);

  const ratio = getAspectRatio(transform.aspect, transform.freeRatio);
  const previewW = ratio >= 1 ? 720 : Math.round(720 * ratio);
  const previewH = ratio >= 1 ? Math.round(720 / ratio) : 720;

  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!loaded || !canvas || !img) return;
    renderThumbnailToCanvas(canvas, img, transform, previewW, previewH);
  }, [loaded, transform, previewW, previewH]);

  useEffect(() => {
    const img = imgRef.current;
    if (!loaded || !img) return;
    const timer = window.setTimeout(() => {
      void exportThumbnailBlob(img, transform)
        .then(({ blob }) => setEstimatedKb(Math.max(1, Math.round(blob.size / 1024))))
        .catch(() => setEstimatedKb(null));
    }, 240);
    return () => window.clearTimeout(timer);
  }, [loaded, transform]);

  function onPointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (!loaded || busy) return;
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      x: event.clientX,
      y: event.clientY,
      panX: transform.panX,
      panY: transform.panY,
      rectW: rect.width || 1,
      rectH: rect.height || 1,
    };
  }

  function onPointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const start = dragRef.current;
    if (!start) return;
    const dx = (event.clientX - start.x) / start.rectW;
    const dy = (event.clientY - start.y) / start.rectH;
    setTransform((prev) => ({
      ...prev,
      panX: Math.max(-1.5, Math.min(1.5, start.panX + dx)),
      panY: Math.max(-1.5, Math.min(1.5, start.panY + dy)),
    }));
  }

  function onPointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (dragRef.current) {
      dragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    }
  }

  function onCropHandleDown(event: PointerEvent<HTMLDivElement>) {
    if (!loaded || busy) return;
    event.stopPropagation();
    const frame = event.currentTarget.parentElement;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    cropDragRef.current = {
      x: event.clientX,
      y: event.clientY,
      startW: transform.outputWidth,
      startH: transform.outputHeight,
      rectW: rect.width || 1,
      rectH: rect.height || 1,
    };
  }

  function onCropHandleMove(event: PointerEvent<HTMLDivElement>) {
    const start = cropDragRef.current;
    if (!start) return;
    event.stopPropagation();
    const scaleX = Math.max(0.35, Math.min(2.5, (start.rectW + (event.clientX - start.x)) / start.rectW));
    const scaleY = Math.max(0.35, Math.min(2.5, (start.rectH + (event.clientY - start.y)) / start.rectH));
    const next = clampOutputDimensions(start.startW * scaleX, start.startH * scaleY);
    const nextRatio = Math.min(4, Math.max(0.25, next.width / next.height));
    setTransform((prev) => ({
      ...prev,
      aspect: "free",
      lockAspect: false,
      freeRatio: nextRatio,
      outputWidth: next.width,
      outputHeight: next.height,
    }));
  }

  function onCropHandleUp(event: PointerEvent<HTMLDivElement>) {
    if (cropDragRef.current) {
      cropDragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    }
  }

  function onWheel(event: WheelEvent<HTMLCanvasElement>) {
    if (!loaded || busy) return;
    event.preventDefault();
    const delta = event.deltaY < 0 ? 0.08 : -0.08;
    setTransform((prev) => ({
      ...prev,
      zoom: Math.max(0.5, Math.min(3, Number((prev.zoom + delta).toFixed(2)))),
    }));
  }

  function onStageKeyDown(event: KeyboardEvent<HTMLCanvasElement>) {
    if (!loaded || busy) return;
    const step = event.shiftKey ? 0.05 : 0.015;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setTransform((p) => ({ ...p, panX: Math.max(-1.5, p.panX - step) }));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setTransform((p) => ({ ...p, panX: Math.min(1.5, p.panX + step) }));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setTransform((p) => ({ ...p, panY: Math.max(-1.5, p.panY - step) }));
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setTransform((p) => ({ ...p, panY: Math.min(1.5, p.panY + step) }));
    }
  }

  async function saveThumbnail() {
    const img = imgRef.current;
    if (!img || !loaded || busy) return;
    setBusy(true);
    setError("");
    try {
      const { blob } = await exportThumbnailBlob(img, transform);
      if (blob.size > MAX_UPLOAD_BYTES) {
        setError(t("fileTooLarge"));
        return;
      }
      const ext = formatExtension(transform.format);
      const baseName = sourceName.replace(/\.[^.]+$/, "").slice(0, 60) || "project-cover";
      const file = new File([blob], `${baseName}-cover.${ext}`, { type: transform.format });
      const body = new FormData();
      body.append("file", file);

      const uploadRes = await fetch(`/api/v1/universes/${universeId}/uploads`, {
        method: "POST",
        body,
      });
      if (!uploadRes.ok) {
        const code = await requestError(uploadRes);
        if (code === "STORAGE_QUOTA_EXCEEDED" || code === "JOB_LIMIT_REACHED") setError(t("quotaExceeded"));
        else if (code === "PAYLOAD_TOO_LARGE") setError(t("fileTooLarge"));
        else if (code === "INVALID_IMAGE") setError(t("invalidFile"));
        else setError(t("saveError"));
        return;
      }

      const uploaded = uploadedSchema.parse(await uploadRes.json());
      const patchRes = await fetch(`/api/v1/universes/${universeId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision, coverAssetId: uploaded.data.id }),
      });
      if (!patchRes.ok) {
        const code = await requestError(patchRes);
        if (code === "REVISION_CONFLICT") setError(t("conflictError"));
        else setError(t("saveError"));
        return;
      }

      notifySuccess(t("savedToast"));
      router.refresh();
      onClose();
    } catch {
      notifyError(t("saveError"));
      setError(t("saveError"));
    } finally {
      setBusy(false);
    }
  }

  const dims = clampOutputDimensions(transform.outputWidth, transform.outputHeight);

  return (
    <WorkspaceDialog
      ref={dialogRef}
      wide
      busy={busy}
      className={css.editorDialog}
      title={t("dialogTitle")}
      description={t("dialogDescription")}
      onClose={onClose}
      headerAction={
        <button type="button" className={css.closeBtn} disabled={busy} onClick={onClose} aria-label={t("cancel")}>
          <Icon name="close" size={16} />
        </button>
      }
    >
      <div className={css.editorLayout}>
        <div className={css.stageColumn}>
          <div className={css.stageWrap}>
            <div className={css.canvasFrame} style={{ aspectRatio: `${dims.width} / ${dims.height}` }}>
              <canvas
                ref={canvasRef}
                tabIndex={0}
                className={css.stageCanvas}
                aria-label={t("stageHint")}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onWheel={onWheel}
                onKeyDown={onStageKeyDown}
              />
              {transform.showGrid && (
                <div className={css.thirdsGrid} aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
              )}
              {transform.aspect === "free" && (
                <div
                  className={css.cropHandle}
                  role="presentation"
                  onPointerDown={onCropHandleDown}
                  onPointerMove={onCropHandleMove}
                  onPointerUp={onCropHandleUp}
                  onPointerCancel={onCropHandleUp}
                />
              )}
            </div>
          </div>

          <div className={css.stageToolbar}>
            <button
              type="button"
              disabled={busy}
              className={css.toolBtn}
              onClick={() => setTransform((p) => ({ ...p, zoom: Math.max(0.5, Number((p.zoom - 0.1).toFixed(2))) }))}
              title={t("zoomOut")}
              aria-label={t("zoomOut")}
            >
              <Icon name="zoomOut" size={15} />
            </button>
            <input
              type="range"
              className={css.zoomSlider}
              aria-label={t("zoomLabel")}
              min={50}
              max={300}
              step={5}
              disabled={busy}
              value={Math.round(transform.zoom * 100)}
              onChange={(e) => setTransform((p) => ({ ...p, zoom: Number(e.target.value) / 100 }))}
            />
            <span className={css.zoomReadout}>{Math.round(transform.zoom * 100)}%</span>
            <button
              type="button"
              disabled={busy}
              className={css.toolBtn}
              onClick={() => setTransform((p) => ({ ...p, zoom: Math.min(3, Number((p.zoom + 0.1).toFixed(2))) }))}
              title={t("zoomIn")}
              aria-label={t("zoomIn")}
            >
              <Icon name="zoomIn" size={15} />
            </button>
            <button
              type="button"
              disabled={busy}
              className={css.toolBtn}
              onClick={() => setTransform((p) => ({ ...p, zoom: 1, panX: 0, panY: 0 }))}
              title={t("fitFrame")}
              aria-label={t("fitFrame")}
            >
              <Icon name="fit" size={15} />
            </button>
            <button
              type="button"
              disabled={busy}
              className={css.toolBtn}
              data-active={transform.showGrid || undefined}
              onClick={() => setTransform((p) => ({ ...p, showGrid: !p.showGrid }))}
              title={t("toggleGrid")}
              aria-label={t("toggleGrid")}
              aria-pressed={transform.showGrid}
            >
              <Icon name="grid" size={15} />
            </button>
          </div>

          <div className={css.stageMeta}>
            <small>{t("stageHint")}</small>
            <strong>
              {t("estimatedOutput", { width: dims.width, height: dims.height })}
              {estimatedKb !== null ? ` · ~${estimatedKb} kB` : ""}
            </strong>
          </div>
        </div>

        <ThumbnailControls
          value={transform}
          disabled={busy || !loaded}
          onChange={setTransform}
        />
      </div>

      {error && <p className={css.errorText} role="alert">{error}</p>}

      <div className={css.dialogFooter}>
        <button
          type="button"
          className={css.resetFooterBtn}
          disabled={busy || !loaded}
          onClick={() => setTransform(DEFAULT_THUMBNAIL_TRANSFORM)}
        >
          <Icon name="refresh" size={14} />{t("resetAll")}
        </button>
        <div className={css.footerRight}>
          <button type="button" className={ui.secondary} disabled={busy} onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="button" className={ui.primary} disabled={busy || !loaded} onClick={saveThumbnail}>
            <Icon name="save" size={15} />{busy ? t("saving") : t("saveApply")}
          </button>
        </div>
      </div>
    </WorkspaceDialog>
  );
}
