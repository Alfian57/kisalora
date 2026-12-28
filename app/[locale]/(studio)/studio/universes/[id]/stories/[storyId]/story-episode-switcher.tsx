"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useLocalBrowseSearch } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { studioPath } from "@/modules/universe/preferences";
import css from "../../production.module.css";

type EpisodeItem = {
  id: string;
  title: string;
  season: number | null;
  episode: number | null;
};

function formatTag(ep: Pick<EpisodeItem, "season" | "episode">) {
  return ep.season && ep.episode ? `S${ep.season} E${ep.episode}` : "";
}

export function StoryEpisodeSwitcher({
  path,
  currentId,
  episodes,
  mode,
  editable,
}: {
  path: string;
  currentId: string;
  episodes: EpisodeItem[];
  mode: "script" | "dialogue" | "storyboard";
  editable: boolean;
}) {
  const ht = useTranslations("hub");
  const et = useTranslations("editor");
  const [open, setOpen] = useState(false);
  const { query, onSearch } = useLocalBrowseSearch("episodeQ");
  const closeMenu = useCallback(() => { onSearch(""); setOpen(false); }, [onSearch]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const current = episodes.find((ep) => ep.id === currentId) ?? episodes[0];
  const currentTag = current ? formatTag(current) : "";
  const filtered = episodes.filter((ep) =>
    `${formatTag(ep)} ${ep.title}`.toLowerCase().includes(query.trim().toLowerCase()),
  );

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) closeMenu();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      closeMenu();
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, closeMenu]);

  useEffect(() => {
    if (open && episodes.length > 5) searchRef.current?.focus();
  }, [open, episodes.length]);

  function episodeHref(targetId: string) {
    const base = studioPath(path, "storyboard", targetId);
    return `${base}?mode=${mode}`;
  }

  return (
    <div ref={wrapRef} className={css.episodeWrap}>
      <Tooltip content={et("switchEpisode")} side="bottom" disabled={open}>
        <button
          ref={triggerRef}
          type="button"
          className={css.episodeTrigger}
          aria-expanded={open}
          aria-haspopup="menu"
          onClick={() => {
            if (open) closeMenu();
            else setOpen(true);
          }}
        >
          <span className="sr-only">{ht("chooseEpisode")}: </span>
          <Icon name="film" size={14} />
          <span className={css.episodeTriggerLabel}>
            {currentTag ? `${currentTag} · ` : ""}{current?.title}
          </span>
          <Icon name="chevronDown" size={13} />
        </button>
      </Tooltip>

      {open && (
        <div className={css.episodeMenu} role="menu" aria-label={et("episodesList")}>
          <div className={css.episodeMenuHead}>{et("episodesList")}</div>
          {(episodes.length > 5 || query) && (
            <label className={css.episodeSearch}>
              <Icon name="search" size={14} />
              <BrowseSearchInput ref={searchRef} query={query} onSearch={onSearch}
                placeholder={ht("searchEpisode")} label={ht("searchEpisode")} />
            </label>
          )}
          <div className={css.episodeMenuList}>
            {filtered.map((ep) => {
              const active = ep.id === currentId;
              const tag = formatTag(ep);
              return (
                <Link
                  key={ep.id}
                  href={episodeHref(ep.id)}
                  prefetch={false}
                  role="menuitemradio"
                  aria-checked={active}
                  className={css.episodeOption}
                  data-active={active || undefined}
                  onClick={closeMenu}
                >
                  <span className={css.episodeOptionTop}>
                    <strong>{tag ? `${tag} · ` : ""}{ep.title}</strong>
                    {active && <Icon name="check" size={14} />}
                  </span>
                  <span className={css.episodeOptionMeta}>
                    {ep.season && ep.episode
                      ? ht("episode", { season: ep.season, episode: ep.episode })
                      : ht("film")}
                  </span>
                </Link>
              );
            })}
            {!filtered.length && <p className={css.episodeMenuEmpty}>{ht("noResult")}</p>}
          </div>
          {editable && (
            <div className={css.episodeMenuFoot}>
              <Link href={`${path}/stories`} className={css.episodeCreateBtn} onClick={closeMenu}>
                <Icon name="plus" size={14} />{ht("newStory")}
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
