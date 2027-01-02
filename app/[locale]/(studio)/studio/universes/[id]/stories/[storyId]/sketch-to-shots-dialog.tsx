"use client";

import { FieldCaption } from "@/app/form-fields";
import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useState, type ChangeEvent } from "react";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { TranslatedSketchShot } from "@/modules/generation/casting-funnel";
import css from "../../production.module.css";
import toolCss from "./storyboard-tools.module.css";

export function SketchToShotsDialog({
  open,
  storyId,
  sceneId,
  onClose,
}: {
  open: boolean;
  storyId: string;
  sceneId?: string;
  onClose: () => void;
}) {
  const isId = useLocale() === "id";
  const router = useRouter();

  const [sketchDataUrl, setSketchDataUrl] = useState("");
  const [sceneNotes, setSceneNotes] = useState("");
  const [spatialAnchor, setSpatialAnchor] = useState("");
  const [desiredShotCount, setDesiredShotCount] = useState(3);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [addingIdx, setAddingIdx] = useState<number | null>(null);
  const [result, setResult] = useState<{
    mode: string;
    summary: string;
    suggestedShots: TranslatedSketchShot[];
  } | null>(null);

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      notifyError(isId ? "Ukuran sketsa maksimal 5 MB." : "Maximum sketch file size is 5 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setSketchDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function translateSketch() {
    if (!sketchDataUrl || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(storyId)}/sketch-to-shots`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sketchDataUrl,
          ...(sceneNotes.trim() ? { sceneNotes: sceneNotes.trim() } : {}),
          ...(spatialAnchor.trim() ? { spatialAnchor: spatialAnchor.trim() } : {}),
          desiredShotCount,
          ...(consent ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = body?.error?.code;
        notifyError(
          code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? (isId ? "Provider Vision AI sedang dinonaktifkan sementara." : "Vision AI providers are temporarily unavailable.")
            : (isId ? "Gagal menerjemahkan sketsa." : "Failed to translate sketch."),
        );
        return;
      }
      const json = (await res.json()) as {
        data?: { mode: string; summary: string; suggestedShots: TranslatedSketchShot[] };
      };
      if (json.data) setResult(json.data);
    } finally {
      setBusy(false);
    }
  }

  async function addShotToScene(shot: TranslatedSketchShot, idx: number) {
    if (!sceneId || addingIdx !== null) return;
    setAddingIdx(idx);
    try {
      const res = await fetch(`/api/v1/scenes/${encodeURIComponent(sceneId)}/shots`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: shot.title,
          action: shot.action,
          camera: `${shot.framing}, ${shot.cameraAngle}, ${shot.cameraMovement}`.slice(0, 160),
          durationMs: shot.durationMs,
          production: {
            status: "draft",
            framing: shot.framing,
            movement: shot.cameraMovement,
            blocking: shot.blocking,
            ...(shot.microBeats ? { microBeats: shot.microBeats } : {}),
          },
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menambahkan shot ke adegan." : "Failed to add shot to scene.");
        return;
      }
      notifySuccess(isId ? `Shot "${shot.title}" ditambahkan!` : `Shot "${shot.title}" added!`);
      router.refresh();
    } finally {
      setAddingIdx(null);
    }
  }

  return (
    <StudioActionDialog
      open={open}
      size="xl"
      title={isId ? "Sketsa Storyboard ke Shot List" : "Storyboard Sketch to Shot List"}
      onClose={onClose}
    >
      <div className={toolCss.gridMed}>
        <small className={toolCss.sketchHint}>
          {isId
            ? "Unggah sketsa tangan kasar. Vision LLM mengubah panah & komposisi menjadi prompt blocking terstruktur — sketsa mentah tidak pernah dikirim ke model video."
            : "Upload a rough hand-drawn sketch. Vision LLM converts arrows & staging into structured camera/blocking specs — raw sketches are never sent to video models."}
        </small>

        <label className="studioField">
          <FieldCaption required>{isId ? "Sketsa storyboard" : "Storyboard sketch"}</FieldCaption>
          <input required type="file" accept="image/png,image/jpeg,image/webp" onChange={handleFileChange} />
        </label>
        <div className={toolCss.sketchFields}>
          <label className="studioField">
            <FieldCaption>{isId ? "Jangkar spasial" : "Spatial anchor"}</FieldCaption>
            <input
              value={spatialAnchor}
              onChange={(e) => setSpatialAnchor(e.target.value)}
              placeholder={isId ? "mis. Di depan gerbang..." : "e.g. In front of the gate..."}
            />
          </label>
          <label className="studioField">
            <FieldCaption>{isId ? "Catatan adegan" : "Scene notes"}</FieldCaption>
            <input
              value={sceneNotes}
              onChange={(e) => setSceneNotes(e.target.value)}
              placeholder={isId ? "Catatan adegan singkat..." : "Brief scene notes..."}
            />
          </label>
          <label className="studioField">
            <FieldCaption required>{isId ? "Jumlah shot" : "Shot count"}</FieldCaption>
            <select required value={desiredShotCount} onChange={(e) => setDesiredShotCount(Number(e.target.value))}>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>{`${n} ${isId ? "shot" : "shots"}`}</option>
              ))}
            </select>
          </label>
        </div>

        <label className={toolCss.checkLabel}>
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>{isId ? "Izinkan Vision AI menganalisis sketsa ini (jika mode live aktif)" : "Allow Vision AI analysis (when live mode is enabled)"}</span>
        </label>

        <div>
          <button type="button" className={css.primary} disabled={!sketchDataUrl || busy} onClick={() => void translateSketch()}>
            {busy ? (isId ? "Menerjemahkan..." : "Translating...") : (isId ? "Terjemahkan ke Shot List" : "Translate to Shot List")}
          </button>
        </div>

        {result && (
          <div className={toolCss.gridTight}>
            <small className={toolCss.sketchSummary}>{`${result.summary} (${result.mode})`}</small>
            {result.suggestedShots.map((shot, idx) => (
              <article key={`${shot.title}-${idx}`} className={toolCss.sketchShotCard}>
                <div className={toolCss.sketchShotHead}>
                  <strong>{`${idx + 1}. ${shot.title} (${shot.durationMs / 1000}s)`}</strong>
                  {sceneId && (
                    <button
                      type="button"
                      className={css.btn}
                      disabled={addingIdx !== null}
                      onClick={() => void addShotToScene(shot, idx)}
                    >
                      {addingIdx === idx ? (isId ? "Menambahkan..." : "Adding...") : (isId ? "+ Tambah ke Adegan" : "+ Add to Scene")}
                    </button>
                  )}
                </div>
                <div>{shot.action}</div>
                <small className={toolCss.sketchShotMeta}>{`${shot.framing} · ${shot.cameraAngle} · ${shot.cameraMovement}`}</small>
                {shot.blocking && <small className={toolCss.sketchShotBlocking}>{`${isId ? "Blocking:" : "Blocking:"} ${shot.blocking}`}</small>}
              </article>
            ))}
          </div>
        )}
      </div>
    </StudioActionDialog>
  );
}
