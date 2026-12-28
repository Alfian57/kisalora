"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  TRAILER_PRESET_CATALOG,
  trailerAspectRatios,
  type TrailerAspectRatio,
  type TrailerMode,
  type TrailerPreset,
} from "@/modules/trailer/contracts";
import { studioPath } from "@/modules/universe/preferences";
import css from "../production.module.css";

type TrailerRow = {
  id: string;
  storyId: string | null;
  storyTitle: string | null;
  mode: string;
  preset: string;
  aspectRatio: string;
  targetDurationSec: number;
  status: string;
  createdAt: string;
};

export function TrailerStudio({
  universeId,
  universeName,
  path,
  editable,
  visualCount,
  audioCount,
  stories,
  initialTrailers,
  heading,
}: {
  universeId: string;
  universeName: string;
  path: string;
  editable: boolean;
  visualCount: number;
  audioCount: number;
  stories: Array<{ id: string; title: string }>;
  initialTrailers: TrailerRow[];
  heading: string;
}) {
  const locale = useLocale();
  const isId = locale === "id";
  const t = useTranslations("trailer");
  const router = useRouter();

  const [trailers, setTrailers] = useState<TrailerRow[]>(initialTrailers);
  const [preset, setPreset] = useState<TrailerPreset>("higgsfield_hype");
  const [mode, setMode] = useState<TrailerMode>(visualCount > 0 ? "remix_existing" : "generate_fresh");
  const [aspectRatio, setAspectRatio] = useState<TrailerAspectRatio>("9:16");
  const [targetDurationSec, setTargetDurationSec] = useState(15);
  const [autoMode, setAutoMode] = useState(true);
  const [includeKineticTitles, setIncludeKineticTitles] = useState(true);
  const [tagline, setTagline] = useState("");
  const [ctaText, setCtaText] = useState("");
  const [sourceStoryId, setSourceStoryId] = useState(stories[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [lastCreatedStoryId, setLastCreatedStoryId] = useState<string | null>(null);

  async function handleGenerate(event: FormEvent) {
    event.preventDefault();
    if (!editable || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/trailer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          preset,
          aspectRatio,
          targetDurationSec,
          autoMode,
          includeKineticTitles,
          tagline: tagline.trim(),
          ctaText: ctaText.trim(),
          sourceStoryId: sourceStoryId || null,
          language: isId ? "id" : "en",
        }),
      });
      if (!res.ok) {
        notifyError(t("generateFailed"));
        return;
      }
      const json = (await res.json()) as {
        data: {
          trailer: TrailerRow;
          storyId: string;
          storyTitle: string;
          beatCount: number;
        };
      };
      setLastCreatedStoryId(json.data.storyId);
      setTrailers((prev) => [{ ...json.data.trailer, storyTitle: json.data.storyTitle }, ...prev]);
      notifySuccess(t("generateSuccess", { beats: json.data.beatCount }));
      router.refresh();
    } catch {
      notifyError(t("generateFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={css.workspace} style={{ padding: "1.25rem", display: "grid", gap: "1.25rem", alignContent: "start" }}>
      <header className={css.tools}>
        <Icon name="film" size={20} />
        <div>
          <h1 style={{ margin: 0 }}>{heading}</h1>
          <p className={css.muted} style={{ margin: "2px 0 0" }}>{t("subtitle", { name: universeName })}</p>
        </div>
        <span className={css.grow} />
        <span className={css.muted}>{t("mediaReady", { visuals: visualCount, audio: audioCount })}</span>
      </header>

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.3fr) minmax(0, 1fr)", gap: "1.25rem", alignItems: "start" }}>
        <form className={css.panel} onSubmit={handleGenerate} style={{ display: "grid", gap: "1rem", padding: "1.15rem" }}>
          <div style={{ display: "grid", gap: "0.5rem" }}>
            <FieldCaption required>{t("presetLabel")}</FieldCaption>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "0.65rem" }}>
              {TRAILER_PRESET_CATALOG.map((item) => {
                const selected = preset === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    className={selected ? css.primary : css.btn}
                    style={{ textAlign: "left", display: "grid", gap: "0.25rem", padding: "0.75rem", height: "auto" }}
                    onClick={() => {
                      setPreset(item.code);
                      if (autoMode) {
                        setAspectRatio(item.defaultAspectRatio);
                        setTargetDurationSec(item.defaultDurationSec);
                      }
                    }}
                  >
                    <strong>{isId ? item.labelId : item.labelEn}</strong>
                    <small style={{ opacity: 0.85, fontWeight: 400 }}>
                      {isId ? item.descriptionId : item.descriptionEn}
                    </small>
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "0.75rem" }}>
            <label>
              <FieldCaption>{t("modeLabel")}</FieldCaption>
              <select value={mode} disabled={busy} onChange={(e) => setMode(e.target.value as TrailerMode)}>
                <option value="remix_existing">{t("modes.remix_existing")}</option>
                <option value="generate_fresh">{t("modes.generate_fresh")}</option>
              </select>
            </label>

            <label>
              <FieldCaption>{t("aspectLabel")}</FieldCaption>
              <select value={aspectRatio} disabled={busy || autoMode} onChange={(e) => setAspectRatio(e.target.value as TrailerAspectRatio)}>
                {trailerAspectRatios.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </label>

            <label>
              <FieldCaption>{t("durationLabel")}</FieldCaption>
              <input
                type="number"
                min={10}
                max={60}
                value={targetDurationSec}
                disabled={busy || autoMode}
                onChange={(e) => setTargetDurationSec(Math.max(10, Math.min(60, Number(e.target.value) || 15)))}
              />
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
            <label>
              <FieldCaption>{t("taglineLabel")}</FieldCaption>
              <input
                maxLength={160}
                value={tagline}
                disabled={busy}
                placeholder={t("taglinePlaceholder")}
                onChange={(e) => setTagline(e.target.value)}
              />
            </label>
            <label>
              <FieldCaption>{t("ctaLabel")}</FieldCaption>
              <input
                maxLength={80}
                value={ctaText}
                disabled={busy}
                placeholder={t("ctaPlaceholder")}
                onChange={(e) => setCtaText(e.target.value)}
              />
            </label>
          </div>

          {stories.length > 0 && (
            <label>
              <FieldCaption>{t("sourceStoryLabel")}</FieldCaption>
              <select value={sourceStoryId} disabled={busy} onChange={(e) => setSourceStoryId(e.target.value)}>
                <option value="">{t("allProjectMedia")}</option>
                {stories.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
              </select>
            </label>
          )}

          <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
            <label style={{ display: "flex", gap: "0.45rem", alignItems: "center", fontSize: "0.88rem" }}>
              <input type="checkbox" checked={autoMode} disabled={busy} onChange={(e) => setAutoMode(e.target.checked)} />
              <span>{t("autoModeToggle")}</span>
            </label>
            <label style={{ display: "flex", gap: "0.45rem", alignItems: "center", fontSize: "0.88rem" }}>
              <input type="checkbox" checked={includeKineticTitles} disabled={busy} onChange={(e) => setIncludeKineticTitles(e.target.checked)} />
              <span>{t("kineticTitlesToggle")}</span>
            </label>
          </div>

          <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "center" }}>
            <button type="submit" className={css.primary} disabled={!editable || busy}>
              <Icon name="sparkles" size={15} />
              {busy ? t("generating") : t("generateAction")}
            </button>
            {lastCreatedStoryId && (
              <>
                <Link className={css.btn} href={studioPath(path, "edit", lastCreatedStoryId)}>
                  <Icon name="scissors" size={14} />{t("openInSequencer")}
                </Link>
                <Link className={css.btn} href={studioPath(path, "storyboard", lastCreatedStoryId)}>
                  <Icon name="storyboard" size={14} />{t("openStoryboard")}
                </Link>
              </>
            )}
          </div>
        </form>

        <section className={css.panel} style={{ display: "grid", gap: "0.75rem", padding: "1.15rem" }}>
          <h2 style={{ margin: 0, fontSize: "1rem" }}>{t("historyTitle")} ({trailers.length})</h2>
          {trailers.length === 0 ? (
            <p className={css.muted} style={{ margin: 0 }}>{t("historyEmpty")}</p>
          ) : (
            <div style={{ display: "grid", gap: "0.65rem" }}>
              {trailers.map((item) => (
                <article key={item.id} className={css.tight} style={{ border: "1px solid var(--studio-border)", borderRadius: 10, padding: "0.75rem" }}>
                  <div className={css.row}>
                    <strong>{item.storyTitle ?? item.preset}</strong>
                    <span className={css.muted} style={{ marginLeft: "auto", fontSize: "0.8rem" }}>
                      {item.aspectRatio} · {item.targetDurationSec}s
                    </span>
                  </div>
                  <small className={css.muted}>{formatAppDateTime(item.createdAt, isId ? "id" : "en")}</small>
                  {item.storyId && (
                    <div className={css.row} style={{ marginTop: "0.5rem" }}>
                      <Link className={css.btn} href={studioPath(path, "edit", item.storyId)}>
                        <Icon name="scissors" size={13} />{t("openInSequencer")}
                      </Link>
                      <Link className={css.btn} href={studioPath(path, "storyboard", item.storyId)}>
                        <Icon name="storyboard" size={13} />{t("openStoryboard")}
                      </Link>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </section>
  );
}
