import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { getDatabase } from "@/db/client";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { listReferences } from "@/modules/story/references";
import { productionUsage } from "@/modules/story/usage";
import { listStoryPage, storyBrowseQuery } from "@/modules/story/service";
import { normalizeCreativeConfig } from "@/modules/universe/creative-config";
import { studioPath } from "@/modules/universe/preferences";
import { ownedUniverse } from "../owned-universe";
import { Still } from "../creative-ui";
import { ResizableColumns } from "../resizable-panels";
import { SceneGeneratorTrigger } from "./scene-generator-trigger";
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
  const [page, usage, plan, refs] = await Promise.all([
    listStoryPage(ownerId, id, query),
    productionUsage(ownerId, id),
    getDatabase().transaction((tx) => readEffectivePlan(tx, universe.ownerUserId, new Date(), id)),
    listReferences(ownerId, id),
  ]);
  const stories = page.stories;
  const seasons = page.seasons.map((row) => row.season);
  const pageSeasons = [...new Set(stories.map((row) => row.season))];
  const defaultSeason = seasons.find((value): value is number => value !== null) ?? 1;
  const nextSeason = season ?? defaultSeason;
  const next = (page.seasons.find((row) => (row.season ?? 0) === nextSeason)?.maxEpisode ?? 0) + 1;
  const label = (season: number | null) => season ? t("season")+" "+season : t("films");
  const editable = role !== "reviewer" && !universe.archivedAt;
  const storyOptions = stories.map((story) => ({ value: story.id, label: story.title }));
  const locationOptions = Array.from(
    new Map(refs.locations.filter((l) => l.approvedAt).map((l) => [l.id, l])).values(),
  ).map((l) => ({ value: l.versionId, label: l.name }));
  const characterOptions = Array.from(
    new Map(refs.characters.filter((c) => c.approvedAt).map((c) => [c.id, c])).values(),
  ).map((c) => ({ value: c.versionId, label: c.name }));
  return <section className={css.workspace}>
      <header className={css.tools}>
        <Icon name="film" /><h1>{c("stories")}</h1><span className={css.muted}>{page.total}</span>
        <span className={css.grow} />
        {editable && role === "owner" && stories.length > 0 && (
          <div data-tour="stories-ai">
            <SceneGeneratorTrigger
              path={path}
              planCode={plan.code}
              enabled={plan.limits.aiSceneGenerator}
              editable={editable}
              creativeConfig={normalizeCreativeConfig(universe.creativeConfig)}
              stories={storyOptions}
              locations={locationOptions}
              characters={characterOptions}
            />
          </div>
        )}
      </header>
    <ResizableColumns
      storageKey="stories"
      left={{
        title: t("season"),
        icon: "folder",
        defaultWidth: 236,
        minWidth: 180,
        maxWidth: 380,
        content: (
          <div className={css.rail} data-tour="stories-seasons">
            <Link href={path+"/stories"} className={css.item} aria-current={season === undefined || undefined}>
              <Icon name="layers" />{t("all")}<span className={css.end}>{page.seasons.reduce((sum, row) => sum + row.count, 0)}</span></Link>
            {page.seasons.map((row) => <Link key={row.season ?? 0} href={"?season="+(row.season ?? 0)}
              className={css.item} aria-current={(row.season ?? 0) === season || undefined}>
              <Icon name="folder" />{label(row.season)}<span className={css.end}>{row.count}</span>
            </Link>)}
          </div>
        ),
      }}
      center={
        <div className={css.stage} data-tour="stories-grid">
          {!stories.length && <div className={css.empty}><Icon name="film" size={48} /><h2>{c("stories")}</h2><p>{c("storiesIntro")}</p></div>}
          <div className={css.stack}>{pageSeasons.map((seasonGroup) => <section className={css.stack} key={seasonGroup ?? 0}>
            <h2>{label(seasonGroup)}</h2>
            <div className={css.episodeGrid}>
              {stories.filter((item) => item.season === seasonGroup).map((story) => {
                const rows = usage.filter((row) => row.storyId === story.id);
                const shots = rows.filter((row) => row.shotId);
                const seconds = shots.reduce((sum, row) => sum+(row.durationMs ?? 0), 0)/1000;
                return <article className={css.episodeCard} key={story.id}>
                  <Link className={css.frame} href={studioPath(path, "storyboard", story.id)}>
                    <Still id={rows.find((row) => row.pictureId)?.pictureId} icon="film" alt={story.title} />
                    <span className={css.badge}>{seconds} s</span>
                  </Link>
                  <div className={css.tight}>
                    <small>{story.episode ? t("episode")+" "+story.episode+" · " : ""}{languageName(locale, story.language)}</small>
                    <h2>{story.title}</h2>
                    {story.synopsis && <p className={css.episodeSynopsis}>{story.synopsis}</p>}
                    <p className={css.muted}>{new Set(rows.map((row) => row.sceneId)).size} {t("scenes")} · {shots.length} {t("shots")} · {shots.filter((row) => row.status === "approved").length} {t("approved")}</p>
                  </div>
                  <div className={css.episodeActions}>
                    <Link className={css.primary} href={studioPath(path, "storyboard", story.id)}><Icon name="storyboard" size={14} />{c("storyboard")}</Link>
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
      }
      right={editable ? {
        title: c("createStory"),
        icon: "plus",
        defaultWidth: 348,
        minWidth: 260,
        maxWidth: 500,
        content: (
          <div data-tour="stories-create">
            <NewStory key={nextSeason+"-"+next+"-"+stories.length}
              id={id} season={nextSeason} episode={next} isSeries={!!season} />
          </div>
        ),
      } : undefined}
    />
  </section>;
}
