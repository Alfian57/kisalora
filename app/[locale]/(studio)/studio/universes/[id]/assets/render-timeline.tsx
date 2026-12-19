"use client";

import Image from "next/image";
import { useState } from "react";
import type messages from "@/messages/en.json";
import { FieldCaption } from "@/app/form-fields";
import styles from "@/app/workspace.module.css";

export type Media = { id: string; name: string; assetType: "image" | "audio" | "video"; durationMs: number | null };
export type Clip = { key: string; assetId: string; start: number; end: number };
export type Track = { key: string; assetId: string; start: number; end: number; gain: number };
export type Caption = { key: string; start: number; end: number; text: string };
type Copy = typeof messages.renderExport;

export function newClip(asset: Media): Clip {
  return { key: crypto.randomUUID(), assetId: asset.id, start: 0, end: Math.min(5, (asset.durationMs ?? 5000) / 1000) };
}

function NumberInput({ name, value, change, min = 0, max, step = 0.001 }: {
  name: string; value: number; change: (value: number) => void; min?: number; max: number; step?: number;
}) {
  return <label><FieldCaption required>{name}</FieldCaption>
    <input type="number" placeholder="0" required value={Number.isFinite(value) ? value : ""} min={min} max={max} step={step}
      onChange={(event) => change(event.currentTarget.valueAsNumber)} />
  </label>;
}

