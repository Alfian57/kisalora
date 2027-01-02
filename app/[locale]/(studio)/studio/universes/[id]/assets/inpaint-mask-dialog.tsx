"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import dialogStyles from "@/app/dialog.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import prodCss from "../production.module.css";
import css from "./inpaint-mask-dialog.module.css";

const MASK_W = 768;
const MASK_H = 432;

const inpaintModelSchema = z.object({
  code: z.string(),
  displayName: z.string(),
  provider: z.string(),
  credits: z.number(),
  allowedByPlan: z.boolean().optional(),
  capabilities: z.object({
    supportsMaskInpaint: z.boolean().optional(),
  }).passthrough().optional(),
});

const modelsPayloadSchema = z.object({
  data: z.object({
    groups: z.object({
      image: z.array(inpaintModelSchema),
    }),
  }),
});

type InpaintModelOption = z.infer<typeof inpaintModelSchema>;

function providerLabel(provider: string, isId: boolean): string {
  if (provider === "vertex") return "Vertex AI";
  if (provider === "alibaba") return "Alibaba Model Studio";
  if (provider === "nexabot") return "NexaBot";
  if (provider === "elevenlabs") return "ElevenLabs";
  if (provider === "mock") return isId ? "Simulasi" : "Mock";
  return provider;
}

