import { resolveAutoCameraDirection, type CameraAnglePreset } from "@/modules/story/camera-angles";
import { createClip, emptyComposition, type Clip, type Composition } from "@/modules/timeline/composition";
import { TRAILER_PRESET_MAP, type TrailerAspectRatio, type TrailerPreset } from "./contracts";

export type TrailerBeatPhase = "hook" | "escalation" | "drop" | "montage" | "cta";

export type TrailerBeat = {
  index: number;
  phase: TrailerBeatPhase;
  durationMs: number;
  headline: string;
  action: string;
  cameraAngle: CameraAnglePreset;
  cameraMovement: string;
  cameraLens: string;
  cameraLabel: string;
  visualPrompt: string;
};

export type TrailerMediaSource = {
  id: string;
  assetType: "image" | "video" | "audio";
  durationMs: number | null;
  originalName: string;
};

function defaultHeadlines(universeName: string, tagline: string, ctaText: string, language: "en" | "id"): string[] {
  const cleanName = universeName.toUpperCase().slice(0, 36);
  const cleanTag = tagline.trim().toUpperCase().slice(0, 48);
  const cleanCta = ctaText.trim().toUpperCase().slice(0, 40);
  if (language === "id") {
    return [
      cleanTag || "SIAP MENYAKSIKAN?",
      "SEBUAH DUNIA BARU",
      "TANPA BATAS",
      "SETIAP DETIK BERARTI",
      cleanName,
      cleanCta || "TONTON SEKARANG",
    ];
  }
  return [
    cleanTag || "READY FOR THIS?",
    "ENTER A NEW WORLD",
    "NO LIMITS",
    "EVERY FRAME HITS",
    cleanName,
    cleanCta || "WATCH NOW",
  ];
}

/**
 * Generates rapid Higgsfield-style commercial ad beats (0.7s - 2.0s per cut)
 * with escalating cadence: Hook -> Build -> Rhythm Drop -> Rapid Montage -> Payoff CTA.
 */
