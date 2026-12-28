"use client";

import { FieldCaption } from "@/app/form-fields";
import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import prodCss from "../production.module.css";

const MASK_W = 768;
const MASK_H = 432;

export function InpaintMaskDialog({
  open,
  assetId,
  assetName,
  onClose,
}: {
  open: boolean;
  assetId: string;
  assetName: string;
  onClose: () => void;
}) {
  const isId = useLocale() === "id";
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [brushSize, setBrushSize] = useState(28);
  const [drawing, setDrawing] = useState(false);
  const [hasStroke, setHasStroke] = useState(false);
  const [modelCode, setModelCode] = useState<"image-nano-banana-3" | "image-wan-pro">("image-nano-banana-3");
  const [prompt, setPrompt] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  function clearMask() {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, MASK_W, MASK_H);
    setHasStroke(false);
  }

  function drawAt(e: PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * MASK_W;
    const y = ((e.clientY - rect.top) / rect.height) * MASK_H;
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.beginPath();
    ctx.arc(x, y, brushSize / 2, 0, Math.PI * 2);
    ctx.fill();
    setHasStroke(true);
  }

  async function submitInpaint() {
    const canvas = canvasRef.current;
    if (!canvas || !hasStroke || !prompt.trim() || busy) return;
    setBusy(true);
    try {
      const maskBase64Png = canvas.toDataURL("image/png");
      const res = await fetch(`/api/v1/assets/${encodeURIComponent(assetId)}/inpaint`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          maskBase64Png,
          prompt: prompt.trim(),
          modelCode,
          ...(consent ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal mengirim Mask Inpainting." : "Failed to queue Mask Inpainting.");
        return;
      }
      const modelLabel = modelCode === "image-wan-pro" ? "Wan 2.7 Image Pro" : "Nano Banana 3";
      notifySuccess(
        isId
          ? `Localized Mask Inpainting (${modelLabel}) masuk antrean!`
          : `Localized Mask Inpainting (${modelLabel}) queued!`,
      );
      router.refresh();
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkspaceDialog
      ref={dialogRef}
      size="xl"
      title={`${isId ? "Mask Inpaint Lokal:" : "Localized Mask Inpaint:"} ${assetName}`}
      onClose={onClose}
    >
      <div style={{ display: "grid", gap: 10 }}>
        <small style={{ color: "#8EC4A0" }}>
          {isId
            ? "Usapkan kuas putih HANYA pada area yang ingin diperbaiki/dibersihkan. Area di luar mask tetap utuh (aturan 1-Pass Edit)."
            : "Paint white ONLY over the noisy/unwanted region to replace. Everything outside the mask stays intact (1-Pass Edit rule)."}
        </small>

        <div
          style={{
            position: "relative",
            width: "100%",
            aspectRatio: "16 / 9",
            borderRadius: 8,
            overflow: "hidden",
            background: "#101214",
            border: "1px solid rgba(223, 190, 120, 0.35)",
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/api/v1/assets/${assetId}/content`}
            alt={assetName}
            style={{ width: "100%", height: "100%", objectFit: "contain", pointerEvents: "none", userSelect: "none" }}
          />
          <canvas
            ref={canvasRef}
            width={MASK_W}
            height={MASK_H}
            onPointerDown={(e) => {
              setDrawing(true);
              drawAt(e);
            }}
            onPointerMove={(e) => {
              if (drawing) drawAt(e);
            }}
            onPointerUp={() => setDrawing(false)}
            onPointerLeave={() => setDrawing(false)}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              cursor: "crosshair",
              touchAction: "none",
            }}
          />
        </div>

        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 12.5 }}>
          <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
            <FieldCaption required>Model</FieldCaption>
            <select required value={modelCode} disabled={busy} onChange={(e) => setModelCode(e.target.value as typeof modelCode)}>
              <option value="image-nano-banana-3">
                {isId ? "Nano Banana 3 · Vertex AI (14 cr)" : "Nano Banana 3 · Vertex AI (14 cr)"}
              </option>
              <option value="image-wan-pro">
                {isId ? "Wan 2.7 Image Pro · Alibaba (19 cr)" : "Wan 2.7 Image Pro · Alibaba (19 cr)"}
              </option>
            </select>
          </label>
          <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
            <span>{isId ? "Ukuran Kuas" : "Brush Size"}</span>
            <input type="range" min={10} max={72} value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))} />
          </label>
          <button type="button" className={prodCss.btn} onClick={clearMask}>
            {isId ? "Bersihkan Mask" : "Clear Mask"}
          </button>
        </div>

        <label className="studioField">
          <FieldCaption required>{isId ? "Instruksi perbaikan" : "Inpaint instruction"}</FieldCaption>
          <input required
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          maxLength={1500}
          placeholder={
            isId
              ? "Instruksi perbaikan area mask (mis. hapus objek acak dan cocokkan lantai batu asli)..."
              : "Inpaint instruction for masked area (e.g. remove artifact and match original stone floor)..."
          }
        />
        </label>

        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>{isId ? "Setuju pemrosesan AI eksternal (Vertex AI / Alibaba Model Studio jika live mode aktif)" : "Accept external AI processing (Vertex AI / Alibaba Model Studio when live mode is active)"}</span>
        </label>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className={prodCss.btn} onClick={onClose}>
            {isId ? "Batal" : "Cancel"}
          </button>
          <button
            type="button"
            className={prodCss.primary}
            disabled={!hasStroke || !prompt.trim() || busy}
            onClick={() => void submitInpaint()}
          >
            {busy ? (isId ? "Mengantrekan..." : "Queueing...") : (isId ? "Jalankan Mask Inpaint" : "Run Mask Inpaint")}
          </button>
        </div>
      </div>
    </WorkspaceDialog>
  );
}
