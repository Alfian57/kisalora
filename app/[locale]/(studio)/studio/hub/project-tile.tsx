"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { DEFAULT_PROJECT_THUMBNAIL_URL } from "@/modules/asset/defaults";
import type { ProjectSummary } from "@/modules/universe/hub";
import { studioPath } from "@/modules/universe/preferences";
import { Dropdown } from "../chrome/dropdown";
import { UniverseStateButton } from "../universe-state-button";
import type { Entry } from "../portfolio/portfolio-data";
import type { SaveTemplateTarget } from "../save-template-dialog";
import { usePreferences, type FolderAction } from "./folder-actions";
import type { PortfolioPublishTarget } from "./portfolio-publish-dialog";
import styles from "./hub.module.css";

export function Cover({ project }: { project: ProjectSummary }) {
  if (project.coverAssetId) {
    return <Image fill unoptimized src={`/api/v1/assets/${project.coverAssetId}/content`} alt="" />;
  }
  return <span className={styles.emptyCover} aria-hidden="true">
    <Image fill src={DEFAULT_PROJECT_THUMBNAIL_URL} sizes="(max-width: 600px) 100vw, 360px" alt="" />
  </span>;
}

export function resumeDestination(base: string, project: ProjectSummary) {
  const path = `${base}/universes/${project.id}`;
  return studioPath(path, project.lastMode ?? "overview", project.lastStoryId);
}

export function ProjectTile({ project, move, onSaveTemplate, portfolioEntry, portfolioPublic = false, onPublishPortfolio, folder }: {
  project: ProjectSummary;
  move: (value: FolderAction) => void;
  onSaveTemplate?: (target: SaveTemplateTarget) => void;
  portfolioEntry?: Entry;
  portfolioPublic?: boolean;
  onPublishPortfolio?: (target: PortfolioPublishTarget) => void;
  folder?: string;
}) {
  const t = useTranslations("hub");
  const tt = useTranslations("templates");
  const pt = useTranslations("portfolio");
  const studio = useTranslations("studio");
  const format = useFormatter();
  const router = useRouter();
  const base = `/${useLocale()}/studio`;
  const path = `${base}/universes/${project.id}`;
  const { save, busy } = usePreferences();
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { id, name, shots, favorite, archivedAt, owned, updatedAt } = project;
  const canLeave = !owned && Boolean(project.directMember);

  async function confirmLeaveProject() {
    if (leaving) return;
    setLeaving(true);
    try {
      const response = await fetch(`/api/v1/universes/${encodeURIComponent(id)}/collaborators/me`, {
        method: "DELETE",
      });
      if (!response.ok) {
        notifyError(t("leaveProjectFailed"));
        return;
      }
      setLeaveOpen(false);
      notifySuccess(t("leaveProjectDone"));
      router.refresh();
    } catch {
      notifyError(t("leaveProjectFailed"));
    } finally {
      setLeaving(false);
    }
  }
  const active = !archivedAt;
  const label = t(favorite ? "unfavorite" : "favorite", { name });
  const cover = <><Cover project={project} />
    {shots.total > 0 && (
      <Tooltip content={t("approved", { count: shots.approved, total: shots.total })} side="top">
        <span className={styles.approvals}>
          <Icon name="check" size={14} />{shots.approved} / {shots.total}
        </span>
      </Tooltip>
    )}
  </>;

  return <article className={styles.card} draggable={active}
    onDragStart={(event) => {
      event.dataTransfer.setData("application/x-kisalora-project", project.id);
      event.dataTransfer.effectAllowed = "move";
    }}>
    <Link prefetch={false} href={path} className={styles.thumbnail} draggable={false}
      aria-label={shots.total > 0 ? `${t("open")} · ${name} · ${shots.approved} / ${shots.total}` : `${t("open")} · ${name}`}>{cover}</Link>
    <div className={styles.cardText}>
      <div className={styles.cardHeading}>
        <h3><Link prefetch={false} href={path}>{name}</Link></h3>
        {active && (
          <Tooltip content={label} side="top">
            <button type="button" className={styles.star} aria-label={label} aria-pressed={!!favorite}
              disabled={busy} onClick={() => save(id, { favorite: !favorite })}><Icon name="star" size={16} filled={!!favorite} /></button>
          </Tooltip>
        )}
        {active && <Dropdown label={t("options", { name })} align="end" summary={<Icon name="more" />}>
          <Link prefetch={false} href={path}><Icon name="home" />{t("open")}</Link>
          <button type="button" onClick={() => move({ action: "move", project })}><Icon name="folder" />{t("move")}</button>
          {owned && <Link prefetch={false} href={`${path}/settings`}><Icon name="settings" />{t("settings")}</Link>}
          {owned && onSaveTemplate && <button type="button" onClick={() => onSaveTemplate({
            id, name, genre: project.genre,
          })}><Icon name="copy" />{tt("saveAsTemplate")}</button>}
          {owned && onPublishPortfolio && <button type="button" onClick={() => onPublishPortfolio({
            id, name, entry: portfolioEntry,
          })}><Icon name="globe" />{portfolioEntry ? pt("manageProjectPreview") : pt("publishProjectAction")}</button>}
          {owned && <UniverseStateButton action="archive" destination={base} failed={studio("unavailable")} id={id} label={studio("archive")} />}
          {owned && <UniverseStateButton action="delete" confirmation={{ message: studio("confirmTrash"), subject: name }}
            destination={base} failed={studio("unavailable")} id={id} label={studio("trash")} />}
          {canLeave && <button type="button" onClick={() => setLeaveOpen(true)}><Icon name="logout" />{t("leaveProject")}</button>}
        </Dropdown>}
      </div>
      {canLeave && leaveOpen && (
        <ConfirmationDialog
          title={t("leaveProject")}
          message={t("leaveProjectConfirm")}
          subject={name}
          label={t("leaveProject")}
          destructive
          onClose={() => setLeaveOpen(false)}
          onConfirm={() => confirmLeaveProject()}
        />
      )}
      <p className={styles.cardLine}>
        {!owned && <span>{studio("sharedProject")}</span>}
        {folder && <Tooltip content={folder} side="top"><span><Icon name="folder" size={13} />{folder}</span></Tooltip>}
        <span>{t("storyCount", { count: project.storyCount })}</span>
        <span>{t("characterCount", { count: project.characterCount })}</span>
      </p>
      <time dateTime={updatedAt.toISOString()}>{studio("updated", {
        date: format.dateTime(updatedAt, { dateStyle: "medium", timeZone: "Asia/Jakarta" }),
      })}</time>
      {!active && owned && <div className={styles.cardActions}>
        {portfolioPublic && portfolioEntry?.published && <p>{pt("restorePublicWarning")}</p>}
        <UniverseStateButton action="restore" destination={base} failed={studio("unavailable")} id={id} label={studio("restore")} />
        {portfolioEntry?.published && <UniverseStateButton action="restore" restorePrivate destination={base}
          failed={studio("unavailable")} id={id} label={pt("restorePrivate")} />}
        <UniverseStateButton action="delete" confirmation={{ message: studio("confirmTrash"), subject: name }}
          destination={base} failed={studio("unavailable")} id={id} label={studio("trash")} />
      </div>}
    </div>
  </article>;
}

