import type { Composition } from "@/modules/timeline/composition";

export type NleAssetMeta = {
  id: string;
  fileName: string;
  title: string;
  assetType: "image" | "audio" | "video";
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
};

function xmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * Formats milliseconds into exact frame-aligned FCPXML rational time (`N/fps s`).
 */
export function msToFcpxmlTime(ms: number, fps: number): string {
  const safeFps = fps === 24 || fps === 30 || fps === 60 ? fps : 30;
  const frames = Math.max(0, Math.round((ms / 1000) * safeFps));
  if (frames === 0) return "0s";
  return `${frames}/${safeFps}s`;
}

/**
 * Formats milliseconds into CMX 3600 SMPTE non-drop-frame timecode (`HH:MM:SS:FF`).
 */
export function msToSmpte(ms: number, fps: number): string {
  const safeFps = fps === 24 || fps === 30 || fps === 60 ? fps : 30;
  const totalFrames = Math.max(0, Math.round((ms / 1000) * safeFps));
  const ff = totalFrames % safeFps;
  const totalSec = Math.floor(totalFrames / safeFps);
  const ss = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const mm = totalMin % 60;
  const hh = Math.floor(totalMin / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

function dimensionsForAspect(aspectRatio: Composition["aspectRatio"]): { width: number; height: number } {
  switch (aspectRatio) {
    case "9:16":
      return { width: 1080, height: 1920 };
    case "1:1":
      return { width: 1080, height: 1080 };
    case "4:5":
      return { width: 1080, height: 1350 };
    case "4:3":
      return { width: 1440, height: 1080 };
    case "21:9":
      return { width: 2520, height: 1080 };
    default:
      return { width: 1920, height: 1080 };
  }
}

/**
 * Generates an industry-standard FCPXML v1.10 document compatible with
 * DaVinci Resolve, Adobe Premiere Pro, and Apple Final Cut Pro.
 * Preserves V1 primary storyline cuts, V2-V4 overlay lanes, A1-A4 audio lanes,
 * trim in/out points, markers, and local relative media paths (`media/<file>`).
 */
export function buildFcpxmlV110(input: {
  storyTitle: string;
  composition: Composition;
  assetMetaById: ReadonlyMap<string, NleAssetMeta>;
}): string {
  const fps = input.composition.fps ?? 30;
  const { width, height } = dimensionsForAspect(input.composition.aspectRatio);
  const title = xmlEscape(input.storyTitle || "Kisalora Sequence");
  const totalMs = input.composition.clips.reduce((m, c) => Math.max(m, c.startMs + c.durationMs), 0);

  const usedAssetIds = [...new Set(input.composition.clips.map((c) => c.assetId).filter((id): id is string => Boolean(id)))];
  const refByAssetId = new Map<string, string>();
  const assetNodes: string[] = [];

  usedAssetIds.forEach((id, idx) => {
    const refId = `r${idx + 2}`;
    refByAssetId.set(id, refId);
    const meta = input.assetMetaById.get(id);
    const fileName = meta?.fileName ?? `${id}.mp4`;
    const name = xmlEscape(meta?.title ?? fileName);
    const hasVideo = meta?.assetType !== "audio";
    const hasAudio = meta?.assetType === "audio" || meta?.assetType === "video";
    const dur = msToFcpxmlTime(meta?.durationMs ?? 10_000, fps);
    assetNodes.push(
      `    <asset id="${refId}" name="${name}" uid="${xmlEscape(id)}" start="0s" duration="${dur}" hasVideo="${hasVideo ? 1 : 0}" hasAudio="${hasAudio ? 1 : 0}" format="r1">\n`
      + `      <media-rep kind="original-media" src="file://./media/${xmlEscape(fileName)}"/>\n`
      + `    </asset>`,
    );
  });

  const v1Clips = input.composition.clips
    .filter((c) => c.trackId === "V1" && Boolean(c.assetId) && !c.disabled)
    .sort((a, b) => a.startMs - b.startMs);

  const secondaryClips = input.composition.clips
    .filter((c) => c.trackId !== "V1" && Boolean(c.assetId) && !c.disabled && !c.isAdjustmentLayer)
    .sort((a, b) => a.startMs - b.startMs);

  const laneForTrack = (trackId: string): number => {
    switch (trackId) {
      case "V2": return 1;
      case "V3": return 2;
      case "V4": return 3;
      case "A1": return -1;
      case "A2": return -2;
      case "A3": return -3;
      case "A4": return -4;
      default: return 1;
    }
  };

  // Attach secondary track clips onto the first covering V1 spine item (or a root gap)
  const attachedSecondaryIds = new Set<string>();
  const spineItems: string[] = [];
  let cursorMs = 0;

  for (const clip of v1Clips) {
    if (clip.startMs > cursorMs) {
      const gapDur = clip.startMs - cursorMs;
      spineItems.push(
        `            <gap name="Gap" offset="${msToFcpxmlTime(cursorMs, fps)}" duration="${msToFcpxmlTime(gapDur, fps)}" start="0s"/>`,
      );
    }
    const refId = refByAssetId.get(clip.assetId!) ?? "r2";
    const meta = input.assetMetaById.get(clip.assetId!);
    const clipName = xmlEscape(meta?.title ?? clip.id.slice(0, 8));
    const offset = msToFcpxmlTime(clip.startMs, fps);
    const start = msToFcpxmlTime(clip.sourceMs, fps);
    const dur = msToFcpxmlTime(clip.durationMs, fps);

    const children: string[] = [];
    // Attach timeline markers falling inside this V1 clip
    for (const marker of input.composition.markers) {
      if (marker.timeMs >= clip.startMs && marker.timeMs < clip.startMs + clip.durationMs) {
        const localStart = msToFcpxmlTime(clip.sourceMs + (marker.timeMs - clip.startMs), fps);
        children.push(`              <marker start="${localStart}" duration="1/${fps}s" value="${xmlEscape(marker.label)}"/>`);
      }
    }
    // Attach secondary audio/video clips starting within this V1 clip
    for (const sec of secondaryClips) {
      if (attachedSecondaryIds.has(sec.id)) continue;
      if (sec.startMs >= clip.startMs && sec.startMs < clip.startMs + clip.durationMs) {
        attachedSecondaryIds.add(sec.id);
        const secRef = refByAssetId.get(sec.assetId!);
        if (!secRef) continue;
        const secMeta = input.assetMetaById.get(sec.assetId!);
        const secName = xmlEscape(secMeta?.title ?? sec.trackId);
        const relOffset = msToFcpxmlTime(clip.sourceMs + (sec.startMs - clip.startMs), fps);
        children.push(
          `              <asset-clip name="${secName}" ref="${secRef}" lane="${laneForTrack(sec.trackId)}" offset="${relOffset}" start="${msToFcpxmlTime(sec.sourceMs, fps)}" duration="${msToFcpxmlTime(sec.durationMs, fps)}" role="${sec.trackId.startsWith("A") ? "dialogue" : "video"}"/>`,
        );
      }
    }

    if (children.length > 0) {
      spineItems.push(
        `            <asset-clip name="${clipName}" ref="${refId}" offset="${offset}" start="${start}" duration="${dur}" format="r1">\n`
        + `${children.join("\n")}\n`
        + `            </asset-clip>`,
      );
    } else {
      spineItems.push(
        `            <asset-clip name="${clipName}" ref="${refId}" offset="${offset}" start="${start}" duration="${dur}" format="r1"/>`,
      );
    }
    cursorMs = Math.max(cursorMs, clip.startMs + clip.durationMs);
  }

  // Any remaining secondary clips (e.g. audio-only timeline) attach to a root gap
  const unattached = secondaryClips.filter((c) => !attachedSecondaryIds.has(c.id));
  if (unattached.length > 0 || spineItems.length === 0) {
    const gapChildren = unattached.map((sec) => {
      const secRef = refByAssetId.get(sec.assetId!);
      if (!secRef) return "";
      const secMeta = input.assetMetaById.get(sec.assetId!);
      return `              <asset-clip name="${xmlEscape(secMeta?.title ?? sec.trackId)}" ref="${secRef}" lane="${laneForTrack(sec.trackId)}" offset="${msToFcpxmlTime(sec.startMs, fps)}" start="${msToFcpxmlTime(sec.sourceMs, fps)}" duration="${msToFcpxmlTime(sec.durationMs, fps)}" role="${sec.trackId.startsWith("A") ? "dialogue" : "video"}"/>`;
    }).filter(Boolean);
    const gapDur = msToFcpxmlTime(Math.max(1000, totalMs - cursorMs), fps);
    if (gapChildren.length > 0) {
      spineItems.push(
        `            <gap name="Base" offset="${msToFcpxmlTime(cursorMs, fps)}" duration="${gapDur}" start="0s">\n`
        + `${gapChildren.join("\n")}\n`
        + `            </gap>`,
      );
    } else if (spineItems.length === 0) {
      spineItems.push(`            <gap name="Empty" offset="0s" duration="1s" start="0s"/>`);
    }
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<!DOCTYPE fcpxml>",
    '<fcpxml version="1.10">',
    "  <resources>",
    `    <format id="r1" name="FFVideoFormat${height}p${fps}" frameDuration="1/${fps}s" width="${width}" height="${height}" colorSpace="1-1-1 (Rec. 709)"/>`,
    ...assetNodes,
    "  </resources>",
    "  <library>",
    `    <event name="${title}">`,
    `      <project name="${title}">`,
    `        <sequence format="r1" duration="${msToFcpxmlTime(totalMs, fps)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">`,
    "          <spine>",
    ...spineItems,
    "          </spine>",
    "        </sequence>",
    "      </project>",
    "    </event>",
    "  </library>",
    "</fcpxml>",
    "",
  ].join("\n");
}

/**
 * Generates a standard CMX 3600 EDL cut list for V1 primary storyline clips
 * for round-trip conform in DaVinci Resolve, Premiere Pro, or Avid Media Composer.
 */
export function buildCmx3600Edl(input: {
  storyTitle: string;
  composition: Composition;
  assetMetaById: ReadonlyMap<string, NleAssetMeta>;
}): string {
  const fps = input.composition.fps ?? 30;
  const cleanTitle = (input.storyTitle || "KISALORA_EDIT").replace(/[^A-Za-z0-9 _-]/g, "").slice(0, 64) || "KISALORA_EDIT";
  const lines: string[] = [
    `TITLE: ${cleanTitle}`,
    "FCM: NON-DROP FRAME",
    "",
  ];

  const v1Clips = input.composition.clips
    .filter((c) => c.trackId === "V1" && Boolean(c.assetId) && !c.disabled)
    .sort((a, b) => a.startMs - b.startMs);

  v1Clips.forEach((clip, idx) => {
    const eventNo = String(idx + 1).padStart(3, "0");
    const meta = input.assetMetaById.get(clip.assetId!);
    const reel = (meta?.id.replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || `CLIP${eventNo}`).toUpperCase().padEnd(8, " ");
    const srcIn = msToSmpte(clip.sourceMs, fps);
    const srcOut = msToSmpte(clip.sourceMs + Math.round(clip.durationMs * clip.speed), fps);
    const recIn = msToSmpte(clip.startMs, fps);
    const recOut = msToSmpte(clip.startMs + clip.durationMs, fps);
    lines.push(`${eventNo}  ${reel} V     C        ${srcIn} ${srcOut} ${recIn} ${recOut}`);
    lines.push(`* FROM CLIP NAME: ${meta?.fileName ?? `${clip.assetId}.mp4`}`);
    lines.push("");
  });

  return lines.join("\n");
}