export function designTrailerBeats(input: {
  universeName: string;
  universeDescription: string;
  genre: string;
  preset: TrailerPreset;
  targetDurationSec: number;
  tagline: string;
  ctaText: string;
  language: "en" | "id";
  sourceStoryTitle?: string;
  sourceStorySynopsis?: string;
  sourceSceneSummaries?: string[];
}): TrailerBeat[] {
  const profile = TRAILER_PRESET_MAP.get(input.preset) ?? TRAILER_PRESET_MAP.get("higgsfield_hype")!;
  const targetMs = Math.max(8_000, Math.min(60_000, input.targetDurationSec * 1000));
  const focusTitle = input.sourceStoryTitle?.trim() || input.universeName;
  const headlines = defaultHeadlines(focusTitle, input.tagline, input.ctaText, input.language);
  const isId = input.language === "id";
  const baseDesc =
    [input.sourceStorySynopsis?.trim(), input.universeDescription.trim()].filter(Boolean).join(" — ")
    || focusTitle;
  const sceneSnippets = (input.sourceSceneSummaries ?? []).map((s) => s.trim()).filter(Boolean);

  const beats: TrailerBeat[] = [];
  let elapsed = 0;
  let idx = 0;
  let previousAngle: CameraAnglePreset | null = null;

  while (elapsed < targetMs && idx < 36) {
    const remaining = targetMs - elapsed;
    const progress = elapsed / targetMs;
    const phase: TrailerBeatPhase =
      idx === 0
        ? "hook"
        : progress < 0.35
          ? "escalation"
          : progress < 0.55
            ? "drop"
            : progress < 0.85
              ? "montage"
              : "cta";

    // Rapid acceleration through the drop & montage, crisp hold on CTA
    const rawDuration =
      phase === "hook"
        ? Math.round(profile.cutMinMs + (profile.cutMaxMs - profile.cutMinMs) * 0.45)
        : phase === "drop" || phase === "montage"
          ? Math.round(profile.cutMinMs + ((idx % 3) * (profile.cutMaxMs - profile.cutMinMs)) / 4)
          : phase === "cta"
            ? Math.min(2600, Math.max(1600, remaining))
            : Math.round((profile.cutMinMs + profile.cutMaxMs) / 2);

    const durationMs = remaining <= profile.cutMaxMs + 400
      ? Math.max(700, remaining)
      : Math.max(700, Math.min(2400, rawDuration));

    const cam = resolveAutoCameraDirection({
      action: `${phase} ${baseDesc} ${input.genre}`,
      shotIndex: idx,
      totalShots: Math.ceil(targetMs / ((profile.cutMinMs + profile.cutMaxMs) / 2)),
      tone: input.genre || "action",
      previousAngle,
      fastPaced: true,
    });
    previousAngle = cam.angle;

    const headline = phase === "hook"
      ? headlines[0]!
      : phase === "cta"
        ? `${headlines[4]!} · ${headlines[5]!}`
        : headlines[Math.min(headlines.length - 2, 1 + (idx % 3))]!;

    const sceneHint = sceneSnippets.length > 0 ? sceneSnippets[idx % sceneSnippets.length]! : "";
    const beatContext = sceneHint ? `${sceneHint}. ${baseDesc.slice(0, 180)}` : baseDesc.slice(0, 240);

    const phaseDesc = isId
      ? {
          hook: `Hook visual pembuka tajam di ${focusTitle}`,
          escalation: `Potongan ritmis memuncak menampilkan aksi & atmosfer ${focusTitle}`,
          drop: `Hentakan visual cepat (beat drop) dengan sudut ${cam.angle.replaceAll("_", " ")}`,
          montage: `Montase cepat beruntun menyoroti momen terbaik ${focusTitle}`,
          cta: `Klimaks akhir & kartu judul tegas: ${headline}`,
        }[phase]
      : {
          hook: `Thumb-stopping opening visual hook in ${focusTitle}`,
          escalation: `Rhythmic escalating cut showcasing momentum & atmosphere of ${focusTitle}`,
          drop: `High-impact beat-drop cut with ${cam.angle.replaceAll("_", " ")} energy`,
          montage: `Rapid-fire highlight montage cutting across peak moments of ${focusTitle}`,
          cta: `Explosive payoff frame & bold end card: ${headline}`,
        }[phase];

    beats.push({
      index: idx,
      phase,
      durationMs,
      headline,
      action: `${phaseDesc}. ${beatContext}`,
      cameraAngle: cam.angle,
      cameraMovement: cam.movement,
      cameraLens: cam.lens,
      cameraLabel: `${cam.angle.replaceAll("_", " ")} · ${cam.movement.replaceAll("_", " ")}`,
      visualPrompt: `High-impact commercial trailer frame, ${cam.summary}, ${phaseDesc}${sceneHint ? `, ${sceneHint.slice(0, 140)}` : ""}, dramatic rim lighting, razor-sharp contrast, modern cinema grade.`,
    });

    elapsed += durationMs;
    idx += 1;
  }

  return beats;
}

/**
 * Compiles TrailerBeats + existing universe media assets into an immediately playable & exportable
 * Sequencer Composition with whip-cuts, punch-zoom keyframes, kinetic typography, and audio rhythm!
 */
