"use client";

import Link from "next/link";
import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { BrowseGallery } from "@/app/browse-gallery";
import { BrowseLayoutToggle } from "@/app/browse-layout-toggle";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useBrowseUrl } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { Tooltip } from "@/app/studio-tooltip";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { studioPath } from "@/modules/universe/preferences";
import { Still } from "../creative-ui";
import { NewStory } from "./story-fields";
import css from "../production.module.css";

export type StoryStageItem = {
  id: string;
  title: string;
  episode: number | null;
  languageLabel: string;
  synopsis: string | null;
  pictureId: string | null;
  seconds: number;
  sceneCount: number;
  shotCount: number;
  approvedCount: number;
};

export type StoryStageGroup = {
  season: number | null;
  label: string;
  stories: StoryStageItem[];
};

type Props = {
  universeId: string;
  path: string;
  editable: boolean;
  nextSeason: number;
  nextEpisode: number;
  isSeries: boolean;
  seasonFilter?: number;
  groups: StoryStageGroup[];
  page: number;
  totalPages: number;
  total: number;
  limit: number;
  itemCount: number;
};

export function StoriesStage({
  universeId,
  path,
  editable,
  nextSeason,
  nextEpisode,
  isSeries,
  seasonFilter,
  groups,
  page,
  totalPages,
  total,
  limit,
  itemCount,
}: Props) {
  const c = useTranslations("creative");
  const t = useTranslations("production");
  const h = useTranslations("hub");
  const { params, push, replace } = useBrowseUrl();
  const query = params.get("q") ?? "";
  const list = params.get("layout") === "list";
  const hasFilter = Boolean(query || seasonFilter !== undefined);

  const updateSearch = useCallback(
    (value: string) => replace({ q: value || null }, true),
    [replace],
  );

  return (
    <div className={css.stage} data-tour="stories-grid">
      <div className={`${css.stack} ${css.storiesStack}`}>
        <div className={css.storiesBar}>
          <BrowseSearchInput
            query={query}
            onSearch={updateSearch}
            placeholder={t("search")}
            label={t("search")}
          />
          <BrowseLayoutToggle />
        </div>

        {groups.length === 0 ? (
          <StudioHubEmpty
            icon={hasFilter ? "search" : "film"}
            title={hasFilter ? t("noItems") : c("stories")}
            description={hasFilter ? undefined : c("storiesIntro")}
            action={hasFilter ? (
              <button
                type="button"
                className={css.btn}
                onClick={() => push({ q: null, season: null }, true)}
              >
                {h("clear")}
              </button>
            ) : editable ? (
              <NewStory
                key={`empty-${nextSeason}-${nextEpisode}`}
                id={universeId}
                season={nextSeason}
                episode={nextEpisode}
                isSeries={isSeries}
              />
            ) : undefined}
          />
        ) : (
          groups.map((group) => (
            <section className={css.stack} key={group.season ?? 0}>
              <h2>{group.label}</h2>
              <BrowseGallery list={list} className={css.episodeGrid}>
                {group.stories.map((story) => (
                  <article className={css.episodeCard} key={story.id}>
                    <Link className={css.frame} href={studioPath(path, "storyboard", story.id)}>
                      <Still id={story.pictureId} icon="film" alt={story.title} />
                    </Link>
                    <div className={css.tight}>
                      <small>
                        {story.episode ? `${t("episode")} ${story.episode} · ` : ""}
                        {`${story.languageLabel} · ${story.seconds} s`}
                      </small>
                      <h2>{story.title}</h2>
                      {story.synopsis && <p className={css.episodeSynopsis}>{story.synopsis}</p>}
                      <p className={css.muted}>
                        {`${story.sceneCount} ${t("scenes")} · ${story.shotCount} ${t("shots")} · ${story.approvedCount} ${t("approved")}`}
                      </p>
                    </div>
                    <div className={css.episodeActions}>
                      <Tooltip content={c("storyboard")} side="top">
                        <Link
                          className={`${css.primary} ${css.episodeIconBtn}`}
                          href={studioPath(path, "storyboard", story.id)}
                          aria-label={c("storyboard")}
                        >
                          <Icon name="storyboard" size={16} />
                        </Link>
                      </Tooltip>
                      <Tooltip content={t("script")} side="top">
                        <Link
                          className={`${css.btn} ${css.episodeIconBtn}`}
                          href={studioPath(path, "script", story.id)}
                          aria-label={t("script")}
                        >
                          <Icon name="script" size={16} />
                        </Link>
                      </Tooltip>
                      <Tooltip content={t("sequence")} side="top">
                        <Link
                          className={`${css.btn} ${css.episodeIconBtn}`}
                          href={studioPath(path, "edit", story.id)}
                          aria-label={t("sequence")}
                        >
                          <Icon name="scissors" size={16} />
                        </Link>
                      </Tooltip>
                    </div>
                  </article>
                ))}
              </BrowseGallery>
            </section>
          ))
        )}

        <StudioPagination
          page={page}
          totalPages={totalPages}
          total={total}
          pageSize={limit}
          itemCount={itemCount}
        />
      </div>
    </div>
  );
}
