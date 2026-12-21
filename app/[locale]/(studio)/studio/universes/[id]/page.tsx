import Image from "next/image";
import Link from "next/link";
import { getMessages, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import ui from "@/app/workspace.module.css";
import { getProjectSummary } from "@/modules/universe/hub";
import { coverOptions, episodeSummaries } from "@/modules/universe/overview";
import { studioPath } from "@/modules/universe/preferences";
import { UniverseForm } from "../../universe-form";
import { UniverseStateButton } from "../../universe-state-button";
import { CreativeAction } from "./creative-controls";
import { ownedUniverse } from "./owned-universe";
import styles from "./overview.module.css";

const library = [
  { mode: "characters", hint: "castHint", icon: "users", count: "characterCount" },
  { mode: "world", hint: "worldHint", icon: "globe", count: "locationCount" },
  { mode: "assets", hint: "mediaHint", icon: "image", count: "assetCount" },
] as const;

export const instant = false;

export default async function UniversePage({ params }: PageProps<"/[locale]/studio/universes/[id]">) {
  const [{ id, locale }, { studio: copy, creative }, t] = await Promise.all([
    params, getMessages(), getTranslations("hub"),
  ]);
  const { ownerId, universe, path, role } = await ownedUniverse(id);
  const studio = `/${locale}/studio`;
  const [project, episodes, covers] = await Promise.all([
    getProjectSummary(ownerId, id), episodeSummaries(ownerId, id),
    role === "owner" && !universe.archivedAt ? coverOptions(ownerId, id) : [],
  ]);
  const primaryEpisode = episodes.find((episode) => episode.id === project.lastStoryId) ?? episodes[0];
  const settingsActions = <div className={styles.actions}>
    <CreativeAction copy={creative} file={`kisalora-${id}.json`} label={t("exportData")} path={`/api/v1/universes/${id}/exports`} />
    {!universe.archivedAt && <UniverseStateButton action="archive" destination={studio} failed={copy.unavailable} id={id} label={copy.archive} />}
    <UniverseStateButton action="delete" confirmation={{ message: copy.confirmTrash, subject: universe.name }}
      destination={studio} failed={copy.unavailable} id={id} label={copy.trash} />
  </div>;

  return (
    <div className={styles.overview}>
      <div className={styles.library}>
        {library.map((item, index) => <Link key={item.mode} href={studioPath(path, item.mode)} className={styles.libraryLink}>
          <span className={styles.icon}><Icon name={item.icon} size={20} /></span>
          <span><strong>{t(item.mode)}</strong><small>{t(item.hint)}</small></span>
          <small className={styles.count}>{t(item.count, { count: [project.characterCount, project.locationCount, project.assetCount][index] })}</small>
          <Icon name="chevronRight" size={15} />
        </Link>)}
      </div>
      <section aria-labelledby="episodes-heading" className={styles.section}>
        <header className={styles.sectionTitle}>
          <h2 id="episodes-heading">{t("episodes")}</h2>
          {project.shots.total > 0 && <span>{t("approved", { count: project.shots.approved, total: project.shots.total })}</span>}
        </header>
        {episodes.length === 0 ? <div className={styles.empty}><Icon name="film" size={24} />
          <div><h3>{t("noEpisode")}</h3><p>{t("noEpisodeText")}</p></div>
        </div> : <div className={styles.episodes}>
          {episodes.map((episode) => <article className={styles.episode} key={episode.id}>
            <Link href={studioPath(path, "storyboard", episode.id)} aria-label={episode.title} className={styles.episodeImage}>
              {episode.coverId ? <Image fill unoptimized src={`/api/v1/assets/${episode.coverId}/content`} alt="" />
                : <Icon name="film" size={26} />}
            </Link>
            <div className={styles.episodeBody}>
              <small>{episode.season && episode.episode ? t("episode", { season: episode.season, episode: episode.episode }) : t("film")}</small>
              <h3><Link href={studioPath(path, "storyboard", episode.id)}>{episode.title}</Link></h3>
              {episode.synopsis && <p>{episode.synopsis}</p>}
              <p>{t("sceneCount", { count: episode.scenes })} · {t("shotCount", { count: episode.shots })}</p>
              <div className={styles.actions}>
                <Link href={studioPath(path, "script", episode.id)} className={ui.secondary}><Icon name="script" size={16} />{t("script")}</Link>
                <Link href={studioPath(path, "edit", episode.id)} className={ui.secondary}><Icon name="timeline" size={16} />{t("edit")}</Link>
              </div>
            </div>
          </article>)}
        </div>}
      </section>
      {role === "owner" && <section className={styles.settings} aria-labelledby="project-settings">
        <h2 className={styles.settingsTitle} id="project-settings"><Icon name="settings" size={18} />{t("settings")}</h2>
        {!universe.archivedAt ? <UniverseForm copy={copy} defaultLanguage={locale} destination={`${studio}/universes`} layout="project-settings"
          universe={universe} cover={{ value: covers.some(({ id }) => id === universe.coverAssetId) ? universe.coverAssetId : null,
            label: t("cover"), auto: t("autoCover"), items: covers.map((item) => ({ id: item.id, label: item.title || item.name || item.id })) }} actions={settingsActions} />
          : settingsActions}
      </section>}
    </div>
  );
}
