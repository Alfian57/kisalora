"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { timecode } from "@/modules/timeline/editing";
import type { EditorEpisodeSummary } from "@/modules/timeline/episodes";
import { requestError } from "../../../../../studio-actions";
import type { EditorProps } from "./editor-types";
import type { TimelineState } from "./use-timeline";
import styles from "./editor.module.css";

function formatEpTag(ep: Pick<EditorEpisodeSummary, "season" | "episode">): string {
  return ep.season && ep.episode ? `S${ep.season} E${ep.episode}` : "";
}

export function EpisodeSwitcher({ project, timeline }: {
  project: EditorProps;
  timeline: TimelineState;
}) {
  const t = useTranslations("editor");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const current = project.episodes.find((ep) => ep.id === project.storyId);
  const canCreate = project.canEdit && !project.archived && project.episodes.length < project.limits.stories;
  const atLimit = project.canEdit && !project.archived && project.episodes.length >= project.limits.stories;

  useEffect(() => {
    if (!open) return;
    function onOutside(event: MouseEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function flushBeforeLeave(): Promise<boolean> {
    if (!project.canEdit) return true;
    if (timeline.status === "conflict" || timeline.status === "recovery") {
      notifyError(t("switchSaveFailed"));
      return false;
    }
    if (timeline.status !== "saved") {
      const saved = await timeline.flush();
      if (!saved) {
        notifyError(t("switchSaveFailed"));
        return false;
      }
    }
    return true;
  }

  async function switchEpisode(targetId: string) {
    if (targetId === project.storyId || switchingTo) {
      setOpen(false);
      return;
    }
    setSwitchingTo(targetId);
    const ok = await flushBeforeLeave();
    setSwitchingTo(null);
    if (!ok) return;
    setOpen(false);
    const suffix = project.mode === "edit" ? "" : `?mode=${project.mode}`;
    router.push(`${project.path}/stories/${targetId}/sequencer${suffix}`);
  }

  const currentTag = current ? formatEpTag(current) : "";

  return (
    <div ref={wrapRef} className={styles.episodeWrap}>
      <Tooltip content={t("switchEpisode")} wrapDisabled>
        <button
          type="button"
          className={styles.episodeTrigger}
          aria-expanded={open}
          aria-haspopup="menu"
          disabled={Boolean(switchingTo)}
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name="film" size={14} />
          <span className={styles.episodeTriggerLabel}>
            {switchingTo
              ? t("savingBeforeSwitch")
              : `${currentTag ? `${currentTag} · ` : ""}${project.storyTitle}`}
          </span>
          <Icon name="chevronDown" size={13} />
        </button>
      </Tooltip>

      {open && (
        <div className={styles.episodeMenu} role="menu" aria-label={t("episodesList")}>
          <div className={styles.episodeMenuHead}>{t("episodesList")}</div>
          <div className={styles.episodeMenuList}>
            {project.episodes.map((ep) => {
              const active = ep.id === project.storyId;
              const tag = formatEpTag(ep);
              return (
                <button
                  key={ep.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={styles.episodeOption}
                  data-active={active || undefined}
                  disabled={Boolean(switchingTo)}
                  onClick={() => void switchEpisode(ep.id)}
                >
                  <span className={styles.episodeOptionTop}>
                    <strong>{tag ? `${tag} · ` : ""}{ep.title}</strong>
                    {active && <Icon name="check" size={14} />}
                  </span>
                  <span className={styles.episodeOptionMeta}>
                    {ep.hasTimeline
                      ? `${t("episodeClips", { count: ep.clipCount })} · ${timecode(ep.durationMs)}`
                      : t("episodeEmpty")}
                  </span>
                </button>
              );
            })}
          </div>

          {canCreate && (
            <div className={styles.episodeMenuFoot}>
              <button
                type="button"
                className={styles.episodeCreateBtn}
                onClick={() => { setOpen(false); setCreateOpen(true); }}
              >
                <Icon name="plus" size={14} />{t("newEpisode")}
              </button>
            </div>
          )}

          {atLimit && (
            <div className={styles.episodeMenuNote}>
              {t("episodeLimitNotice", { limit: project.limits.stories })}
            </div>
          )}
        </div>
      )}

      {createOpen && (
        <NewEpisodeDialog
          project={project}
          flushBeforeLeave={flushBeforeLeave}
          onClose={() => setCreateOpen(false)}
        />
      )}
    </div>
  );
}

function NewEpisodeDialog({ project, flushBeforeLeave, onClose }: {
  project: EditorProps;
  flushBeforeLeave: () => Promise<boolean>;
  onClose: () => void;
}) {
  const t = useTranslations("editor");
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const maxSeason = Math.max(1, ...project.episodes.map((ep) => ep.season ?? 1));
  const sameSeasonEps = project.episodes.filter((ep) => (ep.season ?? 1) === maxSeason);
  const nextEpNumber = Math.max(0, ...sameSeasonEps.map((ep) => ep.episode ?? 0)) + 1;

  const [title, setTitle] = useState("");
  const [season, setSeason] = useState(String(maxSeason));
  const [episode, setEpisode] = useState(String(nextEpNumber));
  const [synopsis, setSynopsis] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const el = dialogRef.current;
    if (el && !el.open) el.showModal();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !title.trim()) return;
    setBusy(true);
    setError("");
    try {
      const savedCurrent = await flushBeforeLeave();
      if (!savedCurrent) {
        setError(t("switchSaveFailed"));
        return;
      }
      const parsedSeason = Number(season);
      const parsedEpisode = Number(episode);
      const body: Record<string, unknown> = {
        title: title.trim(),
        synopsis: synopsis.trim(),
      };
      if (Number.isInteger(parsedSeason) && parsedSeason > 0 && Number.isInteger(parsedEpisode) && parsedEpisode > 0) {
        body.season = parsedSeason;
        body.episode = parsedEpisode;
      }

      const response = await fetch(`/api/v1/universes/${project.projectId}/stories`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const code = await requestError(response);
        setError(
          code === "PLAN_LIMIT_REACHED"
            ? t("episodeLimitNotice", { limit: project.limits.stories })
            : t("error"),
        );
        return;
      }
      const json = (await response.json()) as { data: { id: string } };
      notifySuccess(t("newEpisode"));
      onClose();
      router.push(`${project.path}/stories/${json.data.id}/sequencer`);
    } catch {
      setError(t("error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkspaceDialog ref={dialogRef} wide busy={busy} title={t("newEpisodeTitle")} onClose={onClose}>
      <form onSubmit={submit} style={{ display: "grid", gap: 12, marginTop: 12 }}>
        <div className={dialogStyles.cols3}>
          <label style={{ display: "grid", gap: 5, fontSize: 12, color: "var(--studio-muted)" }}>
            <FieldCaption required>{t("episodeTitleLabel")}</FieldCaption>
            <input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)}
              placeholder={t("episodeTitlePlaceholder")} disabled={busy}
              style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #454c50", background: "var(--studio-bg)", color: "var(--studio-text)" }} />
          </label>
          <label style={{ display: "grid", gap: 5, fontSize: 12, color: "var(--studio-muted)" }}>
            <FieldCaption>{t("episodeSeason")}</FieldCaption>
            <input type="number" min={1} max={999} value={season} onChange={(e) => setSeason(e.target.value)} disabled={busy}
              style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #454c50", background: "var(--studio-bg)", color: "var(--studio-text)" }} />
          </label>
          <label style={{ display: "grid", gap: 5, fontSize: 12, color: "var(--studio-muted)" }}>
            <FieldCaption>{t("episodeNumber")}</FieldCaption>
            <input type="number" min={1} max={999} value={episode} onChange={(e) => setEpisode(e.target.value)} disabled={busy}
              style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #454c50", background: "var(--studio-bg)", color: "var(--studio-text)" }} />
          </label>
        </div>
        <label style={{ display: "grid", gap: 5, fontSize: 12, color: "var(--studio-muted)" }}>
          <FieldCaption>{t("episodeSynopsis")}</FieldCaption>
          <textarea rows={3} maxLength={1000} value={synopsis} onChange={(e) => setSynopsis(e.target.value)} disabled={busy}
            style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #454c50", background: "var(--studio-bg)", color: "var(--studio-text)", resize: "vertical" }} />
        </label>
        {error && <p className={dialogStyles.error} role="alert">{error}</p>}
        <div className={dialogStyles.actions}>
          <button type="button" onClick={onClose} disabled={busy}
            style={{ padding: "8px 13px", borderRadius: 7, border: "1px solid var(--studio-border)", background: "var(--studio-raised)", color: "var(--studio-text)", fontWeight: 600 }}>
            {t("cancel")}
          </button>
          <button type="submit" disabled={busy}
            style={{ padding: "8px 14px", borderRadius: 7, border: "none", background: "var(--studio-accent)", color: "#182019", fontWeight: 700 }}>
            {t("createAndOpen")}
          </button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
