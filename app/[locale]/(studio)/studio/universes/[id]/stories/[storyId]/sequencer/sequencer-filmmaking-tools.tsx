"use client";

import { useLocale } from "next-intl";
import { useState } from "react";
import { FieldCaption } from "@/app/form-fields";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { filterPresets, type FilterPreset } from "@/modules/timeline/color";
import { aspectRatios, type Clip, type Composition, type TimelineAspectRatio } from "@/modules/timeline/composition";
import { CutInspector } from "./cut-inspector";
import styles from "./editor.module.css";
import toolCss from "./sequencer-tools.module.css";

type Props = {
  universeId: string;
  storyId: string;
  revision: number;
  clips: Clip[];
  activeClip?: Clip;
  providerMode: "mock" | "live";
  audioIsolationAllowed?: boolean;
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
  audioIsolationAllowed = true,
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
  const [trimTailFreeze, setTrimTailFreeze] = useState(true);
  const [tightenGaps, setTightenGaps] = useState(true);
  const [duckBgm, setDuckBgm] = useState(true);
  const [speedRamp, setSpeedRamp] = useState(false);
  const [audioCrossfade, setAudioCrossfade] = useState(true);
  const [cleanCropText, setCleanCropText] = useState(false);
  const [cinemaPolish, setCinemaPolish] = useState(false);
  const [deSlowMo, setDeSlowMo] = useState(false);

  const [reframeAspect, setReframeAspect] = useState<TimelineAspectRatio>("9:16");
  const [dubLang, setDubLang] = useState("en");
  const [beatBpm, setBeatBpm] = useState(120);
  const [beatsPerBar, setBeatsPerBar] = useState<2 | 4 | 8>(4);
  const [snapV1ToBeat, setSnapV1ToBeat] = useState(false);
  const [loopMode, setLoopMode] = useState<"crossfade" | "boomerang">("crossfade");

  const [audioConsent, setAudioConsent] = useState(false);
  const [busy, setBusy] = useState<"" | "color" | "rough" | "beatGrid" | "seamlessLoop" | "cleanAudio" | "roomTone" | "reframe" | "nle" | "dub">("");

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
          trimVisualTailFreeze: trimTailFreeze,
          tightenV1Gaps: tightenGaps,
          duckBgmUnderDialogue: duckBgm,
          applyActionSpeedRamp: speedRamp,
          applyAudioCrossfades: audioCrossfade,
          cleanCropBurnedText: cleanCropText,
          applyCinemaPolish: cinemaPolish,
          deSlowMoClips: deSlowMo,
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
            tailFreezeTrimmedClips?: number;
            gapsClosed: number;
            bgmClipsDucked: number;
          };
        };
      };
      if (json.data) {
        onTimelineUpdated({ revision: json.data.revision, composition: json.data.composition });
        const s = json.data.summary;
        const tailCount = s.tailFreezeTrimmedClips ?? 0;
        notifySuccess(
          isId
            ? `Auto Rough-Cut selesai (0 cr): ${s.contactShotsTrimmed} lead-in, ${s.silenceTrimmedClips} jeda, ${tailCount} tail-freeze, ${s.gapsClosed} gap, ${s.bgmClipsDucked} BGM ducked.`
            : `Auto Rough-Cut done (0 cr): ${s.contactShotsTrimmed} lead-ins, ${s.silenceTrimmedClips} dead-air, ${tailCount} tail-freezes, ${s.gapsClosed} gaps, ${s.bgmClipsDucked} BGM ducked.`,
        );
      }
    } finally {
      setBusy("");
    }
  }

  async function runBeatGrid() {
    if (busy) return;
    setBusy("beatGrid");
    try {
      await flush();
      const clampedBpm = Math.max(40, Math.min(240, Math.round(beatBpm || 120)));
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(storyId)}/timeline/rough-cut`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision,
          trimContactShotLead: false,
          trimDeadSpace: false,
          trimVisualTailFreeze: false,
          tightenV1Gaps: false,
          duckBgmUnderDialogue: false,
          beatGrid: {
            bpm: clampedBpm,
            beatsPerBar,
            offsetMs: 0,
            snapV1Cuts: snapV1ToBeat,
          },
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal memasang Grid Ketukan Bar." : "Failed to apply Musical Bar Beat-Grid.");
        return;
      }
      const json = (await res.json()) as {
        data?: {
          revision: number;
          composition: Composition;
          summary: { beatMarkersAdded?: number; beatCutsSnapped?: number };
        };
      };
      if (json.data) {
        onTimelineUpdated({ revision: json.data.revision, composition: json.data.composition });
        const markers = json.data.summary.beatMarkersAdded ?? 0;
        const snapped = json.data.summary.beatCutsSnapped ?? 0;
        notifySuccess(
          isId
            ? `Beat-Grid ${clampedBpm} BPM terpasang (0 cr · ${markers} marker bar, ${snapped} cut V1 diselaraskan)!`
            : `${clampedBpm} BPM Bar Beat-Grid applied (0 cr · ${markers} bar markers, ${snapped} V1 cuts snapped)!`,
        );
      }
    } finally {
      setBusy("");
    }
  }

  async function runSeamlessLoop() {
    if (!activeClip?.assetId || !activeClip.trackId.startsWith("V") || busy) return;
    setBusy("seamlessLoop");
    try {
      const res = await fetch(`/api/v1/assets/${encodeURIComponent(activeClip.assetId)}/seamless-loop`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: loopMode, crossfadeSeconds: 0.6 }),
      });
      if (!res.ok) {
        notifyError(
          isId
            ? "Gagal membuat Seamless Loop (pastikan klip aktif adalah video berdurasi 1.2–45 detik)."
            : "Failed to build Seamless Loop (select a ready video clip between 1.2s and 45s).",
        );
        return;
      }
      const json = (await res.json()) as { data?: { durationMs: number; mode: string } };
      const sec = json.data ? (json.data.durationMs / 1000).toFixed(1) : "";
      notifySuccess(
        isId
          ? `Loop ${loopMode === "boomerang" ? "Boomerang" : "Crossfade"} (${sec}d) selesai (0 cr) — tersedia di Media Library!`
          : `${loopMode === "boomerang" ? "Boomerang" : "Seamless Crossfade"} loop (${sec}s) saved (0 cr) — ready in Media Library!`,
      );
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
        const body = (await quoteRes.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = body?.error?.code;
        notifyError(
          code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? (isId ? "Provider audio AI sedang dinonaktifkan sementara." : "The audio AI provider is temporarily disabled.")
            : (isId ? "Gagal membuat estimasi Audio Isolation (pilih klip audio)." : "Failed to quote Audio Isolation (select an audio asset clip)."),
        );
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

  async function runRoomTone() {
    if (busy) return;
    if (providerMode === "live" && !audioConsent) {
      notifyError(isId ? "Centang persetujuan pemrosesan AI ElevenLabs terlebih dahulu." : "Accept ElevenLabs AI processing consent first.");
      return;
    }
    setBusy("roomTone");
    try {
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(storyId)}/timeline/room-tone`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          durationSeconds: 15,
          ...(providerMode === "live" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal membuat Room-Tone Ambience Bed." : "Failed to queue Room-Tone Ambience Bed.");
        return;
      }
      notifySuccess(
        isId
          ? "Continuous Room-Tone Ambience Bed masuk antrean — taruh di track A4 untuk menutupi patahan audio antar-cut!"
          : "Continuous Room-Tone Ambience Bed queued — drop on track A4 to bridge audio cut seams!",
      );
    } finally {
      setBusy("");
    }
  }

  async function runAutoReframe() {
    if (busy) return;
    setBusy("reframe");
    try {
      await flush();
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(storyId)}/timeline/auto-reframe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision, targetAspect: reframeAspect }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menjalankan Smart Auto-Reframe." : "Failed to run Smart Auto-Reframe.");
        return;
      }
      const json = (await res.json()) as { data?: { revision: number; composition: Composition; reframedCount: number } };
      if (json.data) {
        onTimelineUpdated({ revision: json.data.revision, composition: json.data.composition });
        notifySuccess(
          isId
            ? `Smart Auto-Reframe ke ${reframeAspect} selesai (0 cr · ${json.data.reframedCount} klip difokuskan)!`
            : `Smart Auto-Reframe to ${reframeAspect} done (0 cr · ${json.data.reframedCount} clips centered)!`,
        );
      }
    } finally {
      setBusy("");
    }
  }

  async function downloadNlePack() {
    if (busy) return;
    setBusy("nle");
    try {
      await flush();
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(storyId)}/timeline/nle-export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ includeMedia: true, includeAudioStems: true }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal mengekspor NLE Pro Pack." : "Failed to export NLE Pro Pack.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kisalora-nle-pack-${storyId.slice(0, 8)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notifySuccess(
        isId
          ? "NLE Pro Pack (FCPXML v1.10 + CMX EDL + WAV Stems) diunduh (0 cr)!"
          : "NLE Pro Pack (FCPXML v1.10 + CMX EDL + WAV Stems) downloaded (0 cr)!",
      );
    } finally {
      setBusy("");
    }
  }

  async function runDubEpisode() {
    if (busy) return;
    if (providerMode === "live" && !audioConsent) {
      notifyError(isId ? "Centang persetujuan pemrosesan AI ElevenLabs terlebih dahulu." : "Accept ElevenLabs AI processing consent first.");
      return;
    }
    setBusy("dub");
    try {
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(storyId)}/timeline/dub-episode`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          targetLanguage: dubLang,
          ...(activeClip?.assetId ? { sourceAssetId: activeClip.assetId } : {}),
          ...(providerMode === "live" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        notifyError(
          isId
            ? "Butuh minimal 1 klip audio/video aktif atau hasil render MP4 untuk dubbing."
            : "Select an active audio/video clip or complete one MP4 render first to dub.",
        );
        return;
      }
      notifySuccess(
        isId
          ? `Dubbing Multi-Bahasa (${dubLang.toUpperCase()}) masuk antrean ElevenLabs!`
          : `Multi-Language Dubbing (${dubLang.toUpperCase()}) queued on ElevenLabs!`,
      );
    } finally {
      setBusy("");
    }
  }

  return (
    <section className={toolCss.panel}>
      <strong className={toolCss.heading}>
        {isId ? "Post-Produksi Otomatis (0 Kredit)" : "Automated Post-Production (0 Credits)"}
      </strong>

      {/* Color Match & Global LUT */}
      <div className={toolCss.section}>
        <label className={toolCss.field}>
          <FieldCaption required>{isId ? "Mode warna" : "Color mode"}</FieldCaption>
          <select value={colorMode} onChange={(e) => setColorMode(e.target.value as "match_reference" | "global_lut")}>
            <option value="match_reference">{isId ? "Reference-Frame Color Match (0 cr)" : "Reference-Frame Color Match (0 cr)"}</option>
            <option value="global_lut">{isId ? "Terapkan Global LUT Seragam (0 cr)" : "Apply Uniform Global LUT (0 cr)"}</option>
          </select>
        </label>

        {colorMode === "match_reference" ? (
          <label className={toolCss.field}>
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
          <div className={toolCss.lutRow}>
            <label className={toolCss.field}>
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
              className={toolCss.lutRange}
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
      <div className={toolCss.sectionDivider}>
        <strong className={toolCss.headingGreen}>{isId ? "Automated Rough-Cut" : "Automated Rough-Cut"}</strong>
        <label className={toolCss.checkRow}>
          <input type="checkbox" checked={trimContact} onChange={(e) => setTrimContact(e.target.checked)} />
          <span>{isId ? "Potong 2d Contact Shot lead-in" : "Trim 2s Contact Shot lead-ins"}</span>
        </label>
        <label className={toolCss.checkRow}>
          <input type="checkbox" checked={trimSilence} onChange={(e) => setTrimSilence(e.target.checked)} />
          <span>{isId ? "Pangkas jeda hening awal/akhir" : "Trim dead-air silence"}</span>
        </label>
        <label className={toolCss.checkRow}>
          <input type="checkbox" checked={trimTailFreeze} onChange={(e) => setTrimTailFreeze(e.target.checked)} />
          <span>{isId ? "Potong visual tail-freeze otomatis (FFmpeg)" : "Auto-trim visual tail freezes (FFmpeg)"}</span>
        </label>
        <label className={toolCss.checkRow}>
          <input type="checkbox" checked={tightenGaps} onChange={(e) => setTightenGaps(e.target.checked)} />
          <span>{isId ? "Rapatkan celah kosong V1" : "Close blank V1 gaps"}</span>
        </label>
        <label className={toolCss.checkRow}>
          <input type="checkbox" checked={duckBgm} onChange={(e) => setDuckBgm(e.target.checked)} />
          <span>{isId ? "Auto-duck BGM di bawah dialog" : "Auto-duck BGM under dialogue"}</span>
        </label>
        <label className={toolCss.checkRow}>
          <input type="checkbox" checked={speedRamp} onChange={(e) => setSpeedRamp(e.target.checked)} />
          <span>{isId ? "Speed ramp kinetik klip aksi" : "Kinetic speed ramp on action beats"}</span>
        </label>
        <label className={toolCss.checkRow}>
          <input type="checkbox" checked={audioCrossfade} onChange={(e) => setAudioCrossfade(e.target.checked)} />
          <span>{isId ? "Audio crossfade halus 45ms antar-cut" : "Smooth 45ms audio crossfades across cuts"}</span>
        </label>
        <label className={toolCss.checkRow}>
          <input type="checkbox" checked={cleanCropText} onChange={(e) => setCleanCropText(e.target.checked)} />
          <span>{isId ? "106% Clean-Crop (potong subtitle AI bocor)" : "106% Clean-Crop (remove burned-in AI subtitles)"}</span>
        </label>
        <label className={toolCss.checkRow}>
          <input type="checkbox" checked={cinemaPolish} onChange={(e) => setCinemaPolish(e.target.checked)} />
          <span>{isId ? "Cinema Polish (24fps + 35mm Grain + Deflicker)" : "Cinema Polish Pass (24fps + 35mm Grain + Deflicker)"}</span>
        </label>
        <label className={toolCss.checkRow}>
          <input type="checkbox" checked={deSlowMo} onChange={(e) => setDeSlowMo(e.target.checked)} />
          <span>{isId ? "De-Slow-Mo 1.25× (Percepat klip AI melayang ke real-time)" : "De-Slow-Mo 1.25× (Conform floaty AI clips to real-time)"}</span>
        </label>
        <button type="button" className={styles.primary} disabled={Boolean(busy)} onClick={() => void runRoughCut()}>
          {busy === "rough"
            ? (isId ? "Memproses Rough-Cut..." : "Running Rough-Cut...")
            : (isId ? "Jalankan Auto Rough-Cut (0 cr)" : "Run Auto Rough-Cut (0 cr)")}
        </button>
      </div>

      {/* Musical Bar Beat-Grid (0 cr) */}
      <div className={toolCss.sectionDivider}>
        <strong className={toolCss.headingGreen}>
          {isId ? "Grid Ketukan Musik / Bar Beat-Grid (0 cr)" : "Musical Bar Beat-Grid (0 cr)"}
        </strong>
        <div className={toolCss.lutRow}>
          <label className={toolCss.field}>
            <FieldCaption>{isId ? "Tempo BPM" : "Tempo BPM"}</FieldCaption>
            <input
              type="number"
              min={40}
              max={240}
              value={beatBpm}
              onChange={(e) => setBeatBpm(Number(e.target.value))}
            />
          </label>
          <label className={toolCss.field}>
            <FieldCaption>{isId ? "Ketukan/Bar" : "Beats/Bar"}</FieldCaption>
            <select value={beatsPerBar} onChange={(e) => setBeatsPerBar(Number(e.target.value) as 2 | 4 | 8)}>
              <option value={2}>{isId ? "2 Ketukan" : "2 Beats"}</option>
              <option value={4}>{isId ? "4 Ketukan (1 Bar)" : "4 Beats (1 Bar)"}</option>
              <option value={8}>{isId ? "8 Ketukan (2 Bar)" : "8 Beats (2 Bars)"}</option>
            </select>
          </label>
        </div>
        <label className={toolCss.checkRow}>
          <input type="checkbox" checked={snapV1ToBeat} onChange={(e) => setSnapV1ToBeat(e.target.checked)} />
          <span>{isId ? "Snap batas cut V1 ke ketukan bar terdekat" : "Snap V1 cut boundaries to nearest bar downbeat"}</span>
        </label>
        <button type="button" disabled={Boolean(busy)} onClick={() => void runBeatGrid()}>
          {busy === "beatGrid"
            ? (isId ? "Memasang Beat-Grid..." : "Applying Beat-Grid...")
            : (isId ? "Pasang Marker Bar Beat-Grid (0 cr)" : "Apply Bar Beat-Grid Markers (0 cr)")}
        </button>
      </div>

      {/* Seamless Loop / Boomerang Ambient B-Roll Generator (0 cr FFmpeg) */}
      {activeClip?.assetId && activeClip.trackId.startsWith("V") && (
        <div className={toolCss.sectionDivider}>
          <strong className={toolCss.heading}>
            {isId ? "Seamless Loop / Boomerang B-Roll (0 cr)" : "Seamless Loop / Boomerang B-Roll (0 cr)"}
          </strong>
          <div className={toolCss.lutRow}>
            <label className={toolCss.field}>
              <FieldCaption>{isId ? "Mode Loop" : "Loop Mode"}</FieldCaption>
              <select value={loopMode} onChange={(e) => setLoopMode(e.target.value as "crossfade" | "boomerang")}>
                <option value="crossfade">{isId ? "Crossfade Seamless Loop" : "Seamless Crossfade Loop"}</option>
                <option value="boomerang">{isId ? "Ping-Pong Boomerang" : "Ping-Pong Boomerang"}</option>
              </select>
            </label>
            <button type="button" disabled={Boolean(busy)} onClick={() => void runSeamlessLoop()}>
              {busy === "seamlessLoop"
                ? (isId ? "Merender Loop..." : "Building Loop...")
                : (isId ? "Buat Loop (0 cr)" : "Build Loop (0 cr)")}
            </button>
          </div>
        </div>
      )}

      {/* Side-by-Side Neighbor Cut Inspector */}
      <CutInspector
        storyId={storyId}
        revision={revision}
        activeClip={activeClip}
        flush={flush}
        onTimelineUpdated={onTimelineUpdated}
      />

      {/* Smart Auto-Reframe (16:9 <-> 9:16) & NLE Pro Export Pack (0 cr) */}
      <div className={toolCss.sectionDivider}>
        <strong className={toolCss.headingGreen}>
          {isId ? "Auto-Reframe & Ekspor NLE Pro (0 cr)" : "Auto-Reframe & NLE Pro Export (0 cr)"}
        </strong>
        <div className={toolCss.lutRow}>
          <label className={toolCss.field}>
            <FieldCaption>{isId ? "Rasio Reframe" : "Target Aspect"}</FieldCaption>
            <select value={reframeAspect} onChange={(e) => setReframeAspect(e.target.value as TimelineAspectRatio)}>
              {aspectRatios.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </label>
          <button type="button" disabled={Boolean(busy)} onClick={() => void runAutoReframe()}>
            {busy === "reframe" ? (isId ? "Memproses..." : "Reframing...") : (isId ? "Auto-Reframe" : "Auto-Reframe")}
          </button>
        </div>
        <button type="button" disabled={Boolean(busy)} onClick={() => void downloadNlePack()}>
          {busy === "nle"
            ? (isId ? "Menyiapkan FCPXML + Stems..." : "Building FCPXML + Stems...")
            : (isId ? "Unduh NLE Pack (Resolve / Premiere FCPXML + WAV Stems)" : "Download NLE Pack (Resolve / Premiere FCPXML + WAV Stems)")}
        </button>
      </div>

      {/* Room-Tone Ambience Bed & Multi-Language Episode Dubbing */}
      <div className={toolCss.sectionDivider}>
        <strong className={toolCss.heading}>
          {isId ? "Room-Tone Ambience & Dubbing Multi-Bahasa" : "Room-Tone Ambience & Multi-Language Dubbing"}
        </strong>
        {providerMode === "live" && (
          <label className={toolCss.checkRow}>
            <input type="checkbox" checked={audioConsent} onChange={(e) => setAudioConsent(e.target.checked)} />
            <span>{isId ? "Setuju pemrosesan audio ElevenLabs" : "Accept ElevenLabs audio processing"}</span>
          </label>
        )}
        <button type="button" disabled={Boolean(busy)} onClick={() => void runRoomTone()}>
          {busy === "roomTone"
            ? (isId ? "Membuat Room-Tone..." : "Queueing Room-Tone...")
            : (isId ? "Buat Continuous Room-Tone Bed (15d)" : "Generate Continuous Room-Tone Bed (15s)")}
        </button>
        <div className={toolCss.lutRow}>
          <label className={toolCss.field}>
            <FieldCaption>{isId ? "Bahasa Dubbing" : "Dub Language"}</FieldCaption>
            <select value={dubLang} onChange={(e) => setDubLang(e.target.value)}>
              {(["en", "id", "ja", "ko", "es", "fr", "de", "pt", "zh"] as const).map((code) => (
                <option key={code} value={code}>{code.toUpperCase()}</option>
              ))}
            </select>
          </label>
          <button type="button" disabled={Boolean(busy)} onClick={() => void runDubEpisode()}>
            {busy === "dub" ? (isId ? "Mengantrekan..." : "Queueing...") : (isId ? "Dub Episode" : "Dub Episode")}
          </button>
        </div>
      </div>

      {/* Audio Noise & Leaked BGM Isolation (works on both A* audio clips and V* video clips with embedded audio) */}
      {audioIsolationAllowed && activeClip?.assetId && (activeClip.trackId.startsWith("A") || activeClip.trackId.startsWith("V")) && (
        <div className={toolCss.sectionDivider}>
          <strong className={toolCss.heading}>
            {activeClip.trackId.startsWith("V")
              ? (isId ? "Isolasi Audio Video (Hapus BGM AI Bocor)" : "Video Audio Isolation (Strip Leaked AI BGM)")
              : (isId ? "Isolasi Noise Audio Klip Aktif" : "Active Audio Clip Noise Isolation")}
          </strong>
          {providerMode === "live" && (
            <label className={toolCss.checkRow}>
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
