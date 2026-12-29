"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { ConfirmationButton } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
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
import trailer from "./trailer-studio.module.css";

type TrailerRow = {
  id: string;
  title?: string;
  storyId: string | null;
  storyTitle: string | null;
  storyDeleted?: boolean;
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
  pagination,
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
  pagination: { page: number; totalPages: number; total: number; limit: number };
  heading: string;
}) {
  const locale = useLocale();
  const isId = locale === "id";
  const t = useTranslations("trailer");
  const router = useRouter();

  const [trailers, setTrailers] = useState<TrailerRow[]>(initialTrailers);
  const [prevInitial, setPrevInitial] = useState<TrailerRow[]>(initialTrailers);
  if (initialTrailers !== prevInitial) {
    setPrevInitial(initialTrailers);
    setTrailers(initialTrailers);
  }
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
  const selectedPreset = TRAILER_PRESET_CATALOG.find((item) => item.code === preset);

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

  async function handleDelete(trailerId: string) {
    if (!editable) return;
    try {
      const res = await fetch(
        `/api/v1/universes/${encodeURIComponent(universeId)}/trailer/${encodeURIComponent(trailerId)}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        notifyError(t("deleteFailed"));
        return t("deleteFailed");
      }
      setTrailers((prev) => prev.filter((item) => item.id !== trailerId));
      notifySuccess(t("deleteSuccess"));
      router.refresh();
    } catch {
      notifyError(t("deleteFailed"));
      return t("deleteFailed");
    }
  }

  return (
    <section className={`${css.workspace} ${trailer.workspace}`}>
      <header className={css.tools}>
        <Icon name="film" size={20} />
        <div className={trailer.headingGroup}>
          <h1>{heading}</h1>
          <p className={css.muted}>{t("subtitle", { name: universeName })}</p>
        </div>
        <span className={css.grow} />
        <span className={trailer.mediaSummary}>{t("mediaReady", { visuals: visualCount, audio: audioCount })}</span>
      </header>

      <div className={trailer.layout}>
        <form className={`${css.panel} ${trailer.card}`} onSubmit={handleGenerate}>
          <div className={trailer.presetGroup}>
            <FieldCaption required>{t("presetLabel")}</FieldCaption>
            <div className={trailer.presets} role="group" aria-label={t("presetLabel")}>
              {TRAILER_PRESET_CATALOG.map((item) => {
                const selected = preset === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    className={trailer.preset}
                    aria-pressed={selected}
                    disabled={busy || !editable}
                    onClick={() => {
                      setPreset(item.code);
                      if (autoMode) {
                        setAspectRatio(item.defaultAspectRatio);
                        setTargetDurationSec(item.defaultDurationSec);
                      }
                    }}
                  >
                    <strong>{isId ? item.labelId : item.labelEn}</strong>

                  </button>
                );
              })}
            </div>
            {selectedPreset && <p className={trailer.hint}>{isId ? selectedPreset.descriptionId : selectedPreset.descriptionEn}</p>}
          </div>

          <div className={trailer.fields}>
            <label>
              <FieldCaption required>{t("modeLabel")}</FieldCaption>
              <select required value={mode} disabled={busy} onChange={(e) => setMode(e.target.value as TrailerMode)}>
                <option value="remix_existing">{t("modes.remix_existing")}</option>
                <option value="generate_fresh">{t("modes.generate_fresh")}</option>
              </select>
            </label>

            <label>
              <FieldCaption required>{t("aspectLabel")}</FieldCaption>
              <select required value={aspectRatio} disabled={busy || autoMode} onChange={(e) => setAspectRatio(e.target.value as TrailerAspectRatio)}>
                {trailerAspectRatios.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </label>

            <label>
              <FieldCaption required>{t("durationLabel")}</FieldCaption>
              <input placeholder="15"
                type="number"
                required
                min={10}
                max={60}
                value={targetDurationSec}
                disabled={busy || autoMode}
                onChange={(e) => setTargetDurationSec(Math.max(10, Math.min(60, Number(e.target.value) || 15)))}
              />
            </label>
          </div>

          <div className={trailer.fields}>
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

          <div className={trailer.toggles}>
            <label className={trailer.toggleRow}>
              <input type="checkbox" checked={autoMode} disabled={busy} onChange={(e) => setAutoMode(e.target.checked)} />
              <span>{t("autoModeToggle")}</span>
            </label>
            <label className={trailer.toggleRow}>
              <input type="checkbox" checked={includeKineticTitles} disabled={busy} onChange={(e) => setIncludeKineticTitles(e.target.checked)} />
              <span>{t("kineticTitlesToggle")}</span>
            </label>
          </div>

          <div className={trailer.actions}>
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

        <section className={`${css.panel} ${trailer.card}`}>
          <h2 className={trailer.historyTitle}>{t("historyTitle")} ({Math.max(pagination.total, trailers.length)})</h2>
          {trailers.length === 0 ? (
            <StudioHubEmpty embedded headingLevel={3} icon="film" title={t("historyTitle")} description={t("historyEmpty")} />
          ) : (
            <>
              <div className={trailer.historyList}>
                {trailers.map((item) => (
                  <article key={item.id} className={trailer.historyItem}>
                    <div className={css.row}>
                      <strong>{item.storyTitle ?? item.title ?? item.preset}</strong>
                      <span className={`${css.muted} ${trailer.historyMeta}`}>
                        {item.aspectRatio} · {item.targetDurationSec}s
                      </span>
                    </div>
                    <small className={css.muted}>{formatAppDateTime(item.createdAt, isId ? "id" : "en")}</small>
                    {item.storyDeleted && (
                      <small className={css.muted} role="status">{t("storyDeletedBadge")}</small>
                    )}
                    <div className={`${css.row} ${trailer.historyActions}`}>
                      {item.storyId && !item.storyDeleted && (
                        <>
                          <Link className={css.btn} href={studioPath(path, "edit", item.storyId)}>
                            <Icon name="scissors" size={13} />{t("openInSequencer")}
                          </Link>
                          <Link className={css.btn} href={studioPath(path, "storyboard", item.storyId)}>
                            <Icon name="storyboard" size={13} />{t("openStoryboard")}
                          </Link>
                        </>
                      )}
                      {editable && (
                        <ConfirmationButton
                          className={css.btn}
                          label={t("deleteHistory")}
                          message={t("deleteHistoryConfirm")}
                          subject={item.storyTitle ?? item.title ?? item.preset}
                          onConfirm={() => handleDelete(item.id)}
                        />
                      )}
                    </div>
                  </article>
                ))}
              </div>
              <StudioPagination
                compact
                page={pagination.page}
                totalPages={pagination.totalPages}
                total={pagination.total}
                pageSize={pagination.limit}
                itemCount={trailers.length}
              />
            </>
          )}
        </section>
      </div>
    </section>
  );
}
