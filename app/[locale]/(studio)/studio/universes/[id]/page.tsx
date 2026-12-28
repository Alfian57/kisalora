import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { timecode } from "@/modules/timeline/editing";
import { getUniverseAnalytics, type ShotStatusKey } from "@/modules/universe/analytics";
import { normalizeCreativeConfig } from "@/modules/universe/creative-config";
import { studioPath } from "@/modules/universe/preferences";
import { recordKinds } from "@/modules/world/contracts";
import { ChartEmptyState, DonutChart, HorizontalMeterList, KpiCard, type DonutSlice } from "./analytics-charts";
import { ownedUniverse } from "./owned-universe";
import { ProjectHero } from "./project-hero";
import styles from "./overview.module.css";

export const instant = false;

const shotColors: Record<ShotStatusKey, string> = {
  approved: "#5da97e",
  review: "#5ea7b8",
  inProgress: "#e0bf7a",
  planned: "#d9924c",
  draft: "#6d787b",
};

function formatBytesParts(locale: string, bytes: number): { value: string; unit: string; text: string } {
  if (bytes >= 1_000_000_000) {
    const value = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(bytes / 1_000_000_000);
    return { value, unit: "GB", text: `${value} GB` };
  }
  if (bytes >= 1_000_000) {
    const value = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / 1_000_000);
    return { value, unit: "MB", text: `${value} MB` };
  }
  if (bytes >= 1_000) {
    const value = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(bytes / 1_000);
    return { value, unit: "kB", text: `${value} kB` };
  }
  const value = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(bytes);
  return { value, unit: "B", text: `${value} B` };
}

function formatDuration(ms: number) {
  return ms > 0 ? timecode(ms) : "00:00:00:00";
}

