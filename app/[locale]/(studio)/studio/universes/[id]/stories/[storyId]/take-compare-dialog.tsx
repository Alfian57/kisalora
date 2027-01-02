"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import dialogStyles from "@/app/dialog.module.css";
import { FieldCaption } from "@/app/form-fields";
import type { TakeCompareEntry } from "@/app/api/v1/shots/[id]/take-compare/route";

type Props = {
  shotId: string;
  open: boolean;
  onClose: () => void;
};

function computePromptDiff(a: string, b: string): { added: string[]; removed: string[] } {
  const tokA = new Set(a.toLowerCase().split(/\s+/).filter((w) => w.length >= 3));
  const tokB = new Set(b.toLowerCase().split(/\s+/).filter((w) => w.length >= 3));
  const added = [...tokB].filter((w) => !tokA.has(w)).slice(0, 20);
  const removed = [...tokA].filter((w) => !tokB.has(w)).slice(0, 20);
  return { added, removed };
}

export function TakeCompareDialog({ shotId, open, onClose }: Props) {
  const isId = useLocale() === "id";
  const [loadedShotId, setLoadedShotId] = useState<string | null>(null);
  const [takes, setTakes] = useState<TakeCompareEntry[]>([]);
  const [shotTitle, setShotTitle] = useState("");
  const [idA, setIdA] = useState("");
  const [idB, setIdB] = useState("");
  const [wipePct, setWipePct] = useState(50);
  const [viewMode, setViewMode] = useState<"wipe" | "diff">("wipe");
  const [diffSummary, setDiffSummary] = useState<string>("");
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loading = open && loadedShotId !== shotId;

  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch(`/api/v1/shots/${encodeURIComponent(shotId)}/take-compare`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { data?: { shotTitle?: string; takes?: TakeCompareEntry[] } } | null) => {
        if (!active || !json?.data) return;
        const list = json.data.takes ?? [];
        setShotTitle(json.data.shotTitle ?? "");
        setTakes(list);
        if (list.length >= 2) {
          setIdA(list[0]!.assetId);
          setIdB(list[1]!.assetId);
        } else if (list.length === 1) {
          setIdA(list[0]!.assetId);
          setIdB(list[0]!.assetId);
        }
      })
      .finally(() => {
        if (active) setLoadedShotId(shotId);
      });
    return () => {
      active = false;
    };
  }, [open, shotId]);

  const takeA = takes.find((t) => t.assetId === idA);
  const takeB = takes.find((t) => t.assetId === idB);
  const bothImages = takeA?.assetType === "image" && takeB?.assetType === "image";

  // Compute live Canvas2D pixel-diff heatmap between Take A and Take B when in "diff" mode
  useEffect(() => {
    if (!open || viewMode !== "diff" || !bothImages || !takeA || !takeB || !diffCanvasRef.current) return;
    let cancelled = false;
    const loadImg = (url: string) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = url;
      });
    Promise.all([
      loadImg(`/api/v1/assets/${encodeURIComponent(takeA.assetId)}/content`),
      loadImg(`/api/v1/assets/${encodeURIComponent(takeB.assetId)}/content`),
    ])
      .then(([imgA, imgB]) => {
        if (cancelled || !diffCanvasRef.current) return;
        const w = 480;
        const h = Math.max(120, Math.round((imgA.naturalHeight / Math.max(1, imgA.naturalWidth)) * w));
        const canvas = diffCanvasRef.current;
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const tmpA = document.createElement("canvas");
        const tmpB = document.createElement("canvas");
        tmpA.width = tmpB.width = w;
        tmpA.height = tmpB.height = h;
        const ctxA = tmpA.getContext("2d")!;
        const ctxB = tmpB.getContext("2d")!;
        ctxA.drawImage(imgA, 0, 0, w, h);
        ctxB.drawImage(imgB, 0, 0, w, h);

        const dataA = ctxA.getImageData(0, 0, w, h).data;
        const dataB = ctxB.getImageData(0, 0, w, h).data;
        const out = ctx.createImageData(w, h);
        let changedPixels = 0;
        let totalDelta = 0;
        for (let i = 0; i < dataA.length; i += 4) {
          const dr = Math.abs(dataA[i]! - dataB[i]!);
          const dg = Math.abs(dataA[i + 1]! - dataB[i + 1]!);
          const db = Math.abs(dataA[i + 2]! - dataB[i + 2]!);
          const mag = (dr + dg + db) / 3;
          totalDelta += mag;
          if (mag > 8) changedPixels += 1;
          // Forest-dark base for unchanged pixels, antique gold/amber highlight for changed pixels
          out.data[i] = Math.min(255, Math.round(mag * 3.2));
          out.data[i + 1] = Math.min(255, Math.round(mag * 2.1));
          out.data[i + 2] = Math.min(255, Math.round(mag * 0.55));
          out.data[i + 3] = 255;
        }
        ctx.putImageData(out, 0, 0);
        const pct = ((changedPixels / Math.max(1, w * h)) * 100).toFixed(1);
        const mean = (totalDelta / Math.max(1, w * h)).toFixed(1);
        setDiffSummary(
          isId
            ? `${pct}% piksel berubah (rata-rata delta RGB: ${mean}/255)`
            : `${pct}% pixels changed (mean RGB delta: ${mean}/255)`,
        );
      })
      .catch(() => {
        if (!cancelled) setDiffSummary("");
      });
    return () => {
      cancelled = true;
    };
  }, [open, viewMode, bothImages, takeA, takeB, isId]);

  if (!open) return null;

  const promptDiff = takeA?.compiledPrompt && takeB?.compiledPrompt
    ? computePromptDiff(takeA.compiledPrompt, takeB.compiledPrompt)
    : null;

  return (
    <div className={dialogStyles.backdrop} role="dialog" aria-modal="true" aria-label={isId ? "Bandingkan Take A/B" : "A/B Take Compare"}>
      <div className={dialogStyles.card} style={{ maxWidth: 860, width: "95vw" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <strong>
            {isId ? `Bandingkan Take A/B (0 cr) · ${shotTitle}` : `A/B Take Compare & Prompt Diff (0 cr) · ${shotTitle}`}
          </strong>
          <button type="button" onClick={onClose}>{isId ? "Tutup" : "Close"}</button>
        </div>

        {loading ? (
          <p style={{ fontSize: 13 }}>{isId ? "Memuat riwayat take..." : "Loading take lineage..."}</p>
        ) : takes.length < 2 ? (
          <p style={{ fontSize: 13 }}>
            {isId
              ? "Butuh minimal 2 take/varian pada shot ini untuk perbandingan A/B."
              : "Generate or attach at least 2 takes/variants on this shot to compare A/B."}
          </p>
        ) : (
          <div style={{ display: "grid", gap: 12, marginTop: 10 }}>
            <div className={dialogStyles.cols2}>
              <label>
                <FieldCaption>{isId ? "Take A (Kiri)" : "Take A (Left)"}</FieldCaption>
                <select value={idA} onChange={(e) => setIdA(e.target.value)}>
                  {takes.map((t, idx) => (
                    <option key={t.assetId} value={t.assetId}>
                      {`#${idx + 1} [${t.role}] ${t.title}${t.modelCode ? ` · ${t.modelCode}` : ""}`}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <FieldCaption>{isId ? "Take B (Kanan)" : "Take B (Right)"}</FieldCaption>
                <select value={idB} onChange={(e) => setIdB(e.target.value)}>
                  {takes.map((t, idx) => (
                    <option key={t.assetId} value={t.assetId}>
                      {`#${idx + 1} [${t.role}] ${t.title}${t.modelCode ? ` · ${t.modelCode}` : ""}`}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {bothImages && (
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <button type="button" aria-pressed={viewMode === "wipe"} onClick={() => setViewMode("wipe")}>
                  {isId ? "Slider Geser A/B" : "A/B Split Wipe"}
                </button>
                <button type="button" aria-pressed={viewMode === "diff"} onClick={() => setViewMode("diff")}>
                  {isId ? "Heatmap Selisih Piksel" : "Pixel-Diff Heatmap"}
                </button>
                {viewMode === "wipe" && (
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={wipePct}
                    onChange={(e) => setWipePct(Number(e.target.value))}
                    aria-label={isId ? "Posisi geser perbandingan" : "Compare wipe position"}
                    style={{ flex: 1 }}
                  />
                )}
              </div>
            )}

            {bothImages && takeA && takeB && viewMode === "wipe" && (
              <div style={{ position: "relative", width: "100%", borderRadius: 8, overflow: "hidden", border: "1px solid var(--studio-border)" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/v1/assets/${encodeURIComponent(takeB.assetId)}/content`}
                  alt="Take B"
                  style={{ width: "100%", display: "block" }}
                />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/v1/assets/${encodeURIComponent(takeA.assetId)}/content`}
                  alt="Take A"
                  style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    clipPath: `inset(0 ${100 - wipePct}% 0 0)`,
                  }}
                />
                <div
                  style={{
                    position: "absolute",
                    top: 0,
                    bottom: 0,
                    left: `${wipePct}%`,
                    width: 2,
                    background: "#c9a24b",
                    pointerEvents: "none",
                  }}
                />
              </div>
            )}

            {bothImages && viewMode === "diff" && (
              <div style={{ display: "grid", gap: 4 }}>
                <canvas ref={diffCanvasRef} style={{ width: "100%", borderRadius: 8, border: "1px solid var(--studio-border)" }} />
                {diffSummary && <small>{diffSummary}</small>}
              </div>
            )}

            {!bothImages && takeA && takeB && (
              <div className={dialogStyles.cols2}>
                <div>
                  <strong style={{ fontSize: 12 }}>{`A: ${takeA.title}`}</strong>
                  {takeA.assetType === "video" ? (
                    <video controls playsInline style={{ width: "100%", borderRadius: 6 }} src={`/api/v1/assets/${encodeURIComponent(takeA.assetId)}/content`} />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img alt="Take A" style={{ width: "100%", borderRadius: 6 }} src={`/api/v1/assets/${encodeURIComponent(takeA.assetId)}/content`} />
                  )}
                </div>
                <div>
                  <strong style={{ fontSize: 12 }}>{`B: ${takeB.title}`}</strong>
                  {takeB.assetType === "video" ? (
                    <video controls playsInline style={{ width: "100%", borderRadius: 6 }} src={`/api/v1/assets/${encodeURIComponent(takeB.assetId)}/content`} />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img alt="Take B" style={{ width: "100%", borderRadius: 6 }} src={`/api/v1/assets/${encodeURIComponent(takeB.assetId)}/content`} />
                  )}
                </div>
              </div>
            )}

            {takeA && takeB && (
              <div className={dialogStyles.cols2} style={{ fontSize: 12, padding: 8, borderRadius: 6, border: "1px solid var(--studio-border)" }}>
                <div>
                  <strong>{isId ? "Metadata Take A" : "Take A Lineage"}</strong>
                  <p style={{ margin: "4px 0" }}>{`Model: ${takeA.modelCode ?? "-"} · Seed: ${takeA.seed ?? "auto"} · Refs: ${takeA.referenceIds.length}`}</p>
                  <p style={{ margin: "4px 0" }}>{`Dim: ${takeA.width ?? "?"}×${takeA.height ?? "?"}${takeA.durationMs ? ` · ${(takeA.durationMs / 1000).toFixed(1)}s` : ""}`}</p>
                </div>
                <div>
                  <strong>{isId ? "Metadata Take B" : "Take B Lineage"}</strong>
                  <p style={{ margin: "4px 0" }}>{`Model: ${takeB.modelCode ?? "-"} · Seed: ${takeB.seed ?? "auto"} · Refs: ${takeB.referenceIds.length}`}</p>
                  <p style={{ margin: "4px 0" }}>{`Dim: ${takeB.width ?? "?"}×${takeB.height ?? "?"}${takeB.durationMs ? ` · ${(takeB.durationMs / 1000).toFixed(1)}s` : ""}`}</p>
                </div>
              </div>
            )}

            {promptDiff && (promptDiff.added.length > 0 || promptDiff.removed.length > 0) && (
              <div style={{ fontSize: 11.5, padding: 8, borderRadius: 6, border: "1px solid var(--studio-border)" }}>
                <strong>{isId ? "Perbedaan Token Prompt (A → B)" : "Prompt Token Diff (A → B)"}</strong>
                {promptDiff.added.length > 0 && (
                  <p style={{ margin: "4px 0", color: "var(--studio-green)" }}>{`+ ${promptDiff.added.join(", ")}`}</p>
                )}
                {promptDiff.removed.length > 0 && (
                  <p style={{ margin: "4px 0", color: "#b45309" }}>{`- ${promptDiff.removed.join(", ")}`}</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
