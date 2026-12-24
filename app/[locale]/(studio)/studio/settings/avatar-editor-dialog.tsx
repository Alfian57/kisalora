"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from "react";
import { Icon } from "@/app/studio-icon";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import ui from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  clampAvatarTransform,
  DEFAULT_AVATAR_TRANSFORM,
  exportAvatarBlob,
  normalizeRotation,
  renderAvatarToCanvas,
  type AvatarTransform,
} from "./avatar-canvas";
import css from "./avatar-editor.module.css";

export function AvatarEditorDialog({
  open,
  sourceUrl,
  onClose,
  onSaved,
}: {
  open: boolean;
  sourceUrl: string;
  onClose: () => void;
  onSaved?: (avatarUrl: string) => void;
}) {
  const locale = useLocale();
  const isId = locale === "id";
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLCanvasElement>(null);
  const preview64Ref = useRef<HTMLCanvasElement>(null);
  const preview32Ref = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number; size: number } | null>(null);

  const [transform, setTransform] = useState<AvatarTransform>(DEFAULT_AVATAR_TRANSFORM);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!open || !sourceUrl) return;
    let active = true;
    const img = new window.Image();
    img.onload = () => {
      if (!active) return;
      imgRef.current = img;
      setLoaded(true);
      setError("");
    };
    img.onerror = () => {
      if (!active) return;
      setError(isId ? "Gagal memuat gambar." : "Failed to load image.");
    };
    img.src = sourceUrl;
    return () => {
      active = false;
    };
  }, [open, sourceUrl, isId]);

  useEffect(() => {
    const img = imgRef.current;
    if (!loaded || !img) return;
    if (stageRef.current) renderAvatarToCanvas(stageRef.current, img, transform, 320, false);
    if (preview64Ref.current) renderAvatarToCanvas(preview64Ref.current, img, transform, 64, true);
    if (preview32Ref.current) renderAvatarToCanvas(preview32Ref.current, img, transform, 32, true);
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
      size: rect.width || 320,
    };
  }

  function onPointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const start = dragRef.current;
    if (!start) return;
    const dx = (event.clientX - start.x) / start.size;
    const dy = (event.clientY - start.y) / start.size;
    setTransform((prev) => clampAvatarTransform({ ...prev, panX: start.panX + dx, panY: start.panY + dy }));
  }

  function onPointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (dragRef.current) {
      dragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    }
  }

  function onWheel(event: WheelEvent<HTMLCanvasElement>) {
    if (!loaded || busy) return;
    event.preventDefault();
    const delta = event.deltaY < 0 ? 0.08 : -0.08;
    setTransform((prev) => clampAvatarTransform({ ...prev, zoom: prev.zoom + delta }));
  }

  function onKeyDown(event: KeyboardEvent<HTMLCanvasElement>) {
    if (!loaded || busy) return;
    const step = event.shiftKey ? 0.05 : 0.015;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setTransform((p) => clampAvatarTransform({ ...p, panX: p.panX - step }));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setTransform((p) => clampAvatarTransform({ ...p, panX: p.panX + step }));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setTransform((p) => clampAvatarTransform({ ...p, panY: p.panY - step }));
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setTransform((p) => clampAvatarTransform({ ...p, panY: p.panY + step }));
    }
  }

  async function save() {
    const img = imgRef.current;
    if (!img || !loaded || busy) return;
    setBusy(true);
    setError("");
    try {
      const blob = await exportAvatarBlob(img, transform);
      const file = new File([blob], "avatar.webp", { type: "image/webp" });
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/v1/me/avatar", { method: "POST", body });
      if (!res.ok) {
        setError(isId ? "Gagal mengunggah avatar." : "Failed to upload avatar.");
        notifyError(isId ? "Gagal mengunggah avatar." : "Failed to upload avatar.");
        return;
      }
      const json = (await res.json()) as { data: { avatarUrl: string } };
      notifySuccess(isId ? "Avatar berhasil diperbarui." : "Avatar updated.");
      onSaved?.(json.data.avatarUrl);
      router.refresh();
      onClose();
    } catch {
      setError(isId ? "Gagal menyimpan avatar." : "Failed to save avatar.");
      notifyError(isId ? "Gagal menyimpan avatar." : "Failed to save avatar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkspaceDialog
      ref={dialogRef}
      wide
      busy={busy}
      title={isId ? "Edit Avatar" : "Edit Avatar"}
      description={isId ? "Sesuaikan crop lingkaran, ukuran, rotasi, dan pencahayaan." : "Adjust circular crop, size, rotation, and lighting."}
      onClose={onClose}
      headerAction={
        <button type="button" className={ui.secondary} disabled={busy} onClick={onClose} aria-label={isId ? "Tutup" : "Close"}>
          <Icon name="close" size={16} />
        </button>
      }
    >
      <div className={css.layout}>
        <div className={css.stageWrap}>
          <div className={css.circleFrame}>
            <canvas
              ref={stageRef}
              tabIndex={0}
              className={css.stageCanvas}
              aria-label={isId ? "Area crop avatar lingkaran — geser atau pakai tombol panah" : "Circular avatar crop stage — drag or use arrow keys"}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onWheel={onWheel}
              onKeyDown={onKeyDown}
            />
            <div className={css.circleMask} aria-hidden="true" />
          </div>
          <div className={css.previews}>
            <span>{isId ? "Pratinjau:" : "Preview:"}</span>
            <canvas ref={preview64Ref} className={css.previewCircle} width={64} height={64} />
            <canvas ref={preview32Ref} className={css.previewCircle} width={32} height={32} />
          </div>
        </div>

        <div className={css.controls}>
          <label className={css.controlRow}>
            <span>{isId ? `Zoom / Resize (${Math.round(transform.zoom * 100)}%)` : `Zoom / Resize (${Math.round(transform.zoom * 100)}%)`}</span>
            <input
              type="range"
              min={50}
              max={300}
              step={5}
              value={Math.round(transform.zoom * 100)}
              onChange={(e) => setTransform((p) => clampAvatarTransform({ ...p, zoom: Number(e.target.value) / 100 }))}
            />
          </label>
          <label className={css.controlRow}>
            <span>{isId ? `Rotasi (${transform.rotateDeg}°)` : `Rotate (${transform.rotateDeg}°)`}</span>
            <input
              type="range"
              min={-180}
              max={180}
              step={1}
              value={transform.rotateDeg}
              onChange={(e) => setTransform((p) => clampAvatarTransform({ ...p, rotateDeg: Number(e.target.value) }))}
            />
          </label>
          <div className={css.buttonRow}>
            <button type="button" className={ui.secondary} onClick={() => setTransform((p) => ({ ...p, rotateDeg: normalizeRotation(p.rotateDeg - 90) }))}>
              ↺ -90°
            </button>
            <button type="button" className={ui.secondary} onClick={() => setTransform((p) => ({ ...p, rotateDeg: normalizeRotation(p.rotateDeg + 90) }))}>
              ↻ +90°
            </button>
            <button type="button" className={ui.secondary} aria-pressed={transform.flipX} onClick={() => setTransform((p) => ({ ...p, flipX: !p.flipX }))}>
              {isId ? "Balik H" : "Flip H"}
            </button>
            <button type="button" className={ui.secondary} aria-pressed={transform.flipY} onClick={() => setTransform((p) => ({ ...p, flipY: !p.flipY }))}>
              {isId ? "Balik V" : "Flip V"}
            </button>
            <button type="button" className={ui.secondary} onClick={() => setTransform((p) => clampAvatarTransform({ ...p, zoom: 1, panX: 0, panY: 0 }))}>
              {isId ? "Pas Lingkaran" : "Fit Circle"}
            </button>
          </div>
          <label className={css.controlRow}>
            <span>{isId ? `Kecerahan (${transform.brightness}%)` : `Brightness (${transform.brightness}%)`}</span>
            <input
              type="range"
              min={50}
              max={150}
              value={transform.brightness}
              onChange={(e) => setTransform((p) => clampAvatarTransform({ ...p, brightness: Number(e.target.value) }))}
            />
          </label>
          <label className={css.controlRow}>
            <span>{isId ? `Kontras (${transform.contrast}%)` : `Contrast (${transform.contrast}%)`}</span>
            <input
              type="range"
              min={50}
              max={150}
              value={transform.contrast}
              onChange={(e) => setTransform((p) => clampAvatarTransform({ ...p, contrast: Number(e.target.value) }))}
            />
          </label>
        </div>
      </div>

      {error && <p className={ui.error} role="alert">{error}</p>}

      <div className={css.footer}>
        <button type="button" className={ui.secondary} disabled={busy} onClick={() => setTransform(DEFAULT_AVATAR_TRANSFORM)}>
          {isId ? "Reset Semua" : "Reset All"}
        </button>
        <div className={css.buttonRow}>
          <button type="button" className={ui.secondary} disabled={busy} onClick={onClose}>
            {isId ? "Batal" : "Cancel"}
          </button>
          <button type="button" className={ui.primary} disabled={busy || !loaded} onClick={save}>
            <Icon name="save" size={15} />
            {busy ? (isId ? "Menyimpan..." : "Saving...") : (isId ? "Simpan Avatar" : "Save Avatar")}
          </button>
        </div>
      </div>
    </WorkspaceDialog>
  );
}
