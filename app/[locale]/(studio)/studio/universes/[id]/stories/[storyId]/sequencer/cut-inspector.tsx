"use client";

import { useLocale } from "next-intl";
import { useState } from "react";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { Clip, Composition } from "@/modules/timeline/composition";
import type { CutBoundaryMetrics, NeighborCutInspection } from "@/modules/timeline/cut-inspect";
import styles from "./editor.module.css";
import toolCss from "./sequencer-tools.module.css";

type Props = {
  storyId: string;
  revision: number;
  activeClip?: Clip;
  flush: () => Promise<unknown>;
  onTimelineUpdated: (next: { revision: number; composition: Composition }) => void;
};

function BoundaryBadges({ metrics, isId }: { metrics: CutBoundaryMetrics; isId: boolean }) {
  const colorLabel = isId ? "Warna" : "Palette";
  const lightLabel = isId ? "Cahaya" : "Lighting";
  return (
    <div style={{ display: "grid", gap: 4, fontSize: 11 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {metrics.paletteScore !== null && (
          <span
            style={{
              padding: "2px 6px",
              borderRadius: 4,
              border: "1px solid var(--studio-border)",
              color: metrics.colorDriftWarning ? "#b45309" : "var(--studio-green)",
              fontWeight: 600,
            }}
          >
            {`${colorLabel}: ${metrics.paletteScore}/100`}
          </span>
        )}
        {metrics.lightingScore !== null && (
          <span
            style={{
              padding: "2px 6px",
              borderRadius: 4,
              border: "1px solid var(--studio-border)",
              color: metrics.lightingJumpWarning ? "#b45309" : "var(--studio-green)",
              fontWeight: 600,
            }}
          >
            {`${lightLabel}: ${metrics.lightingScore}/100`}
          </span>
        )}
        {metrics.axisLineCrossed && (
          <span
            style={{
              padding: "2px 6px",
              borderRadius: 4,
              border: "1px solid #b45309",
              color: "#b45309",
              fontWeight: 700,
            }}
          >
            {isId ? "180° Axis Terbalik" : "180° Axis Crossed"}
          </span>
        )}
      </div>
      {metrics.notes.map((note, idx) => (
        <span key={idx} style={{ color: "var(--studio-muted)", fontSize: 11 }}>{note}</span>
      ))}
    </div>
  );
}

export function CutInspector({ storyId, revision, activeClip, flush, onTimelineUpdated }: Props) {
  const isId = useLocale() === "id";
  const [busy, setBusy] = useState<"" | "inspect" | "match">("");
  const [result, setResult] = useState<NeighborCutInspection | null>(null);

  const canInspect = Boolean(activeClip && activeClip.trackId === "V1" && activeClip.assetId);

  async function inspect() {
    if (!activeClip || busy) return;
    setBusy("inspect");
    try {
      await flush();
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(storyId)}/timeline/cut-inspect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clipId: activeClip.id }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal memeriksa batas potongan klip." : "Failed to inspect neighbor cut boundaries.");
        return;
      }
      const json = (await res.json()) as { data?: NeighborCutInspection };
      if (json.data) {
        setResult(json.data);
      }
    } finally {
      setBusy("");
    }
  }

  async function matchToPrevious() {
    if (!result?.prev || !activeClip || busy) return;
    setBusy("match");
    try {
      await flush();
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(storyId)}/timeline/color-match`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision,
          mode: "match_reference",
          referenceClipId: result.prev.clipId,
          targetClipIds: [activeClip.id],
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menyamakan warna ke klip sebelumnya." : "Failed to match color to previous clip.");
        return;
      }
      const json = (await res.json()) as { data?: { revision: number; composition: Composition } };
      if (json.data) {
        onTimelineUpdated({ revision: json.data.revision, composition: json.data.composition });
        notifySuccess(
          isId
            ? "Warna klip aktif diselaraskan ke klip sebelumnya (0 cr)!"
            : "Active clip color matched to previous clip (0 cr)!",
        );
      }
    } finally {
      setBusy("");
    }
  }

  if (!canInspect) return null;

  return (
    <div className={toolCss.sectionDivider}>
      <strong className={toolCss.headingGreen}>
        {isId ? "Inspektor Potongan Tetangga (0 cr)" : "Side-by-Side Cut Inspector (0 cr)"}
      </strong>
      <button type="button" disabled={Boolean(busy)} onClick={() => void inspect()}>
        {busy === "inspect"
          ? (isId ? "Memeriksa Frame Batas..." : "Inspecting Cut Frames...")
          : (isId ? "Bandingkan Klip Sebelum & Sesudah (0 cr)" : "Inspect Neighbor Cuts (0 cr)")}
      </button>

      {result && result.activeClipId === activeClip?.id && (
        <div style={{ display: "grid", gap: 8, marginTop: 4 }}>
          {result.prev && result.boundaryBefore && (
            <div style={{ display: "grid", gap: 4, padding: 6, borderRadius: 6, border: "1px solid var(--studio-border)" }}>
              <strong style={{ fontSize: 11 }}>
                {isId ? "Potongan Masuk (Akhir N-1 → Awal N)" : "Incoming Cut (End N-1 → Start N)"}
              </strong>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
                <figure style={{ margin: 0 }}>
                  {result.prev.thumbnailDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={result.prev.thumbnailDataUrl} alt="Prev end" style={{ width: "100%", borderRadius: 4, display: "block" }} />
                  ) : (
                    <div style={{ height: 54, background: "#111", borderRadius: 4 }} />
                  )}
                  <figcaption style={{ fontSize: 10, color: "var(--studio-muted)" }}>
                    {result.prev.shotTitle ?? (isId ? "Klip Sebelum" : "Prev Clip")}
                  </figcaption>
                </figure>
                <figure style={{ margin: 0 }}>
                  {result.currentFirst.thumbnailDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={result.currentFirst.thumbnailDataUrl} alt="Active start" style={{ width: "100%", borderRadius: 4, display: "block" }} />
                  ) : (
                    <div style={{ height: 54, background: "#111", borderRadius: 4 }} />
                  )}
                  <figcaption style={{ fontSize: 10, color: "var(--studio-muted)" }}>
                    {result.currentFirst.shotTitle ?? (isId ? "Klip Aktif" : "Active Clip")}
                  </figcaption>
                </figure>
              </div>
              <BoundaryBadges metrics={result.boundaryBefore} isId={isId} />
              <button
                type="button"
                className={styles.primary}
                disabled={Boolean(busy)}
                onClick={() => void matchToPrevious()}
              >
                {busy === "match"
                  ? (isId ? "Menyelaraskan..." : "Matching...")
                  : (isId ? "Samakan Warna ke Klip Sebelumnya (0 cr)" : "Match Color to Previous Clip (0 cr)")}
              </button>
            </div>
          )}

          {result.next && result.boundaryAfter && (
            <div style={{ display: "grid", gap: 4, padding: 6, borderRadius: 6, border: "1px solid var(--studio-border)" }}>
              <strong style={{ fontSize: 11 }}>
                {isId ? "Potongan Keluar (Akhir N → Awal N+1)" : "Outgoing Cut (End N → Start N+1)"}
              </strong>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
                <figure style={{ margin: 0 }}>
                  {result.currentLast.thumbnailDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={result.currentLast.thumbnailDataUrl} alt="Active end" style={{ width: "100%", borderRadius: 4, display: "block" }} />
                  ) : (
                    <div style={{ height: 54, background: "#111", borderRadius: 4 }} />
                  )}
                  <figcaption style={{ fontSize: 10, color: "var(--studio-muted)" }}>
                    {result.currentLast.shotTitle ?? (isId ? "Akhir Aktif" : "Active End")}
                  </figcaption>
                </figure>
                <figure style={{ margin: 0 }}>
                  {result.next.thumbnailDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={result.next.thumbnailDataUrl} alt="Next start" style={{ width: "100%", borderRadius: 4, display: "block" }} />
                  ) : (
                    <div style={{ height: 54, background: "#111", borderRadius: 4 }} />
                  )}
                  <figcaption style={{ fontSize: 10, color: "var(--studio-muted)" }}>
                    {result.next.shotTitle ?? (isId ? "Klip Berikut" : "Next Clip")}
                  </figcaption>
                </figure>
              </div>
              <BoundaryBadges metrics={result.boundaryAfter} isId={isId} />
            </div>
          )}

          {!result.prev && !result.next && (
            <span style={{ fontSize: 11, color: "var(--studio-muted)" }}>
              {isId
                ? "Tambahkan minimal 2 klip di track V1 untuk membandingkan potongan tetangga."
                : "Place at least 2 clips on track V1 to inspect neighbor cuts."}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