export function ContinueProject({ project, onCreateProject }: {
  project?: ProjectSummary;
  onCreateProject: (template?: "verdant") => void;
}) {
  const t = useTranslations("hub");
  const studio = useTranslations("studio");
  const base = `/${useLocale()}/studio`;
  const ms = project?.playheadMs ?? 0;
  const position = [Math.floor(ms / 3_600_000), Math.floor(ms / 60_000) % 60, Math.floor(ms / 1000) % 60]
    .map((n) => String(n).padStart(2, "0")).join(":");
  const hasCursor = !!project?.lastStoryId && ["edit", "audio", "export"].includes(project.lastMode ?? "") && ms > 0;
  const cover = project?.coverAssetId
    ? `/api/v1/assets/${project.coverAssetId}/content`
    : project
      ? DEFAULT_PROJECT_THUMBNAIL_URL
      : "/studio/continue-archive.webp";
  return <section className={styles.feature} data-tour="studio-hero">
    <div className={styles.featureArt} aria-hidden="true">
      <Image fill unoptimized={cover.startsWith("/api/")} src={cover} sizes="(max-width: 600px) 100vw, (max-width: 850px) 62vw, 860px" alt="" />
    </div>
    <div className={styles.featureCopy}>
      <div className={styles.eyebrow}><Icon name={project ? "history" : "film"} size={16} />
        {project ? t("resume") : t("demoTitle")}</div>
      <h1>{project ? project.name : t("welcome")}</h1>
      {project ? <p>
        {project.lastStoryName ?? project.genre}
        {project.lastStoryName && " · "}{project.lastStoryName && t(project.lastMode ?? "overview")}
        {hasCursor && ` · ${t("continueAt", { time: position })}`}
      </p> : <p>{t("welcomeText")}</p>}
      <div className={styles.featureActions}>
        {project ? <Link href={resumeDestination(base, project)} prefetch={false} className={styles.primary}>
          <Icon name="play" filled size={15} />{hasCursor ? t("resume") : t("open")}
        </Link> : <>
          <button type="button" aria-haspopup="dialog" className={styles.primary} onClick={() => onCreateProject()}><Icon name="plus" />{studio("new")}</button>
          <button type="button" aria-haspopup="dialog" className={styles.secondary} onClick={() => onCreateProject("verdant")}>{t("tryDemo")}</button>
        </>}
      </div>
    </div>
  </section>;
}
