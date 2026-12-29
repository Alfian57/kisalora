"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useBrowseUrl, useLocalBrowseSearch } from "@/app/browse-url";
import { Icon, type IconName } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { Still } from "../creative-ui";
import css from "./ai-studio.module.css";

export type ContextEntityItem = {
  id: string;
  versionId: string;
  name: string;
  subtitle?: string;
  imageId: string | null;
  summary: string;
};

export type ContextRelationshipItem = {
  id: string;
  label: string;
  summary: string;
};

export type ContextImageItem = {
  id: string;
  title: string;
};

export function UniverseContextPanel({
  path,
  activeTab,
  promptDraft,
  worldStyleTitle,
  worldStyle,
  characters,
  places,
  worldEntries = [],
  relationships = [],
  images,
  selectedRefIds,
  maxRefs,
  onTogglePromptSnippet,
  onToggleReference,
  onClearReferences,
}: {
  path: string;
  activeTab: "image" | "video" | "scene" | "voice";
  promptDraft: string;
  worldStyleTitle: string;
  worldStyle: string;
  characters: ContextEntityItem[];
  places: ContextEntityItem[];
  worldEntries?: ContextEntityItem[];
  relationships?: ContextRelationshipItem[];
  images: ContextImageItem[];
  selectedRefIds: string[];
  maxRefs: number;
  onTogglePromptSnippet: (snippet: string) => void;
  onToggleReference: (imageId: string) => void;
  onClearReferences: () => void;
}) {
  const t = useTranslations("aiStudio");
  const { query, onSearch } = useLocalBrowseSearch("contextQ");
  const { params, pushLocal } = useBrowseUrl();
  const showAllRefs = params.get("contextRefs") === "all";
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const supportsRefs = activeTab === "image" || activeTab === "video";
  const approvedImageSet = useMemo(() => new Set(images.map((img) => img.id)), [images]);
  const selectedRefSet = useMemo(() => new Set(selectedRefIds), [selectedRefIds]);
  const cleanQuery = query.trim().toLowerCase();

  const matchesStyle = Boolean(worldStyle) && (
    !cleanQuery
    || worldStyle.toLowerCase().includes(cleanQuery)
    || worldStyleTitle.toLowerCase().includes(cleanQuery)
  );
  const filteredChars = useMemo(() => (
    !cleanQuery
      ? characters
      : characters.filter((ch) =>
          ch.name.toLowerCase().includes(cleanQuery)
          || ch.summary.toLowerCase().includes(cleanQuery)
          || (ch.subtitle ?? "").toLowerCase().includes(cleanQuery),
        )
  ), [characters, cleanQuery]);

  const filteredPlaces = useMemo(() => (
    !cleanQuery
      ? places
      : places.filter((pl) =>
          pl.name.toLowerCase().includes(cleanQuery)
          || pl.summary.toLowerCase().includes(cleanQuery)
          || (pl.subtitle ?? "").toLowerCase().includes(cleanQuery),
        )
  ), [places, cleanQuery]);

  const filteredWorld = useMemo(() => (
    !cleanQuery
      ? worldEntries
      : worldEntries.filter((w) =>
          w.name.toLowerCase().includes(cleanQuery)
          || w.summary.toLowerCase().includes(cleanQuery)
          || (w.subtitle ?? "").toLowerCase().includes(cleanQuery),
        )
  ), [worldEntries, cleanQuery]);

  const filteredRelationships = useMemo(() => (
    !cleanQuery
      ? relationships
      : relationships.filter((r) =>
          r.label.toLowerCase().includes(cleanQuery)
          || r.summary.toLowerCase().includes(cleanQuery),
        )
  ), [relationships, cleanQuery]);

  const filteredImages = useMemo(() => (
    !cleanQuery
      ? images
      : images.filter((img) => img.title.toLowerCase().includes(cleanQuery))
  ), [images, cleanQuery]);

  const hasAnyMatch = matchesStyle || filteredChars.length > 0 || filteredPlaces.length > 0
    || filteredWorld.length > 0 || filteredRelationships.length > 0 || filteredImages.length > 0;
  const normalizedPrompt = promptDraft.trim();

  function isSnippetActive(snippet: string) {
    const clean = snippet.trim();
    return Boolean(clean) && normalizedPrompt.includes(clean);
  }

  function toggleSection(key: string) {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function sectionHeader(key: string, icon: IconName, label: string, count?: number) {
    const isClosed = Boolean(collapsed[key]);
    return (
      <button
        type="button"
        className={css.ctxSectionToggle}
        aria-expanded={!isClosed}
        onClick={() => toggleSection(key)}
      >
        <span className={css.ctxSectionTitle}>
          <Icon name={icon} size={13} />
          <span>{label}</span>
          {count !== undefined && <span className={css.ctxCountPill}>{count}</span>}
        </span>
        <Icon name={isClosed ? "chevronRight" : "chevronDown"} size={14} />
      </button>
    );
  }

  const styleSnippet = worldStyle ? `Style: ${worldStyle}` : "";
  const styleInserted = isSnippetActive(styleSnippet);
  const visibleImages = showAllRefs || cleanQuery ? filteredImages : filteredImages.slice(0, 8);

  return (
    <div className={css.ctxPanel}>
      <div className={css.ctxGuide}>
        <div className={css.ctxGuideTop}>
          <p>{t("contextHint")}</p>
        </div>
        {supportsRefs && selectedRefIds.length > 0 && (
          <div className={css.ctxActiveBar}>
            <span className={css.ctxActiveCount}>
              <Icon name="image" size={12} />
              {t("contextRefsCount", { count: selectedRefIds.length })}
            </span>
            <button type="button" className={css.ctxLinkBtn} onClick={onClearReferences}>
              {t("contextClearRefs")}
            </button>
          </div>
        )}
      </div>

      <div className={css.ctxSearch}>
        <Icon name="search" size={14} />
        <BrowseSearchInput query={query} onSearch={onSearch} placeholder={t("contextSearchPlaceholder")}
          label={t("contextSearchPlaceholder")} />
        {query && (
          <Tooltip content={t("cancel")} side="top">
            <button
              type="button"
              className={css.ctxClearSearch}
              aria-label={t("cancel")}
              onClick={() => onSearch("")}
            >
              <Icon name="close" size={12} />
            </button>
          </Tooltip>
        )}
      </div>

      {cleanQuery && !hasAnyMatch ? (
        <StudioHubEmpty embedded headingLevel={3} icon="search" title={t("contextNoMatch")} />
      ) : (
        <div className={css.ctxGroups}>
          {matchesStyle && (
            <section className={css.ctxSection}>
              {sectionHeader("style", "palette", t("worldStyleHeading"))}
              {!collapsed.style && (
                <div
                  className={css.ctxStyleCard}
                  data-inserted={styleInserted || undefined}
                >
                  {worldStyleTitle && <strong className={css.ctxEntityName}>{worldStyleTitle}</strong>}
                  <p className={css.ctxSummary}>{worldStyle}</p>
                  <div className={css.ctxActionRow}>
                    <button
                      type="button"
                      className={styleInserted ? css.ctxActionBtnActive : css.ctxActionBtn}
                      aria-pressed={styleInserted}
                      onClick={() => onTogglePromptSnippet(styleSnippet)}
                    >
                      <Icon name={styleInserted ? "check" : "plus"} size={12} />
                      <span>{styleInserted ? t("contextAdded") : t("insertContext")}</span>
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {(!cleanQuery || filteredChars.length > 0) && (
            <section className={css.ctxSection}>
              {sectionHeader("characters", "users", t("charactersHeading"), filteredChars.length)}
              {!collapsed.characters && (
                filteredChars.length === 0 ? (
                  <StudioHubEmpty
                    embedded
                    headingLevel={3}
                    icon="users"
                    title={t("charactersHeading")}
                    action={
                      <Link className={css.btn} href={`${path}/characters`}>
                        {t("contextEmptyCharacters")}
                      </Link>
                    }
                  />
                ) : (
                  <div className={css.ctxList}>
                    {filteredChars.map((ch) => {
                      const snippet = ch.summary ? `${ch.name}: ${ch.summary}` : ch.name;
                      const inserted = isSnippetActive(snippet);
                      const hasRef = Boolean(ch.imageId && approvedImageSet.has(ch.imageId));
                      const refActive = Boolean(ch.imageId && selectedRefSet.has(ch.imageId));
                      return (
                        <article
                          key={ch.id}
                          className={css.ctxCard}
                          data-inserted={inserted || refActive || undefined}
                        >
                          <div className={css.ctxCardBody}>
                            <span className={css.ctxAvatar} data-empty={!ch.imageId || undefined}>
                              <Still id={ch.imageId} alt={ch.name} icon="user" size={18} />
                            </span>
                            <div className={css.ctxCardText}>
                              <strong className={css.ctxEntityName}>{ch.name}</strong>
                              {ch.subtitle && <span className={css.ctxSubtitle}>{ch.subtitle}</span>}
                            </div>
                          </div>
                          {ch.summary && <p className={css.ctxSummary}>{ch.summary}</p>}
                          <div className={css.ctxActionRow}>
                            <Tooltip content={inserted ? t("contextRemovePrompt") : t("insertContext")} side="top">
                              <button
                                type="button"
                                className={inserted ? css.ctxActionBtnActive : css.ctxActionBtn}
                                aria-pressed={inserted}
                                onClick={() => onTogglePromptSnippet(snippet)}
                              >
                                <Icon name={inserted ? "check" : "plus"} size={12} />
                                <span>{inserted ? t("contextAdded") : t("contextAddPrompt")}</span>
                              </button>
                            </Tooltip>
                            {supportsRefs && hasRef && ch.imageId && (
                              <Tooltip content={t("useAsReference")} side="top">
                                <button
                                  type="button"
                                  className={refActive ? css.ctxRefBtnActive : css.ctxActionBtn}
                                  aria-pressed={refActive}
                                  onClick={() => onToggleReference(ch.imageId!)}
                                >
                                  <Icon name={refActive ? "check" : "image"} size={12} />
                                  <span>{refActive ? t("contextRefActive") : t("contextAddRef")}</span>
                                </button>
                              </Tooltip>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )
              )}
            </section>
          )}

          {(!cleanQuery || filteredPlaces.length > 0) && (
            <section className={css.ctxSection}>
              {sectionHeader("places", "mapPin", t("placesHeading"), filteredPlaces.length)}
              {!collapsed.places && (
                filteredPlaces.length === 0 ? (
                  <StudioHubEmpty
                    embedded
                    headingLevel={3}
                    icon="mapPin"
                    title={t("placesHeading")}
                    action={
                      <Link className={css.btn} href={`${path}/places`}>
                        {t("contextEmptyPlaces")}
                      </Link>
                    }
                  />
                ) : (
                  <div className={css.ctxList}>
                    {filteredPlaces.map((pl) => {
                      const snippet = pl.summary ? `${pl.name}: ${pl.summary}` : pl.name;
                      const inserted = isSnippetActive(snippet);
                      const hasRef = Boolean(pl.imageId && approvedImageSet.has(pl.imageId));
                      const refActive = Boolean(pl.imageId && selectedRefSet.has(pl.imageId));
                      return (
                        <article
                          key={pl.id}
                          className={css.ctxCard}
                          data-inserted={inserted || refActive || undefined}
                        >
                          <div className={css.ctxCardBody}>
                            <span className={css.ctxAvatar} data-empty={!pl.imageId || undefined}>
                              <Still id={pl.imageId} alt={pl.name} icon="mapPin" size={18} />
                            </span>
                            <div className={css.ctxCardText}>
                              <strong className={css.ctxEntityName}>{pl.name}</strong>
                              {pl.subtitle && <span className={css.ctxSubtitle}>{pl.subtitle}</span>}
                            </div>
                          </div>
                          {pl.summary && <p className={css.ctxSummary}>{pl.summary}</p>}
                          <div className={css.ctxActionRow}>
                            <Tooltip content={inserted ? t("contextRemovePrompt") : t("insertContext")} side="top">
                              <button
                                type="button"
                                className={inserted ? css.ctxActionBtnActive : css.ctxActionBtn}
                                aria-pressed={inserted}
                                onClick={() => onTogglePromptSnippet(snippet)}
                              >
                                <Icon name={inserted ? "check" : "plus"} size={12} />
                                <span>{inserted ? t("contextAdded") : t("contextAddPrompt")}</span>
                              </button>
                            </Tooltip>
                            {supportsRefs && hasRef && pl.imageId && (
                              <Tooltip content={t("useAsReference")} side="top">
                                <button
                                  type="button"
                                  className={refActive ? css.ctxRefBtnActive : css.ctxActionBtn}
                                  aria-pressed={refActive}
                                  onClick={() => onToggleReference(pl.imageId!)}
                                >
                                  <Icon name={refActive ? "check" : "image"} size={12} />
                                  <span>{refActive ? t("contextRefActive") : t("contextAddRef")}</span>
                                </button>
                              </Tooltip>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )
              )}
            </section>
          )}

          {(!cleanQuery || filteredWorld.length > 0) && worldEntries.length > 0 && (
            <section className={css.ctxSection}>
              {sectionHeader("world", "book", t("worldHeading"), filteredWorld.length)}
              {!collapsed.world && (
                <div className={css.ctxList}>
                  {filteredWorld.map((entry) => {
                    const snippet = entry.summary ? `${entry.name}: ${entry.summary}` : entry.name;
                    const inserted = isSnippetActive(snippet);
                    const hasRef = Boolean(entry.imageId && approvedImageSet.has(entry.imageId));
                    const refActive = Boolean(entry.imageId && selectedRefSet.has(entry.imageId));
                    return (
                      <article
                        key={entry.id}
                        className={css.ctxCard}
                        data-inserted={inserted || refActive || undefined}
                      >
                        <div className={css.ctxCardBody}>
                          <span className={css.ctxAvatar} data-empty={!entry.imageId || undefined}>
                            <Still id={entry.imageId} alt={entry.name} icon="book" size={18} />
                          </span>
                          <div className={css.ctxCardText}>
                            <strong className={css.ctxEntityName}>{entry.name}</strong>
                            {entry.subtitle && <span className={css.ctxSubtitle}>{entry.subtitle}</span>}
                          </div>
                        </div>
                        {entry.summary && <p className={css.ctxSummary}>{entry.summary}</p>}
                        <div className={css.ctxActionRow}>
                          <Tooltip content={inserted ? t("contextRemovePrompt") : t("insertContext")}>
                            <button
                              type="button"
                              className={inserted ? css.ctxActionBtnActive : css.ctxActionBtn}
                              aria-pressed={inserted}
                              onClick={() => onTogglePromptSnippet(snippet)}
                            >
                              <Icon name={inserted ? "check" : "plus"} size={12} />
                              <span>{inserted ? t("contextAdded") : t("contextAddPrompt")}</span>
                            </button>
                          </Tooltip>
                          {supportsRefs && hasRef && entry.imageId && (
                            <Tooltip content={t("useAsReference")}>
                              <button
                                type="button"
                                className={refActive ? css.ctxRefBtnActive : css.ctxActionBtn}
                                aria-pressed={refActive}
                                onClick={() => onToggleReference(entry.imageId!)}
                              >
                                <Icon name={refActive ? "check" : "image"} size={12} />
                                <span>{refActive ? t("contextRefActive") : t("contextAddRef")}</span>
                              </button>
                            </Tooltip>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {(!cleanQuery || filteredRelationships.length > 0) && relationships.length > 0 && (
            <section className={css.ctxSection}>
              {sectionHeader("relationships", "network", t("relationshipsHeading"), filteredRelationships.length)}
              {!collapsed.relationships && (
                <div className={css.ctxList}>
                  {filteredRelationships.map((rel) => {
                    const snippet = `Relationship (${rel.label}): ${rel.summary}`;
                    const inserted = isSnippetActive(snippet);
                    return (
                      <article key={rel.id} className={css.ctxCard} data-inserted={inserted || undefined}>
                        <strong className={css.ctxEntityName}>{rel.label}</strong>
                        {rel.summary && <p className={css.ctxSummary}>{rel.summary}</p>}
                        <div className={css.ctxActionRow}>
                          <button
                            type="button"
                            className={inserted ? css.ctxActionBtnActive : css.ctxActionBtn}
                            aria-pressed={inserted}
                            onClick={() => onTogglePromptSnippet(snippet)}
                          >
                            <Icon name={inserted ? "check" : "plus"} size={12} />
                            <span>{inserted ? t("contextAdded") : t("contextAddPrompt")}</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {(!cleanQuery || filteredImages.length > 0) && (
            <section className={css.ctxSection}>
              {sectionHeader("references", "image", t("referencesHeading"), filteredImages.length)}
              {!collapsed.references && (
                !supportsRefs ? (
                  <p className={css.ctxNotice}>{t("contextRefVoiceHint")}</p>
                ) : filteredImages.length === 0 ? (
                  <StudioHubEmpty embedded headingLevel={3} icon="image" title={t("referencesHeading")} description={t("noReferences")} />
                ) : (
                  <>
                    <div className={css.refGrid}>
                      {visibleImages.map((img) => {
                        const orderIdx = selectedRefIds.indexOf(img.id);
                        const isSelected = orderIdx >= 0;
                        const capped = !isSelected && selectedRefIds.length >= maxRefs;
                        return (
                          <Tooltip key={img.id} content={img.title} side="top">
                            <button
                              type="button"
                              className={css.refTile}
                              disabled={capped}
                              aria-pressed={isSelected}
                              data-selected={isSelected || undefined}
                              data-capped={capped || undefined}
                              onClick={() => onToggleReference(img.id)}
                            >
                              <span className={css.refThumb}>
                                <Still id={img.id} alt={img.title} />
                                {isSelected && (
                                  <span className={css.refOrderBadge} aria-hidden="true">
                                    {maxRefs > 1 ? orderIdx + 1 : "✓"}
                                  </span>
                                )}
                              </span>
                              <span className={css.refCaption}>{img.title}</span>
                            </button>
                          </Tooltip>
                        );
                      })}
                    </div>
                    {!cleanQuery && filteredImages.length > 8 && (
                      <button
                        type="button"
                        className={css.ctxExpandBtn}
                        onClick={() => pushLocal({ contextRefs: showAllRefs ? null : "all" })}
                      >
                        {showAllRefs
                          ? t("contextShowLess")
                          : t("contextShowMore", { count: filteredImages.length })}
                      </button>
                    )}
                  </>
                )
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
