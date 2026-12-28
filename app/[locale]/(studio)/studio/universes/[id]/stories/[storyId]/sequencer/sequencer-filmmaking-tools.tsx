"use client";

import { useLocale } from "next-intl";
import { useState } from "react";
import { FieldCaption } from "@/app/form-fields";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { filterPresets, type FilterPreset } from "@/modules/timeline/color";
import type { Clip, Composition } from "@/modules/timeline/composition";
import styles from "./editor.module.css";

type Props = {
  universeId: string;
  storyId: string;
  revision: number;
  clips: Clip[];
  activeClip?: Clip;
  providerMode: "mock" | "live";
  flush: () => Promise<unknown>;
  onTimelineUpdated: (next: { revision: number; composition: Composition }) => void;
};

export function SequencerFilmmakingTools({
  universeId,
  storyId,
  revision,
  clips,
  activeClip,
  providerMode,
  flush,
  onTimelineUpdated,
}: Props) {
  const isId = useLocale() === "id";
  const visualClips = clips.filter((c) => c.trackId.startsWith("V") && Boolean(c.assetId));

  const [colorMode, setColorMode] = useState<"match_reference" | "global_lut">("match_reference");
  const [referenceClipId, setReferenceClipId] = useState<string>(visualClips[0]?.id ?? "");
  const [globalLut, setGlobalLut] = useState<FilterPreset>("cinematic");
  const [lutStrength, setLutStrength] = useState(0.65);

  const [trimContact, setTrimContact] = useState(true);
  const [trimSilence, setTrimSilence] = useState(true);
  const [tightenGaps, setTightenGaps] = useState(true);
  const [duckBgm, setDuckBgm] = useState(true);
  const [speedRamp, setSpeedRamp] = useState(false);

  const [audioConsent, setAudioConsent] = useState(false);
  const [busy, setBusy] = useState<"" | "color" | "rough" | "cleanAudio">("");

  async function runColorMatch() {
    if (busy) return;
    setBusy("color");
    try {
      await flush();
      const chosenRef = referenceClipId || visualClips[0]?.id;
      if (colorMode === "match_reference" && !chosenRef) {
        notifyError(isId ? "Pilih minimal 1 klip video referensi di timeline." : "Select at least 1 reference clip on the timeline.");
        return;
      }
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(storyId)}/timeline/color-match`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision,
          mode: colorMode,
          ...(colorMode === "match_reference"
            ? { referenceClipId: chosenRef }
            : { filter: globalLut, filterStrength: lutStrength }),
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menyamakan warna timeline." : "Failed to apply timeline color match.");
        return;
      }
      const json = (await res.json()) as {
        data?: { revision: number; composition: Composition; matchedCount: number };
      };
      if (json.data) {
        onTimelineUpdated({ revision: json.data.revision, composition: json.data.composition });
        notifySuccess(
          isId
            ? `Color Match selesai (0 kredit · ${json.data.matchedCount} klip diselaraskan)!`
            : `Color Match applied (0 credits · ${json.data.matchedCount} clips aligned)!`,
        );
      }
    } finally {
      setBusy("");
    }
  }

  async function runRoughCut() {
    if (busy) return;
    setBusy("rough");
    try {
      await flush();
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(storyId)}/timeline/rough-cut`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision,
          trimContactShotLead: trimContact,
          trimDeadSpace: trimSilence,
          tightenV1Gaps: tightenGaps,
          duckBgmUnderDialogue: duckBgm,
          applyActionSpeedRamp: speedRamp,
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menjalankan Auto Rough-Cut." : "Failed to run Automated Rough-Cut.");
        return;
      }
      const json = (await res.json()) as {
        data?: {
          revision: number;
          composition: Composition;
          summary: {
            contactShotsTrimmed: number;
            silenceTrimmedClips: number;
            gapsClosed: number;
            bgmClipsDucked: number;
          };
        };
      };
      if (json.data) {
        onTimelineUpdated({ revision: json.data.revision, composition: json.data.composition });
        const s = json.data.summary;
        notifySuccess(
          isId
            ? `Auto Rough-Cut selesai (0 cr): ${s.contactShotsTrimmed} lead-in, ${s.silenceTrimmedClips} jeda, ${s.gapsClosed} gap, ${s.bgmClipsDucked} BGM ducked.`
            : `Auto Rough-Cut done (0 cr): ${s.contactShotsTrimmed} lead-ins, ${s.silenceTrimmedClips} dead-air, ${s.gapsClosed} gaps, ${s.bgmClipsDucked} BGM ducked.`,
        );
      }
    } finally {
      setBusy("");
    }
  }

  async function cleanActiveClipAudio() {
    if (!activeClip?.assetId || busy) return;
    if (providerMode === "live" && !audioConsent) {
      notifyError(isId ? "Centang persetujuan pemrosesan AI ElevenLabs terlebih dahulu." : "Accept ElevenLabs AI processing consent first.");
      return;
    }
    setBusy("cleanAudio");
    try {
      const quoteRes = await fetch("/api/v1/generation/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          universeId,
          kind: "audio",
          modelCode: "audio-isolation",
          ...(providerMode === "live" ? { providerProcessingAccepted: true } : {}),
          parameters: {
            feature: "editor",
            audioReferenceId: activeClip.assetId,
            title: "Cleaned Video Audio (Noise Isolated)",
          },
          referenceVersionIds: [],
        }),
      });
      if (!quoteRes.ok) {
        notifyError(isId ? "Gagal membuat estimasi Audio Isolation (pilih klip audio)." : "Failed to quote Audio Isolation (select an audio asset clip).");
        return;
      }
      const quoteJson = (await quoteRes.json()) as { data?: { quoteId: string } };
      if (!quoteJson.data?.quoteId) return;

      const jobRes = await fetch("/api/v1/generation/jobs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ quoteId: quoteJson.data.quoteId, acknowledgedWarningIds: [] }),
      });
      if (!jobRes.ok) {
        notifyError(isId ? "Gagal menjadwalkan Audio Isolation." : "Failed to queue Audio Isolation.");
        return;
      }
      notifySuccess(
        isId
          ? "Pembersihan noise & BGM bocor (ElevenLabs Audio Isolation) masuk antrean!"
          : "Audio Noise & BGM Leak Cleanup (ElevenLabs Audio Isolation) queued!",
      );
    } finally {
      setBusy("");
    }
  }

  return (
    <section
      style={{
        display: "grid",
        gap: 10,
        padding: 10,
        borderRadius: 8,
        border: "1px solid rgba(223, 190, 120, 0.25)",
        background: "rgba(22, 25, 28, 0.85)",
        fontSize: 12,
      }}
    >
      <strong style={{ color: "#DFBE78" }}>
        {isId ? "Post-Produksi Otomatis (0 Kredit)" : "Automated Post-Production (0 Credits)"}
      </strong>

      {/* Color Match & Global LUT */}
      <div style={{ display: "grid", gap: 6 }}>
        <label style={{ display: "grid", gap: 4 }}>
          <FieldCaption required>{isId ? "Mode warna" : "Color mode"}</FieldCaption>
          <select value={colorMode} onChange={(e) => setColorMode(e.target.value as "match_reference" | "global_lut")}>
            <option value="match_reference">{isId ? "Reference-Frame Color Match (0 cr)" : "Reference-Frame Color Match (0 cr)"}</option>
            <option value="global_lut">{isId ? "Terapkan Global LUT Seragam (0 cr)" : "Apply Uniform Global LUT (0 cr)"}</option>
          </select>
        </label>

        {colorMode === "match_reference" ? (
          <label style={{ display: "grid", gap: 4 }}>
            <FieldCaption required>{isId ? "Klip referensi" : "Reference clip"}</FieldCaption>
            <select value={referenceClipId} onChange={(e) => setReferenceClipId(e.target.value)}>
              {visualClips.length === 0 ? (
                <option value="">{isId ? "Belum ada klip visual di timeline" : "No visual clips on timeline"}</option>
              ) : (
                visualClips.map((c, idx) => (
                  <option key={c.id} value={c.id}>{`${isId ? "Referensi Klip" : "Ref Clip"} #${idx + 1} (${c.trackId})`}</option>
                ))
              )}
            </select>
          </label>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 6, alignItems: "end" }}>
            <label style={{ display: "grid", gap: 4 }}>
              <FieldCaption required>{isId ? "Preset LUT" : "LUT preset"}</FieldCaption>
              <select value={globalLut} onChange={(e) => setGlobalLut(e.target.value as FilterPreset)}>
                {filterPresets.map((preset) => (
                  <option key={preset} value={preset}>{preset}</option>
                ))}
              </select>
            </label>
            <input
              type="range"
              aria-label={isId ? "Kekuatan LUT" : "LUT strength"}
              min={0.1}
              max={1}
              step={0.05}
              value={lutStrength}
              onChange={(e) => setLutStrength(Number(e.target.value))}
              style={{ width: 70, marginBottom: 6 }}
            />
          </div>
        )}

        <button type="button" className={styles.primary} disabled={Boolean(busy)} onClick={() => void runColorMatch()}>
          {busy === "color"
            ? (isId ? "Menyelaraskan Warna..." : "Matching Colors...")
            : (isId ? "Jalankan Color Match / LUT (0 cr)" : "Apply Color Match / LUT (0 cr)")}
        </button>
      </div>

      {/* Automated Rough-Cut */}
      <div style={{ display: "grid", gap: 4, borderTop: "1px solid rgba(241, 239, 231, 0.1)", paddingTop: 8 }}>
        <strong style={{ color: "#8EC4A0" }}>{isId ? "Automated Rough-Cut" : "Automated Rough-Cut"}</strong>
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={trimContact} onChange={(e) => setTrimContact(e.target.checked)} />
          <span>{isId ? "Potong 2d Contact Shot lead-in" : "Trim 2s Contact Shot lead-ins"}</span>
        </label>
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={trimSilence} onChange={(e) => setTrimSilence(e.target.checked)} />
          <span>{isId ? "Pangkas jeda hening awal/akhir" : "Trim dead-air silence"}</span>
        </label>
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={tightenGaps} onChange={(e) => setTightenGaps(e.target.checked)} />
          <span>{isId ? "Rapatkan celah kosong V1" : "Close blank V1 gaps"}</span>
        </label>
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={duckBgm} onChange={(e) => setDuckBgm(e.target.checked)} />
          <span>{isId ? "Auto-duck BGM di bawah dialog" : "Auto-duck BGM under dialogue"}</span>
        </label>
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={speedRamp} onChange={(e) => setSpeedRamp(e.target.checked)} />
          <span>{isId ? "Speed ramp kinetik klip aksi" : "Kinetic speed ramp on action beats"}</span>
        </label>
        <button type="button" className={styles.primary} disabled={Boolean(busy)} onClick={() => void runRoughCut()}>
          {busy === "rough"
            ? (isId ? "Memproses Rough-Cut..." : "Running Rough-Cut...")
            : (isId ? "Jalankan Auto Rough-Cut (0 cr)" : "Run Auto Rough-Cut (0 cr)")}
        </button>
      </div>

      {/* Audio Noise Mitigation */}
      {activeClip?.assetId && activeClip.trackId.startsWith("A") && (
        <div style={{ display: "grid", gap: 6, borderTop: "1px solid rgba(241, 239, 231, 0.1)", paddingTop: 8 }}>
          <strong style={{ color: "#DFBE78" }}>{isId ? "Isolasi Noise Audio Klip Aktif" : "Active Audio Clip Noise Isolation"}</strong>
          {providerMode === "live" && (
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" checked={audioConsent} onChange={(e) => setAudioConsent(e.target.checked)} />
              <span>{isId ? "Setuju ElevenLabs Audio Isolation" : "Accept ElevenLabs Audio Isolation"}</span>
            </label>
          )}
          <button type="button" disabled={Boolean(busy)} onClick={() => void cleanActiveClipAudio()}>
            {busy === "cleanAudio"
              ? (isId ? "Mengantrekan..." : "Queueing...")
              : (isId ? "Bersihkan Noise / BGM Bocor" : "Clean Noise / Leaked BGM")}
          </button>
        </div>
      )}
    </section>
  );
}
