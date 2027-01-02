"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useState } from "react";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import dialogStyles from "@/app/dialog.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import prodCss from "../production.module.css";

type CropFaceMode = "crop" | "facePatch" | "outpaint";

export function CropAndFacePatchDialog({
  open,
  mode,
  assetId,
  assetName,
  shotId,
  faceReferences = [],
  initialFaceBox2d,
  provider = "mock",
  onClose,
}: {
  open: boolean;
  mode: CropFaceMode;
  assetId: string;
  assetName: string;
  shotId?: string;
  faceReferences?: Array<{ id: string; title: string }>;
  /** Optional Gemini Vision 0-1000 normalized [yMin, xMin, yMax, xMax] */
  initialFaceBox2d?: [number, number, number, number] | null;
  provider?: "mock" | "live";
  onClose: () => void;
}) {
  const isId = useLocale() === "id";
  const router = useRouter();
  const [imgDims, setImgDims] = useState<{ w: number; h: number }>({ w: 1280, h: 720 });
  const [busy, setBusy] = useState(false);
  const [activeMode, setActiveMode] = useState<CropFaceMode>(mode);
  const [outpaintAspect, setOutpaintAspect] = useState<"9:16" | "16:9" | "1:1" | "4:5">("9:16");
  const [outpaintPrompt, setOutpaintPrompt] = useState("");

  // Normalized [0..1] crop state (defaults to centered 16:9 telephoto punch-in)
  const [cropLeft, setCropLeft] = useState(0.2);
  const [cropTop, setCropTop] = useState(0.15);
  const [cropWidth, setCropWidth] = useState(0.6);
  const [lock16x9, setLock16x9] = useState(true);
  const [cropHeight, setCropHeight] = useState(0.6);

  // Face-Detailer square box state (derived from initialFaceBox2d if provided)
  const initX = initialFaceBox2d ? Math.max(0, Math.min(0.8, initialFaceBox2d[1] / 1000)) : 0.35;
  const initY = initialFaceBox2d ? Math.max(0, Math.min(0.8, initialFaceBox2d[0] / 1000)) : 0.1;
  const initSizeNorm = initialFaceBox2d
    ? Math.max(0.12, Math.min(0.65, Math.max(initialFaceBox2d[3] - initialFaceBox2d[1], initialFaceBox2d[2] - initialFaceBox2d[0]) / 1000 * 1.25))
    : 0.28;
  const [faceX, setFaceX] = useState(initX);
  const [faceY, setFaceY] = useState(initY);
  const [faceSizeNorm, setFaceSizeNorm] = useState(initSizeNorm);
  const [faceRefId, setFaceRefId] = useState(faceReferences[0]?.id ?? "");
  const [facePrompt, setFacePrompt] = useState("");
  const [consent, setConsent] = useState(false);

  const effectiveCropHeight = lock16x9 ? cropWidth : cropHeight;

  async function submitCrop() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/assets/${encodeURIComponent(assetId)}/crop`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          left: Math.max(0, Math.min(0.95, cropLeft)),
          top: Math.max(0, Math.min(0.95, cropTop)),
          width: Math.max(0.05, Math.min(1 - cropLeft, cropWidth)),
          height: Math.max(0.05, Math.min(1 - cropTop, effectiveCropHeight)),
          normalized: true,
          ...(lock16x9 ? { outputWidth: 1280, outputHeight: 720 } : {}),
          ...(shotId ? { attachToShotId: shotId } : {}),
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal memotong gambar." : "Failed to crop image.");
        return;
      }
      notifySuccess(
        isId
          ? "Telephoto Punch-In Crop tersimpan (0 kredit)!"
          : "Telephoto Punch-In Crop saved (0 credits)!",
      );
      router.refresh();
      onClose();
    } finally {
      setBusy(false);
    }
  }

  async function submitFacePatch() {
    if (busy || !faceRefId) return;
    if (provider === "live" && !consent) {
      notifyError(isId ? "Setujui pemrosesan AI eksternal terlebih dahulu." : "Accept external AI processing first.");
      return;
    }
    setBusy(true);
    try {
      const minDim = Math.min(imgDims.w, imgDims.h);
      const sizePx = Math.max(64, Math.round(faceSizeNorm * minDim));
      const xPx = Math.max(0, Math.min(imgDims.w - sizePx, Math.round(faceX * imgDims.w)));
      const yPx = Math.max(0, Math.min(imgDims.h - sizePx, Math.round(faceY * imgDims.h)));

      const res = await fetch(`/api/v1/assets/${encodeURIComponent(assetId)}/face-patch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          box: { x: xPx, y: yPx, size: sizePx },
          faceReferenceAssetId: faceRefId,
          ...(facePrompt.trim() ? { prompt: facePrompt.trim() } : {}),
          ...(shotId ? { shotId } : {}),
          ...(provider === "live" && consent ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        notifyError(
          body?.error?.code === "INSUFFICIENT_CREDITS"
            ? (isId ? "Kredit tidak mencukupi." : "Insufficient credits.")
            : (isId ? "Gagal mengirim Face-Detailer Patch." : "Failed to queue Face-Detailer Patch."),
        );
        return;
      }
      notifySuccess(
        isId
          ? "Zero-Drift Face-Detailer Patch masuk antrean — latar belakang tetap 100% utuh!"
          : "Zero-Drift Face-Detailer Patch queued — background stays 100% untouched!",
      );
      router.refresh();
      onClose();
    } finally {
      setBusy(false);
    }
  }

  async function submitOutpaint() {
    if (busy) return;
    if (provider === "live" && !consent) {
      notifyError(isId ? "Setujui pemrosesan AI eksternal terlebih dahulu." : "Accept external AI processing first.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/assets/${encodeURIComponent(assetId)}/outpaint`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          targetAspect: outpaintAspect,
          ...(outpaintPrompt.trim() ? { prompt: outpaintPrompt.trim() } : {}),
          ...(shotId ? { shotId } : {}),
          ...(provider === "live" && consent ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal mengantrekan AI Outpaint." : "Failed to queue AI Outpaint.");
        return;
      }
      notifySuccess(
        isId
          ? `Zero-Drift AI Outpaint (${outpaintAspect}) masuk antrean — area gambar asli tetap 100% utuh!`
          : `Zero-Drift AI Outpaint (${outpaintAspect}) queued — original center pixels stay 100% untouched!`,
      );
      router.refresh();
      onClose();
    } finally {
      setBusy(false);
    }
  }

  const boxStyle = activeMode === "crop"
    ? {
        left: `${Math.min(95, cropLeft * 100)}%`,
        top: `${Math.min(95, cropTop * 100)}%`,
        width: `${Math.min(100 - cropLeft * 100, cropWidth * 100)}%`,
        height: `${Math.min(100 - cropTop * 100, effectiveCropHeight * 100)}%`,
      }
    : {
        left: `${Math.min(90, faceX * 100)}%`,
        top: `${Math.min(90, faceY * 100)}%`,
        width: `${Math.min(100 - faceX * 100, (faceSizeNorm * Math.min(imgDims.w, imgDims.h) / Math.max(1, imgDims.w)) * 100)}%`,
        height: `${Math.min(100 - faceY * 100, (faceSizeNorm * Math.min(imgDims.w, imgDims.h) / Math.max(1, imgDims.h)) * 100)}%`,
      };

  return (
    <StudioActionDialog
      open={open}
      size="xl"
      busy={busy}
      title={
        activeMode === "crop"
          ? `${isId ? "Telephoto Punch-In Crop (0 cr):" : "Telephoto Punch-In Crop (0 cr):"} ${assetName}`
          : activeMode === "outpaint"
            ? `${isId ? "AI Outpaint 16:9 ↔ 9:16 (Zero-Drift):" : "AI Outpaint 16:9 ↔ 9:16 (Zero-Drift):"} ${assetName}`
            : `${isId ? "Kunci Wajah Zero-Drift Patch:" : "Lock Face Identity (Zero-Drift Patch):"} ${assetName}`
      }
      onClose={onClose}
    >
      <div style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button type="button" className={activeMode === "crop" ? prodCss.primary : prodCss.tab} onClick={() => setActiveMode("crop")}>
            {isId ? "Telephoto Crop (0 cr)" : "Telephoto Crop (0 cr)"}
          </button>
          <button type="button" className={activeMode === "facePatch" ? prodCss.primary : prodCss.tab} onClick={() => setActiveMode("facePatch")}>
            {isId ? "Face-Detailer Patch" : "Face-Detailer Patch"}
          </button>
          <button type="button" className={activeMode === "outpaint" ? prodCss.primary : prodCss.tab} onClick={() => setActiveMode("outpaint")}>
            {isId ? "AI Outpaint (16:9 ↔ 9:16)" : "AI Outpaint (16:9 ↔ 9:16)"}
          </button>
        </div>
        <div style={{ position: "relative", width: "100%", borderRadius: 10, overflow: "hidden", border: "1px solid var(--border)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/api/v1/assets/${assetId}/content`}
            alt={assetName}
            style={{ display: "block", width: "100%", height: "auto" }}
            onLoad={(e) => {
              const el = e.currentTarget;
              if (el.naturalWidth && el.naturalHeight) {
                setImgDims({ w: el.naturalWidth, h: el.naturalHeight });
              }
            }}
          />
          {activeMode !== "outpaint" && (
            <div
              style={{
                position: "absolute",
                ...boxStyle,
                border: "2px solid #d6b56e",
                boxShadow: "0 0 0 9999px rgba(8, 16, 12, 0.45)",
                borderRadius: activeMode === "facePatch" ? "50%" : 4,
                pointerEvents: "none",
              }}
            />
          )}
        </div>

        {activeMode === "crop" ? (
          <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
            <label>
              <FieldCaption>{isId ? `Kiri (${Math.round(cropLeft * 100)}%)` : `Left (${Math.round(cropLeft * 100)}%)`}</FieldCaption>
              <input type="range" min={0} max={85} value={Math.round(cropLeft * 100)} onChange={(e) => setCropLeft(Number(e.target.value) / 100)} />
            </label>
            <label>
              <FieldCaption>{isId ? `Atas (${Math.round(cropTop * 100)}%)` : `Top (${Math.round(cropTop * 100)}%)`}</FieldCaption>
              <input type="range" min={0} max={85} value={Math.round(cropTop * 100)} onChange={(e) => setCropTop(Number(e.target.value) / 100)} />
            </label>
            <label>
              <FieldCaption>{isId ? `Zoom / Lebar (${Math.round(cropWidth * 100)}%)` : `Zoom / Width (${Math.round(cropWidth * 100)}%)`}</FieldCaption>
              <input type="range" min={15} max={100} value={Math.round(cropWidth * 100)} onChange={(e) => setCropWidth(Number(e.target.value) / 100)} />
            </label>
            {!lock16x9 && (
              <label>
                <FieldCaption>{isId ? `Tinggi (${Math.round(cropHeight * 100)}%)` : `Height (${Math.round(cropHeight * 100)}%)`}</FieldCaption>
                <input type="range" min={15} max={100} value={Math.round(cropHeight * 100)} onChange={(e) => setCropHeight(Number(e.target.value) / 100)} />
              </label>
            )}
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
              <input type="checkbox" checked={lock16x9} onChange={(e) => setLock16x9(e.target.checked)} />
              <span>{isId ? "Kunci 16:9 (1280×720 Lanczos3)" : "Lock 16:9 (1280×720 Lanczos3)"}</span>
            </label>
          </div>
        ) : activeMode === "outpaint" ? (
          <div style={{ display: "grid", gap: 8 }}>
            <label>
              <FieldCaption required>{isId ? "Rasio Aspek Tujuan" : "Target Aspect Ratio"}</FieldCaption>
              <select value={outpaintAspect} disabled={busy} onChange={(e) => setOutpaintAspect(e.target.value as "9:16" | "16:9" | "1:1" | "4:5")}>
                <option value="9:16">{isId ? "9:16 Vertikal (Reels / TikTok / Shorts)" : "9:16 Vertical (Reels / TikTok / Shorts)"}</option>
                <option value="16:9">{isId ? "16:9 Sinema (Landscape)" : "16:9 Cinema (Landscape)"}</option>
                <option value="4:5">{isId ? "4:5 Feed Sosial" : "4:5 Social Feed"}</option>
                <option value="1:1">{isId ? "1:1 Persegi" : "1:1 Square"}</option>
              </select>
            </label>
            <label>
              <FieldCaption>{isId ? "Arahan Area Perluasan (opsional)" : "Extended Margin Direction (optional)"}</FieldCaption>
              <input
                value={outpaintPrompt}
                maxLength={480}
                disabled={busy}
                onChange={(e) => setOutpaintPrompt(e.target.value)}
                placeholder={isId ? "mis. lanjutkan langit mendung di atas dan lantai batu basah di bawah" : "e.g. continue overcast sky overhead and wet stone floor below"}
              />
            </label>
            {provider === "live" && (
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>{isId ? "Setuju pemrosesan AI eksternal untuk Outpainting" : "Accept external AI processing for Outpainting"}</span>
              </label>
            )}
          </div>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
              <label>
                <FieldCaption>{isId ? `Posisi X (${Math.round(faceX * 100)}%)` : `Center X (${Math.round(faceX * 100)}%)`}</FieldCaption>
                <input type="range" min={0} max={85} value={Math.round(faceX * 100)} onChange={(e) => setFaceX(Number(e.target.value) / 100)} />
              </label>
              <label>
                <FieldCaption>{isId ? `Posisi Y (${Math.round(faceY * 100)}%)` : `Center Y (${Math.round(faceY * 100)}%)`}</FieldCaption>
                <input type="range" min={0} max={85} value={Math.round(faceY * 100)} onChange={(e) => setFaceY(Number(e.target.value) / 100)} />
              </label>
              <label>
                <FieldCaption>{isId ? `Ukuran Patch (${Math.round(faceSizeNorm * 100)}%)` : `Patch Size (${Math.round(faceSizeNorm * 100)}%)`}</FieldCaption>
                <input type="range" min={12} max={65} value={Math.round(faceSizeNorm * 100)} onChange={(e) => setFaceSizeNorm(Number(e.target.value) / 100)} />
              </label>
            </div>
            <label>
              <FieldCaption required>{isId ? "Referensi Wajah (Face-Only / Master Sheet)" : "Face Identity Reference (Face-Only / Master Sheet)"}</FieldCaption>
              <select required value={faceRefId} disabled={busy} onChange={(e) => setFaceRefId(e.target.value)}>
                <option value="">{isId ? "Pilih referensi wajah..." : "Select face reference..."}</option>
                {faceReferences.map((ref) => (
                  <option key={ref.id} value={ref.id}>{ref.title}</option>
                ))}
              </select>
            </label>
            <label>
              <FieldCaption>{isId ? "Catatan Ekspresi (opsional)" : "Expression Note (optional)"}</FieldCaption>
              <input
                value={facePrompt}
                maxLength={500}
                disabled={busy}
                onChange={(e) => setFacePrompt(e.target.value)}
                placeholder={isId ? "mis. tatapan fokus, bibir tertutup tenang" : "e.g. focused gaze, calm expression"}
              />
            </label>
            {provider === "live" && (
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>{isId ? "Setuju pemrosesan AI eksternal untuk Face-Detailer Patch" : "Accept external AI processing for Face-Detailer Patch"}</span>
              </label>
            )}
          </div>
        )}

        <div className={dialogStyles.actions}>
          <button type="button" className={prodCss.btn} disabled={busy} onClick={onClose}>
            {isId ? "Batal" : "Cancel"}
          </button>
          {activeMode === "crop" ? (
            <button type="button" className={prodCss.primary} disabled={busy} onClick={() => void submitCrop()}>
              {busy ? (isId ? "Memotong..." : "Cropping...") : (isId ? "Simpan Telephoto Crop (0 cr)" : "Save Telephoto Crop (0 cr)")}
            </button>
          ) : activeMode === "outpaint" ? (
            <button
              type="button"
              className={prodCss.primary}
              disabled={busy || (provider === "live" && !consent)}
              onClick={() => void submitOutpaint()}
            >
              {busy ? (isId ? "Mengantrekan..." : "Queueing...") : (isId ? `Outpaint ke ${outpaintAspect} (Zero-Drift)` : `Outpaint to ${outpaintAspect} (Zero-Drift)`)}
            </button>
          ) : (
            <button
              type="button"
              className={prodCss.primary}
              disabled={busy || !faceRefId || (provider === "live" && !consent)}
              onClick={() => void submitFacePatch()}
            >
              {busy ? (isId ? "Mengantrekan..." : "Queueing...") : (isId ? "Kunci Wajah (Zero-Drift)" : "Lock Face Identity (Zero-Drift)")}
            </button>
          )}
        </div>
      </div>
    </StudioActionDialog>
  );
}
