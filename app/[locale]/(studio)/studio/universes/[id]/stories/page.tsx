import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { productionUsage } from "@/modules/story/usage";
import { listStoryPage, storyBrowseQuery } from "@/modules/story/service";
import { studioPath } from "@/modules/universe/preferences";
import { ownedUniverse } from "../owned-universe";
import { Still } from "../creative-ui";
import { NewStory } from "./story-fields";
import css from "../production.module.css";

export const instant = false;

function languageName(locale: string, language: string) {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(language) ?? language;
  } catch {
    return language;
  }
}

export default async function StoriesPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/stories">) {
  const [{ id, locale }, search, c, t, h] = await Promise.all([params, searchParams, getTranslations("creative"), getTranslations("production"), getTranslations("hub")]);
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const parsed = storyBrowseQuery.safeParse({ season: search.season, cursor: search.cursor });
  const query = parsed.success ? parsed.data : storyBrowseQuery.parse({});
  const season = query.season;
  const [page, usage] = await Promise.all([listStoryPage(ownerId, id, query), productionUsage(ownerId, id)]);
  const stories = page.stories;
  const seasons = page.seasons.map((row) => row.season);
  const pageSeasons = [...new Set(stories.map((row) => row.season))];
  const defaultSeason = seasons.find((value): value is number => value !== null) ?? 1;
  const nextSeason = season ?? defaultSeason;
  const next = (page.seasons.find((row) => (row.season ?? 0) === nextSeason)?.maxEpisode ?? 0) + 1;
  const label = (season: number | null) => season ? t("season")+" "+season : t("films");
  return <section className={css.workspace}>
      <header className={css.tools}><Icon name="film" /><h1>{c("stories")}</h1><span className={css.muted}>{page.total}</span></header>
    <div className={css.columns}>
      <aside className={css.browser}>
        <div className={css.rail}>
          <Link href={path+"/stories"} className={css.item} aria-current={season === undefined || undefined}>
            <Icon name="layers" />{t("all")}<span className={css.end}>{page.seasons.reduce((sum, row) => sum + row.count, 0)}</span></Link>
          {page.seasons.map((row) => <Link key={row.season ?? 0} href={"?season="+(row.season ?? 0)}
            className={css.item} aria-current={(row.season ?? 0) === season || undefined}>
            <Icon name="folder" />{label(row.season)}<span className={css.end}>{row.count}</span>
          </Link>)}
        </div>
      </aside>
      <div className={css.stage}>
        {!stories.length && <div className={css.empty}><Icon name="film" size={48} /><h2>{c("stories")}</h2><p>{c("storiesIntro")}</p></div>}
        <div className={css.stack}>{pageSeasons.map((seasonGroup) => <section className={css.stack} key={seasonGroup ?? 0}>
          <h2>{label(seasonGroup)}</h2>
          <div className={css.cards}>
            {stories.filter((item) => item.season === seasonGroup).map((story) => {
              const rows = usage.filter((row) => row.storyId === story.id);
              const shots = rows.filter((row) => row.shotId);
              const seconds = shots.reduce((sum, row) => sum+(row.durationMs ?? 0), 0)/1000;
              return <article className={css.panel+" "+css.stack} key={story.id}>
                <Link className={css.viewer} href={studioPath(path, "storyboard", story.id)}>
                  <Still id={rows.find((row) => row.pictureId)?.pictureId} icon="film" alt={story.title} />
                  <span className={css.badge}>{seconds} s</span>
                </Link>
                <div className={css.tight}>
                  <small>{story.episode ? t("episode")+" "+story.episode+" · " : ""}{languageName(locale, story.language)}</small>
                  <h2>{story.title}</h2><p>{story.synopsis}</p>
                  <p className={css.muted}>{new Set(rows.map((row) => row.sceneId)).size} {t("scenes")} · {shots.length} {t("shots")} · {shots.filter((row) => row.status === "approved").length} {t("approved")}</p>
                </div>
                <div className={css.row}>
                  <Link className={css.primary} href={studioPath(path, "storyboard", story.id)}><Icon name="storyboard" />{c("storyboard")}</Link>
                  <Link className={css.btn} href={studioPath(path, "script", story.id)}>{t("script")}</Link>
                  <Link className={css.btn} href={studioPath(path, "edit", story.id)}>{t("sequence")}</Link>
                </div>
              </article>;
            })}
          </div>
        </section>)}</div>
        {page.nextCursor && <Link className={css.btn} href={season === undefined ? "?cursor="+page.nextCursor
          : "?season="+season+"&cursor="+page.nextCursor}>{h("more")}</Link>}
      </div>
      <aside className={css.inspector}>
        {role !== "reviewer" && !universe.archivedAt && <NewStory key={nextSeason+"-"+next+"-"+stories.length}
          id={id} season={nextSeason} episode={next} isSeries={!!season} />}
      </aside>
    </div>
  </section>;
}