function AssetSelect({ label, placeholder, value, assets, change }: {
  label: string; placeholder: string; value: string; assets: Media[]; change: (asset: Media) => void;
}) {
  return <label><FieldCaption required>{label}</FieldCaption>
    <select value={value} required onChange={(event) => {
      const selected = assets.find((asset) => asset.id === event.target.value);
      if (selected) change(selected);
    }}>
      <option value="" disabled>{placeholder}</option>
      {assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
    </select>
  </label>;
}

export function ClipEditor({ clips, setClips, assets, copy, limit }: {
  clips: Clip[]; setClips: (clips: Clip[]) => void; assets: Media[]; copy: Copy; limit: number;
}) {
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const preview = clips.find((clip) => clip.key === previewKey);
  const source = assets.find((asset) => asset.id === preview?.assetId);
  return <fieldset className={styles.form}>
    <legend>{copy.clips}</legend>
    {clips.map((clip, index) => {
      const max = (assets.find((asset) => asset.id === clip.assetId)?.durationMs ?? limit * 1000) / 1000;
      const update = (next: Partial<Clip>) => setClips(clips.map((entry) => entry.key === clip.key ? { ...entry, ...next } : entry));
      const move = (offset: number) => {
        const result = [...clips];
        [result[index], result[index + offset]] = [result[index + offset], result[index]];
        setClips(result);
      };
      return <fieldset className={styles.form} key={clip.key}>
        <legend>{copy.clip} {index + 1}</legend>
        <AssetSelect label={copy.source} placeholder={copy.selectAssetPlaceholder} value={clip.assetId} assets={assets} change={(asset) => update({
          assetId: asset.id, start: 0, end: Math.min(5, (asset.durationMs ?? 5000) / 1000),
        })} />
        <NumberInput name={copy.trimStart} value={clip.start} change={(start) => update({ start })} max={max} />
        <NumberInput name={copy.trimEnd} value={clip.end} change={(end) => update({ end })} max={max} min={0.001} />
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={() => setPreviewKey(clip.key)}>{copy.preview}</button>
          <button type="button" className={styles.secondary} disabled={index === 0} onClick={() => move(-1)}>{copy.up}</button>
          <button type="button" className={styles.secondary} disabled={index === clips.length - 1} onClick={() => move(1)}>{copy.down}</button>
          <button type="button" className={styles.secondary} disabled={clips.length === 1}
            onClick={() => setClips(clips.filter((entry) => entry.key !== clip.key))}>{copy.remove}</button>
        </div>
      </fieldset>;
    })}
    <button type="button" className={styles.secondary} disabled={!assets.length || clips.length === 30}
      onClick={() => setClips([...clips, newClip(assets[0])])}>{copy.addClip}</button>
    {preview && source && <div>
      <p>{copy.preview} · {source.name}</p>
      {source.assetType === "video" ? <video key={`${source.id}:${preview.start}:${preview.end}`} controls preload="metadata" className={styles.assetImage}
        src={`/api/v1/assets/${source.id}/content#t=${preview.start},${preview.end}`} />
        : <Image src={`/api/v1/assets/${source.id}/content`} alt={source.name} width={640} height={360} className={styles.assetImage} unoptimized />}
    </div>}
  </fieldset>;
}

export function AudioAndCaptions({ tracks, setTracks, captions, setCaptions, assets, copy, duration }: {
  tracks: Track[]; setTracks: (tracks: Track[]) => void;
  captions: Caption[]; setCaptions: (captions: Caption[]) => void;
  assets: Media[]; copy: Copy; duration: number;
}) {
  return <>
    <fieldset className={styles.form}>
      <legend>{copy.audio}</legend>
      {tracks.map((track, index) => {
        const update = (next: Partial<Track>) => setTracks(tracks.map((entry) => entry.key === track.key ? { ...entry, ...next } : entry));
        return <fieldset className={styles.form} key={track.key}>
          <legend>{copy.audio} {index + 1}</legend>
          <AssetSelect label={copy.source} placeholder={copy.selectAssetPlaceholder} value={track.assetId} assets={assets} change={(asset) => update({ assetId: asset.id })} />
          <NumberInput name={copy.startTime} value={track.start} change={(start) => update({ start })} max={duration} />
          <NumberInput name={copy.endTime} value={track.end} change={(end) => update({ end })} min={0.001} max={duration} />
          <NumberInput name={copy.gain} value={track.gain} change={(gain) => update({ gain })} max={2} step={0.05} />
          <button type="button" className={styles.secondary} onClick={() => setTracks(tracks.filter((entry) => entry.key !== track.key))}>{copy.remove}</button>
        </fieldset>;
      })}
      {assets.length > 0 && <button type="button" className={styles.secondary} disabled={tracks.length === 10 || duration <= 0}
        onClick={() => setTracks([...tracks, { key: crypto.randomUUID(), assetId: assets[0].id, start: 0, end: Math.min(duration, (assets[0].durationMs ?? 5000) / 1000), gain: 1 }])}>{copy.addAudio}</button>}
      {!assets.length && <p>{copy.noAudio}</p>}
    </fieldset>
    <fieldset className={styles.form}>
      <legend>{copy.subtitle}</legend>
      {captions.map((caption, index) => {
        const update = (next: Partial<Caption>) => setCaptions(captions.map((entry) => entry.key === caption.key ? { ...entry, ...next } : entry));
        return <fieldset className={styles.form} key={caption.key}>
          <legend>{copy.subtitle} {index + 1}</legend>
          <label><FieldCaption required>{copy.subtitle}</FieldCaption><input placeholder={copy.subtitlePlaceholder} required maxLength={500} value={caption.text} onChange={(event) => update({ text: event.target.value })} /></label>
          <NumberInput name={copy.startTime} value={caption.start} change={(start) => update({ start })} max={duration} />
          <NumberInput name={copy.endTime} value={caption.end} change={(end) => update({ end })} min={0.001} max={duration} />
          <button type="button" className={styles.secondary} onClick={() => setCaptions(captions.filter((entry) => entry.key !== caption.key))}>{copy.remove}</button>
        </fieldset>;
      })}
      <button type="button" className={styles.secondary} disabled={captions.length === 100 || duration <= 0}
        onClick={() => setCaptions([...captions, { key: crypto.randomUUID(), start: 0, end: Math.min(duration, 5), text: "" }])}>{copy.addSubtitle}</button>
    </fieldset>
  </>;
}
