import { useState } from "react";
import { useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  defaultAudioFx, detectAudioBeats, fadeCurves, hasActiveAudioFx, voiceEffects,
  type AudioFx, type FadeCurve, type VoiceEffect,
} from "@/modules/timeline/audio";
import type { Clip, Composition } from "@/modules/timeline/composition";
import { addMarker, clamp, timecode } from "@/modules/timeline/editing";
import { evaluateClipGain, upsertKeyframe } from "@/modules/timeline/motion";
import { contentUrl } from "./editor-types";
import { NumberField, Tool } from "./controls";
import { useCursor, type Player } from "./player";
import styles from "./editor.module.css";

export function AudioFxInspector({ clip, data, change, patch, player }: {
  clip: Clip;
  data: Composition;
  change: (next: Composition, group?: string) => boolean;
  patch: (clip: Clip, values: Partial<Clip>, group?: string) => void;
  player: Player;
}) {
  const t = useTranslations("editor");
  const { time } = useCursor(player);
  const [detecting, setDetecting] = useState(false);
  const fx = clip.audioFx;
  const localMs = clamp(time - clip.startMs, 0, clip.durationMs);
  const gainKfs = clip.keyframes.filter((kf) => kf.gain !== undefined).sort((a, b) => a.timeMs - b.timeMs);
  const currentGain = evaluateClipGain(clip, localMs);
  const currentKf = gainKfs.find((kf) => Math.abs(kf.timeMs - localMs) <= 25);

  const setFx = (values: Partial<AudioFx>, group?: string) =>
    patch(clip, { audioFx: { ...fx, ...values } }, group && `${clip.id}:audioFx:${group}`);

  function toggleGainKeyframe() {
    if (currentKf) {
      patch(clip, {
        keyframes: clip.keyframes.map((kf) => (kf.id === currentKf.id ? { ...kf, gain: undefined } : kf))
          .filter((kf) => kf.x !== undefined || kf.y !== undefined || kf.scale !== undefined
            || kf.rotation !== undefined || kf.opacity !== undefined || kf.gain !== undefined),
      });
    } else {
      const next = upsertKeyframe(clip.keyframes, localMs, { gain: Number(currentGain.toFixed(2)) });
      patch(clip, { keyframes: next });
    }
  }

  function setGainAtPlayhead(percent: number) {
    const nextGain = Number((percent / 100).toFixed(2));
    if (gainKfs.length > 0) {
      patch(clip, { keyframes: upsertKeyframe(clip.keyframes, localMs, { gain: nextGain }) }, `${clip.id}:gainKf`);
    } else {
      patch(clip, { gain: nextGain }, `${clip.id}:gain`);
    }
  }

  async function detectBeats() {
    if (!clip.assetId || detecting) return;
    setDetecting(true);
    try {
      const response = await fetch(contentUrl(clip.assetId));
      if (!response.ok) throw new Error("fetch");
      const bytes = await response.arrayBuffer();
      const ctx = new OfflineAudioContext(1, 1, 22050);
      const decoded = await ctx.decodeAudioData(bytes);
      const samples = decoded.getChannelData(0);
      const startSample = Math.floor((clip.sourceMs / 1000) * decoded.sampleRate);
      const endSample = Math.min(samples.length, Math.floor(((clip.sourceMs + clip.durationMs * clip.speed) / 1000) * decoded.sampleRate));
      const slice = samples.subarray(startSample, Math.max(startSample, endSample));
      const beats = detectAudioBeats(slice, decoded.sampleRate, { maxBeats: 64 });
      if (!beats.length) {
        notifyError(t("beatDetectNone"));
        return;
      }
      let next = data;
      for (const beatMs of beats) {
        const timelineMs = clip.startMs + Math.round(beatMs / clip.speed);
        next = addMarker(next, timelineMs, "Beat", "#8baa91");
      }
      change(next);
      notifySuccess(t("beatDetectSuccess", { count: beats.length }));
    } catch {
      notifyError(t("beatDetectFailed"));
    } finally {
      setDetecting(false);
    }
  }

  return (
    <>
      <details open>
        <summary>{t("audioVolumeEnvelope")}</summary>
        <div className={styles.row}>
          <button type="button" className={styles.kfToggle} aria-pressed={!!currentKf} onClick={toggleGainKeyframe}>
            ◆ {t(currentKf ? "removeVolumeKeyframe" : "addVolumeKeyframe")} ({timecode(localMs)})
          </button>
        </div>
        <NumberField label={t("gain")} min={0} max={200} step={1} slider suffix="%"
          value={currentGain * 100} change={setGainAtPlayhead} />
        <label className={styles.row}>
          <FieldCaption>{t("fadeCurve")}</FieldCaption>
          <select value={fx.fadeCurve} onChange={(e) => setFx({ fadeCurve: e.target.value as FadeCurve })}>
            {fadeCurves.map((c) => <option key={c} value={c}>{t(`fadeCurve_${c}`)}</option>)}
          </select>
        </label>
        <NumberField label={t("stereoPan")} min={-100} max={100} step={1} slider suffix="%"
          value={fx.pan * 100} change={(v) => setFx({ pan: Number((v / 100).toFixed(2)) }, "pan")} />
        <NumberField label={t("pitchShift")} min={-12} max={12} step={0.5} slider suffix="st"
          value={fx.pitchSemitones} change={(v) => setFx({ pitchSemitones: v }, "pitch")} />
      </details>

      <details open>
        <summary>{t("voiceEffectsAndEq")}</summary>
        <div className={styles.presetRow}>
          {voiceEffects.map((effect: VoiceEffect) => (
            <button key={effect} type="button" aria-pressed={fx.voiceEffect === effect}
              onClick={() => setFx({ voiceEffect: effect })}>
              {t(`voiceFx_${effect}`)}
            </button>
          ))}
        </div>
        <NumberField label={t("eqLow")} min={-12} max={12} step={0.5} slider suffix="dB"
          value={fx.eqLow} change={(v) => setFx({ eqLow: v }, "eqLow")} />
        <NumberField label={t("eqMid")} min={-12} max={12} step={0.5} slider suffix="dB"
          value={fx.eqMid} change={(v) => setFx({ eqMid: v }, "eqMid")} />
        <NumberField label={t("eqHigh")} min={-12} max={12} step={0.5} slider suffix="dB"
          value={fx.eqHigh} change={(v) => setFx({ eqHigh: v }, "eqHigh")} />
        <div className={styles.presetRow}>
          <button type="button" aria-pressed={fx.denoise} onClick={() => setFx({ denoise: !fx.denoise })}>
            {t("audioDenoise")}
          </button>
          <button type="button" aria-pressed={fx.normalize} onClick={() => setFx({ normalize: !fx.normalize })}>
            {t("audioNormalize")}
          </button>
        </div>
        <div className={styles.row}>
          <Tool name="beat" text label={detecting ? t("pending") : t("autoBeatMarkers")}
            disabled={detecting || !clip.assetId} onClick={() => void detectBeats()} />
          <Tool name="refresh" text label={t("reset")} disabled={!hasActiveAudioFx(fx)}
            onClick={() => patch(clip, { audioFx: defaultAudioFx() })} />
        </div>
      </details>
    </>
  );
}
