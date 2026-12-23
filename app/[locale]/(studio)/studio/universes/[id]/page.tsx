import Link from "next/link";
import { getFormatter, getMessages, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import ui from "@/app/workspace.module.css";
import { timecode } from "@/modules/timeline/editing";
import { getUniverseAnalytics, type ShotStatusKey } from "@/modules/universe/analytics";
import { studioPath } from "@/modules/universe/preferences";
import { recordKinds } from "@/modules/world/contracts";
import { SaveTemplateButton } from "../../save-template-dialog";
import { UniverseStateButton } from "../../universe-state-button";
import { DonutChart, HorizontalMeterList, KpiCard, type DonutSlice } from "./analytics-charts";
import { CreativeAction } from "./creative-controls";
import { Still } from "./creative-ui";
import { ownedUniverse } from "./owned-universe";
import styles from "./overview.module.css";

export const instant = false;

const shotColors: Record<ShotStatusKey, string> = {
  approved: "#5da97e",
  review: "#5ea7b8",
  inProgress: "#e0bf7a",
  planned: "#d9924c",
  draft: "#6d787b",
};

function formatBytes(locale: string, bytes: number) {
  if (bytes >= 1_000_000_000) {
    return new Intl.NumberFormat(locale, { style: "unit", unit: "gigabyte", maximumFractionDigits: 2 }).format(bytes / 1_000_000_000);
  }
  if (bytes >= 1_000_000) {
    return new Intl.NumberFormat(locale, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 }).format(bytes / 1_000_000);
  }
  if (bytes >= 1_000) {
    return new Intl.NumberFormat(locale, { style: "unit", unit: "kilobyte", maximumFractionDigits: 0 }).format(bytes / 1_000);
  }
  return `${bytes} B`;
}

function formatDuration(ms: number) {
  return ms > 0 ? timecode(ms) : "00:00";
}