export default async function UniversePage({ params }: PageProps<"/[locale]/studio/universes/[id]">) {
  const [{ id, locale }, at, pt, format] = await Promise.all([
    params, getTranslations("analytics"), getTranslations("production"), getFormatter(),
  ]);
  const { ownerId, universe, path } = await ownedUniverse(id);
  const data = await getUniverseAnalytics(ownerId, id);
  const { totals, limits, media, episodes, jobs } = data;

  const shotApprovalPct = totals.shots > 0 ? Math.round((totals.approvedShots / totals.shots) * 100) : 0;
  const shotSlices: DonutSlice[] = (["approved", "review", "inProgress", "planned", "draft"] as const).map((key) => ({
    key,
    label: at(`shotStatuses.${key}`),
    value: data.shotByStatus[key],
    displayValue: at("countShots", { count: data.shotByStatus[key] }),
    color: shotColors[key],
  }));

  const mediaSlices: DonutSlice[] = [
    {
      key: "image",
      label: at("mediaTypes.image"),
      value: media.byType.image.bytes || media.byType.image.count,
      displayValue: `${at("countFiles", { count: media.byType.image.count })} · ${formatBytesParts(locale, media.byType.image.bytes).text}`,
      color: "#5da97e",
    },
    {
      key: "video",
      label: at("mediaTypes.video"),
      value: media.byType.video.bytes || media.byType.video.count,
      displayValue: `${at("countFiles", { count: media.byType.video.count })} · ${formatBytesParts(locale, media.byType.video.bytes).text}`,
      color: "#e0bf7a",
    },
    {
      key: "audio",
      label: at("mediaTypes.audio"),
      value: media.byType.audio.bytes || media.byType.audio.count,
      displayValue: `${at("countFiles", { count: media.byType.audio.count })} · ${formatBytesParts(locale, media.byType.audio.bytes).text}`,
      color: "#5ea7b8",
    },
  ];

  const storageFormatted = formatBytesParts(locale, media.totalBytes);
  const storageLimitFormatted = formatBytesParts(locale, limits.storageBytes);
  const storagePct = limits.storageBytes > 0 ? Math.round((media.totalBytes / limits.storageBytes) * 100) : 0;
  const maxEpisodeMs = Math.max(1000, ...episodes.flatMap((ep) => [ep.storyboardMs, ep.timelineMs]));
  const creativeConfig = normalizeCreativeConfig(universe.creativeConfig);
  const builtinRecordKindSet = new Set<string>(recordKinds);
  const customCategoryLabels = new Map(
    creativeConfig.worldCategories.map((cat) => [cat.slug, cat.label]),
  );
  const maxWorldKind = Math.max(1, ...Object.values(data.worldByKind));
  const worldKindRows = Object.entries(data.worldByKind)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => ({
      key: kind,
      label: customCategoryLabels.get(kind)
        ?? (builtinRecordKindSet.has(kind) ? pt(kind as (typeof recordKinds)[number]) : kind),
      value: count,
      max: maxWorldKind,
      caption: at("countEntries", { count }),
      color: kind === "style" || kind === "power" ? "#e0bf7a" : "#5da97e",
    }));

  const firstEpisodeHref = episodes[0] ? studioPath(path, "edit", episodes[0].id) : `${path}/stories`;
  const pipelineSteps = [
    {
      key: "theme",
      step: 1,
      done: Boolean(universe.genre || totals.worldRecords > 0),
      title: at("pipelineThemeTitle"),
      status: totals.worldRecords > 0
        ? at("countEntries", { count: totals.worldRecords })
        : at("pipelineThemeAction"),
      href: totals.worldRecords > 0 ? `${path}/world` : `${path}/settings`,
    },
    {
      key: "cast",
      step: 2,
      done: totals.characters > 0 && totals.places > 0,
      title: at("pipelineCastTitle"),
      status: at("pipelineCastStatus", { characters: totals.characters, places: totals.places }),
      href: totals.characters === 0 ? `${path}/characters` : `${path}/places`,
    },
    {
      key: "story",
      step: 3,
      done: totals.stories > 0 && totals.shots > 0,
      title: at("pipelineStoryTitle"),
      status: at("pipelineStoryStatus", { episodes: totals.stories, shots: totals.shots }),
      href: episodes[0] ? studioPath(path, "storyboard", episodes[0].id) : `${path}/stories`,
    },
    {
      key: "edit",
      step: 4,
      done: totals.timelineClips > 0 || jobs.renders.completed > 0,
      title: at("pipelineEditTitle"),
      status: jobs.renders.completed > 0
        ? at("jobsCompleted", { count: jobs.renders.completed })
        : at("countClips", { count: totals.timelineClips }),
      href: firstEpisodeHref,
    },
  ];

  const completenessRows = [
    {
      key: "persona",
      label: at("completenessPersona"),
      value: totals.charactersWithPersona,
      max: Math.max(1, totals.characters),
      caption: at("ratioCharacters", { filled: totals.charactersWithPersona, total: totals.characters }),
      color: "#e0bf7a",
    },
    {
      key: "charApproved",
      label: at("completenessCharApproved"),
      value: totals.approvedCharacters,
      max: Math.max(1, totals.characters),
      caption: at("ratioCharacters", { filled: totals.approvedCharacters, total: totals.characters }),
      color: "#5da97e",
    },
    {
      key: "placeDetails",
      label: at("completenessPlaceDetails"),
      value: totals.placesWithDetails,
      max: Math.max(1, totals.places),
      caption: at("ratioPlaces", { filled: totals.placesWithDetails, total: totals.places }),
      color: "#5ea7b8",
    },
    {
      key: "placeMapped",
      label: at("completenessPlaceMapped"),
      value: totals.placesOnMap,
      max: Math.max(1, totals.places),
      caption: at("ratioPlaces", { filled: totals.placesOnMap, total: totals.places }),
      color: "#7eb08e",
    },
    {
      key: "worldDetails",
      label: at("completenessWorldDetails"),
      value: totals.worldRecordsWithDetails,
      max: Math.max(1, totals.worldRecords),
      caption: at("ratioEntries", { filled: totals.worldRecordsWithDetails, total: totals.worldRecords }),
      color: "#d9924c",
    },
  ];

  const networkTotal = totals.characterRelationships + totals.placeConnections + totals.worldRecords;
  const totalDurationText = formatDuration(Math.max(totals.storyboardMs, totals.timelineMs));
  const formattedUpdated = format.dateTime(universe.updatedAt, { dateStyle: "medium", timeZone: "Asia/Jakarta" });

  return (
    <div className={styles.overview}>
      <ProjectHero
        name={universe.name}
        description={universe.description}
        genre={universe.genre}
        projectLanguage={universe.projectLanguage}
        coverAssetId={universe.coverAssetId}
        collaboratorsLabel={at("collaborators", { count: totals.collaborators })}
        durationLabel={at("durationPill", { duration: totalDurationText })}
        updatedLabel={at("updatedAt", { date: formattedUpdated })}
      />

      <section className={styles.pipelineStrip} aria-label={at("pipelineHeading")}>
        <div className={styles.pipelineHead}>
          <h2><Icon name="compass" size={16} />{at("pipelineHeading")}</h2>
          <Link href={`${path}/settings`} className={styles.footerLink}>
            <Icon name="sliders" size={14} />{at("pipelineCustomizeLink")}
          </Link>
        </div>
        <ol className={styles.pipelineSteps}>
          {pipelineSteps.map((item) => (
            <li key={item.key}>
              <Link
                href={item.href}
                className={`${styles.pipelineStep}${item.done ? ` ${styles.pipelineStepDone}` : ""}`}
              >
                <span className={styles.pipelineStepNum} aria-hidden="true">
                  {item.done ? <Icon name="check" size={13} /> : item.step}
                </span>
                <span className={styles.pipelineStepText}>
                  <strong>{item.title}</strong>
                  <small>{item.status}</small>
                </span>
                <Icon name="arrowRight" size={13} className={styles.pipelineArrow} />
              </Link>
            </li>
          ))}
        </ol>
      </section>

      <section className={styles.kpiGrid} aria-label={at("overviewTitle")} data-tour="project-kpis">
        <KpiCard
          href={`${path}/characters`}
          icon="users"
          label={at("kpiCharacters")}
          value={String(totals.characters)}
          unit={at("unitCharacters", { count: totals.characters })}
          quota={at("quotaOf", { used: totals.characters, limit: limits.characters })}
          percent={limits.characters > 0 ? (totals.characters / limits.characters) * 100 : 0}
          sub={at("kpiCharactersSub", { persona: totals.charactersWithPersona, approved: totals.approvedCharacters })}
        />
        <KpiCard
          href={`${path}/places`}
          icon="mapPin"
          label={at("kpiPlaces")}
          value={String(totals.places)}
          unit={at("unitPlaces", { count: totals.places })}
          quota={at("quotaOf", { used: totals.places, limit: limits.locations })}
          percent={limits.locations > 0 ? (totals.places / limits.locations) * 100 : 0}
          sub={at("kpiPlacesSub", { detailed: totals.placesWithDetails, mapped: totals.placesOnMap })}
        />
        <KpiCard
          href={`${path}/stories`}
          icon="film"
          label={at("kpiEpisodes")}
          value={String(totals.stories)}
          unit={at("unitEpisodes", { count: totals.stories })}
          quota={at("quotaOf", { used: totals.stories, limit: limits.stories })}
          percent={limits.stories > 0 ? (totals.stories / limits.stories) * 100 : 0}
          sub={at("kpiEpisodesSub", { scenes: totals.scenes, shots: totals.shots, duration: totalDurationText })}
        />
        <KpiCard
          href={`${path}/relationships`}
          icon="network"
          label={at("kpiNetwork")}
          value={String(networkTotal)}
          unit={at("unitEntries", { count: networkTotal })}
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
          value={storageFormatted.value}
          unit={storageFormatted.unit}
          quota={at("quotaStorage", { percent: storagePct, limit: storageLimitFormatted.text })}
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
            emptyIcon="storyboard"
            emptyTitle={at("noShotsTitle")}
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
            centerValue={storageFormatted.text}
            centerLabel={at("countFiles", { count: media.totalCount })}
            emptyIcon="image"
            emptyTitle={at("noMediaTitle")}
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
            <>
              <div className={styles.episodeSummaryStrip}>
                <div className={styles.summaryTile}>
                  <span>{at("episodeSummaryStoryboard")}</span>
                  <strong>{formatDuration(totals.storyboardMs)}</strong>
                  <small>{at("countShots", { count: totals.shots })}</small>
                </div>
                <div className={styles.summaryTile}>
                  <span>{at("episodeSummaryTimeline")}</span>
                  <strong>{formatDuration(totals.timelineMs)}</strong>
                  <small>{at("countClips", { count: totals.timelineClips })}</small>
                </div>
                <div className={styles.summaryTile}>
                  <span>{at("episodeSummaryReadiness")}</span>
                  <strong>{shotApprovalPct}%</strong>
                  <small>{at("scenesDialoguesSub", { scenes: totals.scenes, dialogues: totals.dialogues })}</small>
                </div>
              </div>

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
                          <span className={styles.inlineMetric}>
                            {at("ratioShots", { approved: ep.approvedShots, total: ep.shots })}
                          </span>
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

              <div className={styles.panelFooter}>
                <span>{at("countEpisodes", { count: episodes.length })}</span>
              </div>
            </>
          ) : (
            <ChartEmptyState icon="film" title={at("noEpisodesTitle")} description={at("noEpisodesYet")} />
          )}
        </article>

        <article className={styles.panel}>
          <div className={styles.panelHead}>
            <h2><Icon name="globe" size={17} />{at("worldChartTitle")}</h2>
            <p>{at("worldChartSubtitle")}</p>
          </div>
          <HorizontalMeterList
            rows={completenessRows}
            emptyIcon="globe"
            emptyTitle={at("noWorldTitle")}
            emptyLabel={at("noWorldYet")}
          />
          <span className={styles.subSectionTitle}>{at("worldDistribution")}</span>
          <HorizontalMeterList
            rows={worldKindRows}
            emptyIcon="book"
            emptyTitle={at("noWorldTitle")}
            emptyLabel={at("noWorldYet")}
            columns={worldKindRows.length > 1 ? 2 : 1}
          />
          <div className={styles.panelFooter}>
            <span>{at("countEntries", { count: totals.worldRecords })}</span>
          </div>
        </article>
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h2><Icon name="jobs" size={17} />{at("activityTitle")}</h2>
          <p>{at("activitySubtitle")}</p>
        </div>

        <div className={styles.activitySummary}>
          <div className={styles.activityBox}>
            <div className={styles.activityBoxHead}>
              <span><Icon name="film" size={14} />{at("rendersSummary")}</span>
              <strong>{at("countJobs", { count: jobs.renders.total })}</strong>
            </div>
            {jobs.renders.total > 0 ? (
              <div className={styles.statusRow}>
                <span className={styles.statusItem}>
                  <span className={`${styles.statusDot} ${jobs.renders.completed > 0 ? styles.statusDotOk : ""}`} aria-hidden="true" />
                  {at("jobsCompleted", { count: jobs.renders.completed })}
                </span>
                <span className={styles.metaSep} aria-hidden="true">·</span>
                <span className={styles.statusItem}>
                  <span className={`${styles.statusDot} ${styles.statusDotActive}`} aria-hidden="true" />
                  {at("jobsActive", { count: jobs.renders.active })}
                </span>
                <span className={styles.metaSep} aria-hidden="true">·</span>
                <span className={styles.statusItem}>
                  <span className={`${styles.statusDot} ${jobs.renders.failed > 0 ? styles.statusDotErr : ""}`} aria-hidden="true" />
                  {at("jobsFailed", { count: jobs.renders.failed })}
                </span>
              </div>
            ) : (
              <div className={styles.activityBoxEmpty}>
                <span className={styles.activityBoxEmptyIcon} aria-hidden="true">
                  <Icon name="film" size={16} />
                </span>
                <div>
                  <strong>{at("noRendersTitle")}</strong>
                  <p>{at("noRendersYet")}</p>
                </div>
              </div>
            )}
          </div>
          <div className={styles.activityBox}>
            <div className={styles.activityBoxHead}>
              <span><Icon name="sparkles" size={14} />{at("generationsSummary")}</span>
              <strong>{at("countJobs", { count: jobs.generations.total })}</strong>
            </div>
            {jobs.generations.total > 0 ? (
              <div className={styles.statusRow}>
                <span className={styles.statusItem}>
                  <span className={`${styles.statusDot} ${jobs.generations.completed > 0 ? styles.statusDotOk : ""}`} aria-hidden="true" />
                  {at("jobsCompleted", { count: jobs.generations.completed })}
                </span>
                <span className={styles.metaSep} aria-hidden="true">·</span>
                <span className={styles.statusItem}>
                  <span className={`${styles.statusDot} ${styles.statusDotActive}`} aria-hidden="true" />
                  {at("jobsActive", { count: jobs.generations.active })}
                </span>
                <span className={styles.metaSep} aria-hidden="true">·</span>
                <span className={styles.statusItem}>
                  <span className={`${styles.statusDot} ${jobs.generations.failed > 0 ? styles.statusDotErr : ""}`} aria-hidden="true" />
                  {at("jobsFailed", { count: jobs.generations.failed })}
                </span>
              </div>
            ) : (
              <div className={styles.activityBoxEmpty}>
                <span className={styles.activityBoxEmptyIcon} aria-hidden="true">
                  <Icon name="sparkles" size={16} />
                </span>
                <div>
                  <strong>{at("noGenerationsTitle")}</strong>
                  <p>{at("noGenerationsYet")}</p>
                </div>
              </div>
            )}
          </div>
        </div>

        {jobs.recent.length > 0 ? (
          <>
            <span className={styles.subSectionTitle}>{at("recentActivity")}</span>
            <ul className={styles.activityList}>
              {jobs.recent.map((item) => (
                <li key={`${item.kind}-${item.id}`}>
                  <span className={styles.statusItem}>
                    <span
                      className={`${styles.statusDot} ${
                        item.status === "COMPLETED"
                          ? styles.statusDotOk
                          : item.status === "FAILED" || item.status === "CANCELLED"
                            ? styles.statusDotErr
                            : styles.statusDotActive
                      }`}
                      aria-hidden="true"
                    />
                    <strong>{item.kind === "render" ? at("jobKindRender") : at("jobKindGeneration")}</strong>
                    <span className={styles.metaSep} aria-hidden="true">·</span>
                    <span className={styles.inlineMetric}>{item.status}</span>
                  </span>
                  <small className={styles.kpiSub}>
                    {format.dateTime(new Date(item.createdAt), { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" })} (UTC+7)
                  </small>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <ChartEmptyState icon="jobs" title={at("noJobsTitle")} description={at("noJobsYet")} />
        )}
      </section>
    </div>
  );
}