export function assembleTrailerComposition(input: {
  beats: readonly TrailerBeat[];
  aspectRatio: TrailerAspectRatio;
  preset: TrailerPreset;
  visualAssets: readonly TrailerMediaSource[];
  audioAssets: readonly TrailerMediaSource[];
  includeKineticTitles: boolean;
  shotIds?: readonly string[];
}): Composition {
  const profile = TRAILER_PRESET_MAP.get(input.preset) ?? TRAILER_PRESET_MAP.get("higgsfield_hype")!;
  const base = emptyComposition();
  base.aspectRatio = input.aspectRatio;
  base.fps = 30;
  base.background = { mode: "black", color: "#101214", blur: 24 };

  const clips: Clip[] = [];
  let cursorMs = 0;

  const usableVisuals = input.visualAssets.filter((a) => a.assetType === "video" || a.assetType === "image");
  for (let i = 0; i < input.beats.length; i += 1) {
    const beat = input.beats[i]!;
    const asset = usableVisuals.length > 0 ? usableVisuals[i % usableVisuals.length] : null;

    if (asset) {
      const clip = createClip("V1", cursorMs, beat.durationMs, asset.id);
      clip.shotId = input.shotIds?.[i] ?? null;

      // For videos longer than the rapid beat, pick a dynamic highlight offset instead of always 0ms!
      if (asset.assetType === "video" && asset.durationMs) {
        if (asset.durationMs > beat.durationMs + 400) {
          const stride = Math.floor((asset.durationMs - beat.durationMs) / Math.max(1, Math.min(4, input.beats.length)));
          clip.sourceMs = Math.max(0, Math.min(asset.durationMs - beat.durationMs, (i * stride) % Math.max(1, asset.durationMs - beat.durationMs)));
          clip.speed = beat.phase === "drop" || beat.phase === "montage" ? 1.15 : 1;
        }
        // Always ensure sourceMs + ceil(durationMs * speed) <= asset.durationMs
        if (clip.sourceMs + Math.ceil(clip.durationMs * clip.speed) > asset.durationMs) {
          clip.speed = 1;
          clip.sourceMs = 0;
          clip.durationMs = Math.max(300, Math.min(beat.durationMs, asset.durationMs));
        }
      }

      // Higgsfield-style punch-in zoom keyframes & bold commercial color grade
      const zoomStart = i % 2 === 0 ? 1.0 : 1.14;
      const zoomEnd = i % 2 === 0 ? 1.14 : 1.02;
      clip.scale = zoomStart;
      clip.keyframes = [
        { id: crypto.randomUUID(), timeMs: 0, easing: "easeOut", scale: zoomStart },
        { id: crypto.randomUUID(), timeMs: Math.max(120, Math.round(clip.durationMs * 0.85)), easing: "easeInOut", scale: zoomEnd },
      ];
      clip.transitionIn = i === 0
        ? { kind: "none", durationMs: 0 }
        : { kind: i % 3 === 0 ? "zoomIn" : i % 3 === 1 ? "slideLeft" : "dissolve", durationMs: Math.min(220, Math.floor(clip.durationMs / 3)) };
      clip.color = {
        ...clip.color,
        contrast: profile.contrastBoost,
        saturation: profile.saturationBoost,
      };
      // Mute source video audio when we have a dedicated BGM track so trailer stays tight
      if (input.audioAssets.length > 0 && asset.assetType === "video") {
        clip.gain = 0.25;
      }
      clips.push(clip);
    }

    // Kinetic typography overlays on Hook, Drop, and CTA beats!
    const showTitle = input.includeKineticTitles && (
      beat.phase === "hook"
      || beat.phase === "cta"
      || (beat.phase === "drop" && i % 2 === 0)
    );
    if (showTitle) {
      const titleClip = createClip("T1", cursorMs, beat.durationMs, null, beat.headline);
      titleClip.y = beat.phase === "cta" ? 0 : 0.28;
      titleClip.textStyle = {
        ...titleClip.textStyle,
        size: beat.phase === "cta" ? 0.095 : 0.068,
        color: beat.phase === "cta" ? profile.accentColor : "#F1EFE7",
        strokeColor: "#101214",
        strokeWidth: 0.08,
        bgColor: "#101214",
        bgOpacity: 0.65,
        textAnim: "wordPop",
      };
      titleClip.animation = {
        in: { kind: "pop", durationMs: Math.min(220, Math.floor(beat.durationMs / 3)) },
        out: { kind: "fade", durationMs: Math.min(180, Math.floor(beat.durationMs / 4)) },
      };
      clips.push(titleClip);
    }

    cursorMs += beat.durationMs;
  }

  // Lay down background music / SFX on A1 spanning the full trailer duration
  const primaryAudio = input.audioAssets[0];
  if (primaryAudio && cursorMs > 0) {
    const audioDur = primaryAudio.durationMs ? Math.min(cursorMs, primaryAudio.durationMs) : cursorMs;
    if (audioDur >= 200) {
      const bgm = createClip("A1", 0, audioDur, primaryAudio.id);
      bgm.gain = 0.85;
      bgm.fadeInMs = Math.min(400, Math.floor(audioDur / 5));
      bgm.fadeOutMs = Math.min(900, Math.floor(audioDur / 3));
      clips.push(bgm);
    }
  }

  return { ...base, clips };
}