export default async function UniversePage({ params }: PageProps<"/[locale]/studio/universes/[id]">) {
  const [{ id, locale }, { studio: copy, creative }, t, at, pt, format] = await Promise.all([
    params, getMessages(), getTranslations("hub"), getTranslations("analytics"), getTranslations("production"), getFormatter(),
  ]);
  const { ownerId, universe, path, role } = await ownedUniverse(id);
  const studio = `/${locale}/studio`;
  const data = await getUniverseAnalytics(ownerId, id);
  const { totals, limits, media, episodes, jobs } = data;

  const shotApprovalPct = totals.shots > 0 ? Math.round((totals.approvedShots / totals.shots) * 100) : 0;
  const shotSlices: DonutSlice[] = (["approved", "review", "inProgress", "planned", "draft"] as const).map((key) => ({
    key,
    label: at(`shotStatuses.${key}`),
    value: data.shotByStatus[key],
    color: shotColors[key],
  }));

  const mediaSlices: DonutSlice[] = [
    {
      key: "image",
      label: at("mediaTypes.image"),
      value: media.byType.image.bytes || media.byType.image.count,
      displayValue: `${media.byType.image.count} · ${formatBytes(locale, media.byType.image.bytes)}`,
      color: "#5da97e",
    },
    {
      key: "video",
      label: at("mediaTypes.video"),
      value: media.byType.video.bytes || media.byType.video.count,
      displayValue: `${media.byType.video.count} · ${formatBytes(locale, media.byType.video.bytes)}`,
      color: "#e0bf7a",
    },
    {
      key: "audio",
      label: at("mediaTypes.audio"),
      value: media.byType.audio.bytes || media.byType.audio.count,
      displayValue: `${media.byType.audio.count} · ${formatBytes(locale, media.byType.audio.bytes)}`,
      color: "#5ea7b8",
    },
  ];

  const storagePct = limits.storageBytes > 0 ? Math.round((media.totalBytes / limits.storageBytes) * 100) : 0;
  const maxEpisodeMs = Math.max(1000, ...episodes.flatMap((ep) => [ep.storyboardMs, ep.timelineMs]));
  const maxWorldKind = Math.max(1, ...Object.values(data.worldByKind));
  const worldKindRows = recordKinds
    .map((kind) => ({
      key: kind,
      label: pt(kind),
      value: data.worldByKind[kind],
      max: maxWorldKind,
      caption: String(data.worldByKind[kind]),
      color: kind === "style" || kind === "power" ? "#e0bf7a" : "#5da97e",
    }))
    .filter((row) => row.value > 0);

  const completenessRows = [
    {
      key: "persona",
      label: at("completenessPersona"),
      value: totals.charactersWithPersona,
      max: Math.max(1, totals.characters),
      caption: `${totals.charactersWithPersona} / ${totals.characters}`,
      color: "#e0bf7a",
    },
    {
      key: "charApproved",
      label: at("completenessCharApproved"),
      value: totals.approvedCharacters,
      max: Math.max(1, totals.characters),
      caption: `${totals.approvedCharacters} / ${totals.characters}`,
      color: "#5da97e",
    },
    {
      key: "placeDetails",
      label: at("completenessPlaceDetails"),
      value: totals.placesWithDetails,
      max: Math.max(1, totals.places),
      caption: `${totals.placesWithDetails} / ${totals.places}`,
      color: "#5ea7b8",
    },
    {
      key: "placeMapped",
      label: at("completenessPlaceMapped"),
      value: totals.placesOnMap,
      max: Math.max(1, totals.places),
      caption: `${totals.placesOnMap} / ${totals.places}`,
      color: "#7eb08e",
    },
    {
      key: "worldDetails",
      label: at("completenessWorldDetails"),
      value: totals.worldRecordsWithDetails,
      max: Math.max(1, totals.worldRecords),
      caption: `${totals.worldRecordsWithDetails} / ${totals.worldRecords}`,
      color: "#d9924c",
    },
  ];

  const networkTotal = totals.characterRelationships + totals.placeConnections + totals.worldRecords;
  const totalDurationText = formatDuration(Math.max(totals.storyboardMs, totals.timelineMs));
  const formattedUpdated = format.dateTime(universe.updatedAt, { dateStyle: "medium", timeZone: "UTC" });
  const initialLetter = universe.name.trim().charAt(0).toUpperCase() || "K";

  return (
    <div className={styles.overview}>
      <header className={styles.hero}>
        <div className={styles.heroMain}>
          <div className={styles.heroBrand}>
            <div className={styles.heroEmblem}>
              {universe.coverAssetId ? (
                <Still id={universe.coverAssetId} alt={universe.name} />
              ) : (
                <span>{initialLetter}</span>
              )}
            </div>
            <div className={styles.heroInfo}>
              <div className={styles.heroTitleRow}>
                <h1>{universe.name}</h1>
                <span className={`${styles.pill} ${universe.archivedAt ? styles.pillArchived : styles.pillActive}`}>
                  {universe.archivedAt ? at("statusArchived") : at("statusActive")}
                </span>
              </div>
              {universe.description && <p className={styles.heroDesc}>{universe.description}</p>}
              <div className={styles.metaPills}>
                {universe.genre && <span className={styles.pill}><Icon name="tag" size={12} />{universe.genre}</span>}
                <span className={styles.pill}><Icon name="globe" size={12} />{universe.projectLanguage.toUpperCase()}</span>
                <span className={styles.pill}><Icon name="users" size={12} />{at("collaborators", { count: totals.collaborators })}</span>
                <span className={`${styles.pill} ${styles.pillGold}`}>
                  <Icon name="timeline" size={12} />{at("durationPill", { duration: totalDurationText })}
                </span>
                <span className={styles.pill}><Icon name="clock" size={12} />{at("updatedAt", { date: formattedUpdated })}</span>
              </div>
            </div>
          </div>

          <div className={styles.heroPrimaryActions}>
            <Link href={`${path}/ai`} className={ui.primary}>
              <Icon name="sparkles" size={15} />{at("openAiStudio")}
            </Link>
            {role === "owner" && (
              <Link href={`${path}/settings`} className={ui.secondary}>
                <Icon name="settings" size={15} />{at("settingsNav")}
              </Link>
            )}
          </div>
        </div>

        {role === "owner" && (
          <div className={styles.heroToolbar}>
            <div className={styles.toolbarGroup}>
              <SaveTemplateButton target={{ id, name: universe.name, description: universe.description, genre: universe.genre }} />
              <CreativeAction copy={creative} file={`kisalora-${id}.json`} label={t("exportData")} path={`/api/v1/universes/${id}/exports`} />
              <Link href={`${path}/collaboration`} className={ui.secondary}>
                <Icon name="users" size={15} />{at("openTeam")}
              </Link>
            </div>
            <div className={styles.toolbarDangerGroup}>
              {!universe.archivedAt
                ? <UniverseStateButton action="archive" destination={studio} failed={copy.unavailable} id={id} label={copy.archive} />
                : <UniverseStateButton action="restore" destination={path} failed={copy.unavailable} id={id} label={copy.restore} />}
              <UniverseStateButton
                action="delete"
                confirmation={{ message: copy.confirmTrash, subject: universe.name }}
                destination={studio}
                failed={copy.unavailable}
                id={id}
                label={copy.trash}
              />
            </div>
          </div>
        )}
      </header>

      <section className={styles.kpiGrid} aria-label={at("overviewTitle")}>
        <KpiCard
          href={`${path}/characters`}
          icon="users"
          label={at("kpiCharacters")}
          value={String(totals.characters)}
          quota={at("quotaOf", { used: totals.characters, limit: limits.characters })}
          percent={limits.characters > 0 ? (totals.characters / limits.characters) * 100 : 0}
          sub={at("kpiCharactersSub", { persona: totals.charactersWithPersona, approved: totals.approvedCharacters })}
        />
        <KpiCard
          href={`${path}/places`}
          icon="mapPin"
          label={at("kpiPlaces")}
          value={String(totals.places)}
          quota={at("quotaOf", { used: totals.places, limit: limits.locations })}
          percent={limits.locations > 0 ? (totals.places / limits.locations) * 100 : 0}
          sub={at("kpiPlacesSub", { detailed: totals.placesWithDetails, mapped: totals.placesOnMap })}
        />
        <KpiCard
          href={`${path}/stories`}
          icon="film"
          label={at("kpiEpisodes")}
          value={String(totals.stories)}
          quota={at("quotaOf", { used: totals.stories, limit: limits.stories })}
          percent={limits.stories > 0 ? (totals.stories / limits.stories) * 100 : 0}
          sub={at("kpiEpisodesSub", { scenes: totals.scenes, shots: totals.shots, duration: totalDurationText })}
        />
        <KpiCard
          href={`${path}/relationships`}
          icon="network"
          label={at("kpiNetwork")}
          value={String(networkTotal)}
          sub={at("kpiNetworkSub", {
            charBonds: totals.characterRelationships,
            placeConns: totals.placeConnections,
            world: totals.worldRecords,
          })}
        />
        <KpiCard
          href={`${path}/assets`}
          icon="drive"
          label={at("kpiStorage")}
          value={formatBytes(locale, media.totalBytes)}
          quota={at("quotaStorage", { percent: storagePct, limit: formatBytes(locale, limits.storageBytes) })}
          percent={storagePct}
          sub={at("kpiStorageSub", { count: media.totalCount, approved: media.approvedCount })}
        />
      </section>

      <section className={styles.chartsGrid}>
        <article className={styles.panel}>
          <div className={styles.panelHead}>
            <h2><Icon name="storyboard" size={17} />{at("shotChartTitle")}</h2>
            <p>{at("shotChartSubtitle")}</p>
          </div>
          <DonutChart
            slices={shotSlices}
            centerValue={`${shotApprovalPct}%`}
            centerLabel={at("shotChartCenter")}
            emptyLabel={at("noShotsYet")}
          />
        </article>

        <article className={styles.panel}>
          <div className={styles.panelHead}>
            <h2><Icon name="image" size={17} />{at("mediaChartTitle")}</h2>
            <p>{at("mediaChartSubtitle")}</p>
          </div>
          <DonutChart
            slices={mediaSlices}
            centerValue={formatBytes(locale, media.totalBytes)}
            centerLabel={String(media.totalCount)}
            emptyLabel={at("noMediaYet")}
          />
          {media.totalCount > 0 && (
            <small className={styles.kpiSub}>
              {at("mediaApprovedRatio", { approved: media.approvedCount, draft: media.draftCount })}
            </small>
          )}
        </article>

        <article className={styles.panel}>
          <div className={styles.panelHead}>
            <h2><Icon name="film" size={17} />{at("episodeChartTitle")}</h2>
            <p>{at("episodeChartSubtitle")}</p>
          </div>
          {episodes.length > 0 ? (
            <div className={styles.episodeList}>
              {episodes.map((ep) => {
                const sbPct = Math.round((ep.storyboardMs / maxEpisodeMs) * 100);
                const tlPct = Math.round((ep.timelineMs / maxEpisodeMs) * 100);
                const prefix = ep.season && ep.episode ? `S${ep.season} E${ep.episode} · ` : "";
                return (
                  <div key={ep.id} className={styles.episodeChartItem}>
                    <div className={styles.episodeChartTop}>
                      <Link href={studioPath(path, "storyboard", ep.id)} className={styles.episodeLink}>
                        <strong>{prefix}{ep.title}</strong>
                      </Link>
                      <div className={styles.episodeBadges}>
                        <span className={styles.pill}>{ep.approvedShots}/{ep.shots}</span>
                        <Link href={studioPath(path, "edit", ep.id)} className={`${styles.pill} ${styles.pillLink}`}>
                          <Icon name="timeline" size={11} />{at("openEditorShort")}
                        </Link>
                      </div>
                    </div>
                    <div className={styles.episodeDualBars}>
                      <div className={styles.dualBarRow}>
                        <span>{at("storyboardLabel")}</span>
                        <div className={styles.barTrack}>
                          <span className={styles.barFill} style={{ width: `${sbPct}%`, background: "#e0bf7a" }} />
                        </div>
                        <strong>{formatDuration(ep.storyboardMs)}</strong>
                      </div>
                      <div className={styles.dualBarRow}>
                        <span>{at("timelineLabel")}</span>
                        <div className={styles.barTrack}>
                          <span className={styles.barFill} style={{ width: `${tlPct}%`, background: "#5da97e" }} />
                        </div>
                        <strong>{formatDuration(ep.timelineMs)}</strong>
                      </div>
                    </div>
                    <small className={styles.kpiSub}>
                      {at("episodeMeta", {
                        scenes: ep.scenes,
                        approved: ep.approvedShots,
                        shots: ep.shots,
                        clips: ep.timelineClips,
                      })}
                    </small>
                  </div>
                );
              })}
            </div>
          ) : <p className={styles.chartEmpty}>{at("noEpisodesYet")}</p>}
        </article>

        <article className={styles.panel}>
          <div className={styles.panelHead}>
            <h2><Icon name="globe" size={17} />{at("worldChartTitle")}</h2>
            <p>{at("worldChartSubtitle")}</p>
          </div>
          <HorizontalMeterList rows={completenessRows} emptyLabel={at("noWorldYet")} />
          <span className={styles.subSectionTitle}>{at("worldDistribution")}</span>
          <HorizontalMeterList rows={worldKindRows} emptyLabel={at("noWorldYet")} />
        </article>
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHeadRow}>
          <div className={styles.panelHead}>
            <h2><Icon name="jobs" size={17} />{at("activityTitle")}</h2>
            <p>{at("activitySubtitle")}</p>
          </div>
          <div className={styles.toolbarGroup}>
            <Link href={`${path}/ai`} className={ui.secondary}>
              <Icon name="sparkles" size={14} />{at("openAiStudio")}
            </Link>
            <Link href={`${studio}/jobs`} className={ui.secondary}>
              <Icon name="history" size={14} />{at("openJobs")}
            </Link>
          </div>
        </div>

        <div className={styles.activitySummary}>
          <div className={styles.activityBox}>
            <div className={styles.activityBoxHead}>
              <span>{at("rendersSummary")}</span>
              <strong>{jobs.renders.total}</strong>
            </div>
            <div className={styles.metaPills}>
              <span className={`${styles.pill} ${styles.pillActive}`}>{at("jobsCompleted", { count: jobs.renders.completed })}</span>
              <span className={styles.pill}>{at("jobsActive", { count: jobs.renders.active })}</span>
              <span className={styles.pill}>{at("jobsFailed", { count: jobs.renders.failed })}</span>
            </div>
          </div>
          <div className={styles.activityBox}>
            <div className={styles.activityBoxHead}>
              <span>{at("generationsSummary")}</span>
              <strong>{jobs.generations.total}</strong>
            </div>
            <div className={styles.metaPills}>
              <span className={`${styles.pill} ${styles.pillActive}`}>{at("jobsCompleted", { count: jobs.generations.completed })}</span>
              <span className={styles.pill}>{at("jobsActive", { count: jobs.generations.active })}</span>
              <span className={styles.pill}>{at("jobsFailed", { count: jobs.generations.failed })}</span>
            </div>
          </div>
        </div>

        {jobs.recent.length > 0 ? (
          <>
            <span className={styles.subSectionTitle}>{at("recentActivity")}</span>
            <ul className={styles.activityList}>
              {jobs.recent.map((item) => (
                <li key={`${item.kind}-${item.id}`}>
                  <span>
                    <strong>{item.kind === "render" ? at("jobKindRender") : at("jobKindGeneration")}</strong>
                    {" · "}
                    <span className={styles.pill}>{item.status}</span>
                  </span>
                  <small className={styles.kpiSub}>
                    {format.dateTime(new Date(item.createdAt), { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })}
                  </small>
                </li>
              ))}
            </ul>
          </>
        ) : <p className={styles.chartEmpty}>{at("noJobsYet")}</p>}
      </section>
    </div>
  );
}