export function InpaintMaskDialog({
  open,
  universeId,
  assetId,
  assetName,
  provider = "mock",
  onClose,
}: {
  open: boolean;
  universeId?: string;
  assetId: string;
  assetName: string;
  provider?: "mock" | "live";
  onClose: () => void;
}) {
  const isId = useLocale() === "id";
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [brushSize, setBrushSize] = useState(28);
  const [drawing, setDrawing] = useState(false);
  const [hasStroke, setHasStroke] = useState(false);
  const [availableModels, setAvailableModels] = useState<InpaintModelOption[]>([]);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [modelCode, setModelCode] = useState<string>("");
  const [prompt, setPrompt] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const url = `/api/v1/ai/models${universeId ? `?universeId=${encodeURIComponent(universeId)}` : ""}`;
    fetch(url, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (!active || !json) return;
        const parsed = modelsPayloadSchema.safeParse(json);
        if (!parsed.success) return;
        const eligible = parsed.data.data.groups.image.filter(
          (m) => m.capabilities?.supportsMaskInpaint === true,
        );
        setAvailableModels(eligible);
        const preferred = eligible.find((m) => m.allowedByPlan !== false) ?? eligible[0];
        setModelCode((prev) => (prev && eligible.some((m) => m.code === prev) ? prev : (preferred?.code ?? "")));
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setModelsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [open, universeId]);

  const selectedModel = availableModels.find((m) => m.code === modelCode);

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
    if (!canvas || !hasStroke || !prompt.trim() || !selectedModel || busy) return;
    if (provider === "live" && !consent) {
      notifyError(isId ? "Setujui pemrosesan AI eksternal terlebih dahulu." : "Accept external AI processing first.");
      return;
    }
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
          modelCode: selectedModel.code,
          ...(provider === "live" && consent ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
        const code = errBody?.error?.code;
        if (code === "INSUFFICIENT_CREDITS") {
          notifyError(isId ? "Kredit tidak mencukupi untuk Mask Inpainting." : "Not enough credits for Mask Inpainting.");
        } else if (code === "PLAN_LIMIT_REACHED") {
          notifyError(isId ? "Paketmu belum mencakup model ini." : "Your current plan does not include this model.");
        } else if (code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED") {
          notifyError(
            isId
              ? "Provider atau model Mask Inpainting ini sedang tidak tersedia."
              : "This Mask Inpainting provider or model is currently unavailable.",
          );
        } else if (code === "PROVIDER_CONSENT_REQUIRED") {
          notifyError(isId ? "Setujui pemrosesan AI eksternal terlebih dahulu." : "Accept external AI processing first.");
        } else {
          notifyError(errBody?.error?.message || (isId ? "Gagal mengirim Mask Inpainting." : "Failed to queue Mask Inpainting."));
        }
        return;
      }
      notifySuccess(
        isId
          ? `Localized Mask Inpainting (${selectedModel.displayName}) masuk antrean!`
          : `Localized Mask Inpainting (${selectedModel.displayName}) queued!`,
      );
      router.refresh();
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <StudioActionDialog
      open={open}
      size="xl"
      busy={busy}
      title={`${isId ? "Mask Inpaint Lokal:" : "Localized Mask Inpaint:"} ${assetName}`}
      onClose={onClose}
    >
      <div className={css.body}>
        <small className={css.hint}>
          {isId
            ? "Usapkan kuas putih HANYA pada area yang ingin diperbaiki/dibersihkan. Area di luar mask tetap utuh (aturan 1-Pass Edit)."
            : "Paint white ONLY over the noisy/unwanted region to replace. Everything outside the mask stays intact (1-Pass Edit rule)."}
        </small>

        <div className={css.stage}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/api/v1/assets/${assetId}/content`}
            alt={assetName}
            className={css.previewImg}
          />
          <canvas
            ref={canvasRef}
            width={MASK_W}
            height={MASK_H}
            className={css.canvas}
            onPointerDown={(e) => {
              setDrawing(true);
              drawAt(e);
            }}
            onPointerMove={(e) => {
              if (drawing) drawAt(e);
            }}
            onPointerUp={() => setDrawing(false)}
            onPointerLeave={() => setDrawing(false)}
          />
        </div>

        <div className={css.controls}>
          <label className={css.controlGroup}>
            <FieldCaption required>Model</FieldCaption>
            <select
              required
              value={modelCode}
              disabled={busy || !modelsLoaded || availableModels.length === 0}
              onChange={(e) => setModelCode(e.target.value)}
            >
              {!modelsLoaded && (
                <option value="">{isId ? "Memuat model..." : "Loading models..."}</option>
              )}
              {modelsLoaded && availableModels.length === 0 && (
                <option value="">{isId ? "Tidak ada model Mask Inpaint aktif" : "No active Mask Inpaint models"}</option>
              )}
              {availableModels.map((model) => (
                <option key={model.code} value={model.code} disabled={model.allowedByPlan === false}>
                  {`${model.displayName} · ${providerLabel(model.provider, isId)} (${model.credits} cr)${model.allowedByPlan === false ? (isId ? " · Upgrade" : " · Upgrade") : ""}`}
                </option>
              ))}
            </select>
          </label>
          <label className={css.controlGroup}>
            <span>{isId ? "Ukuran Kuas" : "Brush Size"}</span>
            <input type="range" min={10} max={72} value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))} />
          </label>
          <button type="button" className={prodCss.btn} onClick={clearMask}>
            {isId ? "Bersihkan Mask" : "Clear Mask"}
          </button>
        </div>

        {modelsLoaded && availableModels.length === 0 && (
          <p role="status" className={css.hint}>
            {isId
              ? "Mask Inpainting sedang tidak tersedia karena semua provider gambar yang mendukungnya dinonaktifkan."
              : "Mask Inpainting is currently unavailable because all supporting image providers are disabled."}
          </p>
        )}

        <label className="studioField">
          <FieldCaption required>{isId ? "Instruksi perbaikan" : "Inpaint instruction"}</FieldCaption>
          <input
            required
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            maxLength={1500}
            disabled={busy || !selectedModel}
            placeholder={
              isId
                ? "Instruksi perbaikan area mask (mis. hapus objek acak dan cocokkan lantai batu asli)..."
                : "Inpaint instruction for masked area (e.g. remove artifact and match original stone floor)..."
            }
          />
        </label>

        {provider === "live" && selectedModel && (
          <label className={css.consentRow}>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>
              {isId
                ? `Setuju pemrosesan AI eksternal (${providerLabel(selectedModel.provider, isId)})`
                : `Accept external AI processing (${providerLabel(selectedModel.provider, isId)})`}
            </span>
          </label>
        )}

        <div className={dialogStyles.actions}>
          <button type="button" className={prodCss.btn} onClick={onClose}>
            {isId ? "Batal" : "Cancel"}
          </button>
          <button
            type="button"
            className={prodCss.primary}
            disabled={!hasStroke || !prompt.trim() || !selectedModel || selectedModel.allowedByPlan === false || (provider === "live" && !consent) || busy}
            onClick={() => void submitInpaint()}
          >
            {busy ? (isId ? "Mengantrekan..." : "Queueing...") : (isId ? "Jalankan Mask Inpaint" : "Run Mask Inpaint")}
          </button>
        </div>
      </div>
    </StudioActionDialog>
  );
}
