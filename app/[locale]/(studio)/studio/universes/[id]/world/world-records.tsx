"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { StudioPagination } from "@/app/studio-pagination";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { Tooltip } from "@/app/studio-tooltip";
import { FieldCaption } from "@/app/form-fields";
import { useBrowseUrl } from "@/app/browse-url";
import { BrowseSearchInput } from "@/app/browse-search-input";
import dialogStyles from "@/app/dialog.module.css";
import workspace from "@/app/workspace.module.css";
import { recordKinds } from "@/modules/world/contracts";
import type { EntityHistoryEntry, LocationHistorySnapshot, WorldRecordHistorySnapshot } from "@/modules/history/entity-history";
import type { EntityConnections } from "@/modules/universe/connections";
import { sanitizeSlug, type NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { Still, useSave, type Option } from "../creative-ui";
import type { Place, Usage } from "../reference-data";
import { EntityConnectionsPanel } from "../entity-connections-panel";
import { EntityHistoryPanel } from "../entity-history-panel";
import { HistoryPreviewBanner, StudioEmptyState, UsageListTab } from "../studio-cards";
import { WorldForm, type Entry, type Kind } from "./world-form";
import { WorldDetailsTab } from "./world-details-tab";
import { WorldProfileStudio } from "./world-profile-studio";
import { ResizableColumns } from "../resizable-panels";
import { AiPromptDialog } from "../ai/ai-prompt-drawer";
import type { AiCapabilityFlags } from "@/modules/generation/provider-availability";
import type { PlanLimits } from "@/modules/plans/catalog";
import css from "../production.module.css";
import tabCss from "../characters/character-tabs.module.css";

type Props = {
  id: string; path: string; usage: Usage; isOwner?: boolean; editable: boolean; images: Option[]; stories: Option[];
  plan: { code: string; limits: PlanLimits }; provider: "mock" | "live";
  aiCapabilities?: AiCapabilityFlags;
  creativeConfig: NormalizedCreativeConfig;
  connectionsByWorld: Record<string, EntityConnections>;
  connectionsByPlace: Record<string, EntityConnections>;
  people: Option[]; locations: Place[]; records: Entry[]; initial: string;
  browserItems: { id: string; kind: Kind; name: string; image: string | null; archivedAt: Date | null }[];
  browserCounts: Partial<Record<Kind, number>>; browserTotal: number;
  browserPage: number; browserTotalPages: number; browserLimit: number;
};

type WorldTab = "details" | "profile" | "usage";
const builtinKinds = ["location", ...recordKinds] as const;
const builtinKindSet = new Set<string>(builtinKinds);

export function WorldRecords({
  id, path, usage, isOwner = false, editable, images, stories, plan, provider, aiCapabilities,
  creativeConfig, connectionsByWorld, connectionsByPlace,
  people, locations, records, initial,
  browserItems, browserCounts, browserTotal, browserPage, browserTotalPages, browserLimit,
}: Props) {
  const router = useRouter();
  const isId = useLocale() === "id";
  const t = useTranslations("production");
  const c = useTranslations("creative");
  const w = useTranslations("world");
  const wd = useTranslations("worldDetails");
  const h = useTranslations("hub");
  const ai = useTranslations("aiStudio");

  const [aiOpen, setAiOpen] = useState(false);
  const [propsSheetBusy, setPropsSheetBusy] = useState(false);
  const [propsSheetOpen, setPropsSheetOpen] = useState(false);
  const [propsSheetConsent, setPropsSheetConsent] = useState(false);
  const [createKind, setCreateKind] = useState<Kind | null>(null);
  const [customKindDraft, setCustomKindDraft] = useState("");

  const customCats = creativeConfig.worldCategories;
  const allKinds: Kind[] = Array.from(
    new Set<Kind>([
      ...builtinKinds,
      ...customCats.map((cat) => cat.slug),
      ...records.map((rec) => rec.kind),
    ]),
  );

  const labelForKind = (kind: string) => {
    const custom = customCats.find((cat) => cat.slug === kind);
    if (custom) return custom.label;
    if (builtinKindSet.has(kind)) return t(kind as (typeof builtinKinds)[number]);
    return kind.replace(/[-_]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
  };

  const activeProps = records.filter((rec) => rec.kind === "prop" && !rec.archivedAt);

  async function submitWorldPropsSheet() {
    if (propsSheetBusy || activeProps.length < 2) return;
    if (provider === "live" && !propsSheetConsent) return;
    setPropsSheetBusy(true);
    try {
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(id)}/props-sheet`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify(
          provider === "live" ? { providerProcessingAccepted: true } : {},
        ),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = body?.error?.code;
        notifyError(
          code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? ai("providerDisabled")
            : (isId ? "Gagal menjadwalkan Props Sheet." : "Failed to queue Props Sheet."),
        );
        return;
      }
      const json = (await res.json()) as { data?: { creditsReserved?: number; propIds?: string[] } };
      notifySuccess(
        isId
          ? `Props Sheet 1 gambar (${json.data?.propIds?.length ?? Math.min(activeProps.length, 8)} prop · ${json.data?.creditsReserved ?? 8} kredit) masuk antrean!`
          : `1-image Props Sheet (${json.data?.propIds?.length ?? Math.min(activeProps.length, 8)} props · ${json.data?.creditsReserved ?? 8} credits) queued!`,
      );
      setPropsSheetOpen(false);
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal menjadwalkan Props Sheet." : "Failed to queue Props Sheet.");
    } finally {
      setPropsSheetBusy(false);
    }
  }

  const [editingDetails, setEditingDetails] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<EntityHistoryEntry<WorldRecordHistorySnapshot | LocationHistorySnapshot>[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [previewEntry, setPreviewEntry] = useState<EntityHistoryEntry<WorldRecordHistorySnapshot | LocationHistorySnapshot> | null>(null);

  const places = Array.from(new Map(locations.map((row) => [row.id, row])).values());
  const { params, push, replace, pushLocal } = useBrowseUrl();
  const query = params.get("q") ?? "";
  const activeKind = params.get("kind") ?? "";
  const updateSearch = useCallback((value: string) => replace({ q: value || null }, true), [replace]);
  const updateKind = useCallback((value: string) => push({ kind: value || null }, true), [push]);
  const allKindsTotal = Object.values(browserCounts).reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const visibleKinds = activeKind ? allKinds.filter((key) => key === activeKind) : allKinds;
  const hasFilter = Boolean(query || activeKind);

  const items = [
    ...places.map((row) => ({ id: row.id, kind: "location" as const, name: row.name, image: row.imageId, archivedAt: null })),
    ...records.map((row) => ({
      id: row.id, kind: row.kind, name: row.versions[0].title, image: row.versions[0].referenceId, archivedAt: row.archivedAt,
    })),
  ];

  const picked = params.get("location") ?? params.get("record") ?? initial;
  const chronology = params.get("view") === "timeline";
  const { busy, save } = useSave();

  const entry = records.find((row) => row.id === picked || row.versions.some((v) => v.id === picked))
    ?? (!places.length && !picked ? records[0] : undefined);
  const place = !entry
    ? locations.find((row) => row.versionId === picked) ?? places.find((row) => row.id === picked) ?? places[0]
    : undefined;
  const version = entry?.versions.find((row) => row.id === picked) ?? entry?.versions[0];
  const category: Kind = entry?.kind ?? "location";

  const activeEntityId = entry?.id ?? place?.id ?? null;
  const activeEntityKind: "world_record" | "location" | null = entry ? "world_record" : place ? "location" : null;
  const historyEndpoint = activeEntityId && activeEntityKind
    ? activeEntityKind === "world_record"
      ? `/api/v1/world-records/${encodeURIComponent(activeEntityId)}/history`
      : `/api/v1/locations/${encodeURIComponent(activeEntityId)}/history`
    : null;

  const rawTab = params.get("tab");
  const activeTab: WorldTab = rawTab === "usage"
    ? "usage"
    : rawTab === "profile" && Boolean(entry)
      ? "profile"
      : "details";

  const setTab = useCallback((next: WorldTab) => {
    setEditingDetails(false);
    setEditingProfile(false);
    pushLocal({ tab: next === "details" ? null : next, view: null });
  }, [pushLocal]);

  const loadHistory = useCallback(async () => {
    if (!historyEndpoint) {
      setHistoryEntries([]);
      return;
    }
    setHistoryLoading(true);
    try {
      const res = await fetch(historyEndpoint, { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as { data?: EntityHistoryEntry<WorldRecordHistorySnapshot | LocationHistorySnapshot>[] };
        setHistoryEntries(Array.isArray(json.data) ? json.data : []);
      }
    } catch {
      // Ignore transient fetch errors
    } finally {
      setHistoryLoading(false);
    }
  }, [historyEndpoint]);

  const revStamp = entry
    ? `${entry.id}:${entry.profileRevision}:${version?.revision ?? 0}:${entry.archivedAt ? 1 : 0}`
    : place
      ? `${place.id}:${place.revision}`
      : "";

  const [prevActiveEntityId, setPrevActiveEntityId] = useState<string | null>(activeEntityId);
  if (activeEntityId !== prevActiveEntityId) {
    setPrevActiveEntityId(activeEntityId);
    setPreviewEntry(null);
    setEditingDetails(false);
    setEditingProfile(false);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadHistory(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadHistory, revStamp]);

  // Build effective display models when previewing a historical snapshot
  const isPreview = Boolean(previewEntry);
  const previewRecordSnap = isPreview && activeEntityKind === "world_record"
    ? (previewEntry!.snapshot as WorldRecordHistorySnapshot)
    : null;
  const previewLocationSnap = isPreview && activeEntityKind === "location"
    ? (previewEntry!.snapshot as LocationHistorySnapshot)
    : null;

  const displayEntry: Entry | undefined = entry
    ? previewRecordSnap
      ? {
          ...entry,
          profile: previewRecordSnap.profile,
          archivedAt: previewRecordSnap.archived ? new Date() : null,
        }
      : entry
    : undefined;

  const displayVersion: Entry["versions"][number] | undefined = version
    ? previewRecordSnap
      ? {
          ...version,
          title: previewRecordSnap.title,
          description: previewRecordSnap.description,
          referenceId: previewRecordSnap.referenceId,
          details: previewRecordSnap.details,
        }
      : version
    : undefined;

  const displayPlace: Place | undefined = place
    ? previewLocationSnap
      ? {
          ...place,
          name: previewLocationSnap.name,
          description: previewLocationSnap.description,
          imageId: previewLocationSnap.imageId,
          details: previewLocationSnap.details,
        }
      : place
    : undefined;

  const name = displayPlace?.name ?? displayVersion?.title;
  const description = displayPlace?.description ?? displayVersion?.description ?? "";
  const ref = displayPlace?.imageId ?? displayVersion?.referenceId;
  const versionId = place?.versionId ?? version?.id;
  const canEditNow = editable && !isPreview && !entry?.archivedAt;

  const options = places.map((item) => ({ value: item.id, label: item.name }));
  const other = records.filter((row) => row.id !== entry?.id && !row.archivedAt)
    .map((row) => ({ value: row.id, label: row.versions[0].title }));
  const regions = records.filter((row) => row.kind === "region" && !row.archivedAt)
    .map((row) => ({ value: row.id, label: row.versions[0].title }));
  const events = records.filter((row) => !row.archivedAt && row.versions[0].details.chronology)
    .sort((a, b) => (a.versions[0].details.chronology ?? "").localeCompare(b.versions[0].details.chronology ?? "", undefined, { numeric: true }));

  const itemUsage = versionId
    ? usage.filter((row) => row.location === versionId || row.props.includes(versionId))
    : [];

  function choose(key: string) {
    setPreviewEntry(null);
    setEditingDetails(false);
    setEditingProfile(false);
    if (locations.some((row) => row.id === key || row.versionId === key)) pushLocal({ location: key, record: null, view: null });
    else if (records.some((row) => row.id === key || row.versions.some((v) => v.id === key))) pushLocal({ record: key, location: null, view: null });
    else if (createKind === "location") pushLocal({ location: key, record: null, view: null });
    else pushLocal({ record: key, location: null, view: null });
    setCreateKind(null);
  }

  const worldPrompt = name
    ? [
        `Worldbuilding visual for ${name} (${labelForKind(category)})`,
        description,
        "Rich atmospheric visual design, cinematic lighting",
      ].filter(Boolean).join(". ").slice(0, 1800)
    : "";

  const isEditingActiveTab = activeTab === "details" ? editingDetails : activeTab === "profile" ? editingProfile : false;

  function toggleHeroEdit() {
    if (activeTab === "details") setEditingDetails((v) => !v);
    else if (activeTab === "profile") setEditingProfile((v) => !v);
  }

  return (
    <section className={css.workspace}>
      <header className={css.tools} data-tour="world-toolbar">
        <Icon name="globe" />
        <h1>{w("title")}</h1>
        <span className={css.muted}>{items.length}</span>
        <button
          type="button"
          className={css.tab}
          aria-pressed={chronology}
          onClick={() => pushLocal({ view: chronology ? null : "timeline" })}
        >
          <Icon name="history" size={15} />
          {t("timeline")}
        </button>
        <span className={css.grow} />
        {editable && isOwner && (aiCapabilities?.image ?? true) && activeProps.length >= 2 && (
          <button
            type="button"
            className={css.tab}
            disabled={propsSheetBusy}
            onClick={() => {
              setPropsSheetConsent(false);
              setPropsSheetOpen(true);
            }}
          >
            <Icon name="grid" size={14} />
            {isId
              ? `1 Foto Semua Prop (${Math.min(activeProps.length, 8)})`
              : `1-Photo All Props (${Math.min(activeProps.length, 8)})`}
          </button>
        )}
        {editable && (
          <button type="button" className={css.btn} onClick={() => setCreateKind("location")}>
            <Icon name="plus" size={15} />
            {w("create")}
          </button>
        )}
        {editable && isOwner && (
          <button type="button" className={css.primary} onClick={() => setAiOpen(true)}>
            <Icon name="sparkles" size={15} />
            {ai("generateWorld")}
          </button>
        )}
      </header>

      <ResizableColumns
        storageKey="world"
        left={{
          tourId: "world-list",
          title: w("title"),
          icon: "globe",
          defaultWidth: 256,
          minWidth: 190,
          maxWidth: 420,
          content: (
            <div className={css.tight}>
              <BrowseSearchInput query={query} onSearch={updateSearch} placeholder={t("search")} label={t("search")} />
              <select
                aria-label={t("kind")}
                value={activeKind}
                onChange={(e) => updateKind(e.target.value)}
              >
                <option value="">{`${t("all")} (${allKindsTotal})`}</option>
                {allKinds.map((key) => (
                  <option key={key} value={key}>
                    {`${labelForKind(key)} (${browserCounts[key] ?? 0})`}
                  </option>
                ))}
              </select>
              {visibleKinds.map((key) => {
                const rows = browserItems.filter((item) => item.kind === key);
                if (!rows.length && (hasFilter || browserTotal === 0)) return null;
                const kindTitle = labelForKind(key);
                return (
                  <div key={key}>
                    <div className={css.row}>
                      <span className={css.eyebrow}>{kindTitle} · {browserCounts[key] ?? 0}</span>
                      {editable && (
                        <Tooltip content={`${w("create")} · ${kindTitle}`}>
                          <button
                            type="button"
                            className={`${css.tab} ${css.end}`}
                            aria-label={`${w("create")} · ${kindTitle}`}
                            onClick={() => setCreateKind(key)}
                          >
                            <Icon name="plus" size={14} />
                          </button>
                        </Tooltip>
                      )}
                    </div>
                    <div className={css.rail}>
                      {rows.map((row) => (
                        <button
                          key={row.id}
                          type="button"
                          className={css.item}
                          onClick={() => choose(row.id)}
                          aria-current={row.id === activeEntityId || undefined}
                        >
                          <span className={css.avatar} data-empty={!row.image || undefined}>
                            <Still id={row.image} alt="" icon={row.kind === "location" ? "mapPin" : "book"} size={18} />
                          </span>
                          <span className={css.ellipsis}>
                            <strong>{row.name}</strong>
                            {row.archivedAt && <small>{w("archived")}</small>}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
              {browserTotal === 0 && (
                <StudioHubEmpty
                  embedded
                  headingLevel={3}
                  icon={hasFilter ? "search" : "globe"}
                  title={hasFilter ? t("noItems") : w("title")}
                  description={hasFilter ? undefined : c("locationsIntro")}
                  action={hasFilter ? (
                    <button type="button" className={css.btn} onClick={() => push({ q: null, kind: null }, true)}>{h("clear")}</button>
                  ) : editable ? (
                    <button type="button" className={css.primary} onClick={() => setCreateKind(activeKind || "location")}>
                      <Icon name="plus" size={14} />{w("create")}
                    </button>
                  ) : undefined}
                />
              )}
              <StudioPagination
                compact
                page={browserPage}
                totalPages={browserTotalPages}
                total={browserTotal}
                pageSize={browserLimit}
                itemCount={browserItems.length}
              />
            </div>
          ),
        }}
        center={
          <div className={css.stage} data-tour="world-stage">
            {chronology ? (
              <div className={css.stack}>
                <h2>{t("timeline")}</h2>
                {events.map((row) => (
                  <button key={row.id} type="button" className={css.item} onClick={() => choose(row.id)}>
                    <span className={css.mono}>{row.versions[0].details.chronology}</span>
                    <span>
                      <strong>{row.versions[0].title}</strong>
                      <small>{row.versions[0].description}</small>
                    </span>
                  </button>
                ))}
                {!events.length && (
                  <StudioEmptyState icon="history" title={t("timeline")} body={t("noItems")} stage />
                )}
              </div>
            ) : !name ? (
              <StudioEmptyState
                icon="globe"
                title={w("title")}
                body={c("locationsIntro")}
                stage
                actions={editable ? (
                  <button type="button" className={css.primary} onClick={() => setCreateKind("location")}>
                    <Icon name="plus" size={14} />
                    {w("create")}
                  </button>
                ) : undefined}
              />
            ) : (
              <div className={css.stack}>
                {previewEntry && (
                  <HistoryPreviewBanner
                    versionNumber={previewEntry.versionNumber}
                    subtitle={t("historyPreviewReadOnly")}
                    editable={editable}
                    onExit={() => setPreviewEntry(null)}
                  />
                )}

                <section className={tabCss.heroBanner}>
                  {ref && (
                    <div className={tabCss.heroBg} aria-hidden="true">
                      <Still id={ref} alt={name} icon="globe" />
                    </div>
                  )}
                  <div className={tabCss.heroScrim} aria-hidden="true" />
                  <div className={tabCss.heroMain}>
                    <h2 className={tabCss.heroName}>{name}</h2>
                    <span className={tabCss.heroRole}>
                      {labelForKind(category)}{displayEntry?.archivedAt ? ` · ${w("archived")}` : ""}
                    </span>
                    {description && <p className={tabCss.heroIdentity}>{description}</p>}
                  </div>

                  {(activeTab === "details" || activeTab === "profile") && (
                    <div className={tabCss.heroPersonaBar}>
                      <div className={tabCss.heroPersonaMeta}>
                        <h3>{activeTab === "details" ? t("worldDetailsHeroTitle") : wd("title")}</h3>
                        <small>{activeTab === "details" ? t("worldDetailsHeroSubtitle") : wd("subtitle")}</small>
                      </div>
                      <div className={css.row}>
                        {entry && editable && !isPreview && (
                          <Tooltip content={entry.archivedAt ? w("restore") : w("archive")} wrapDisabled>
                            <button
                              type="button"
                              className={tabCss.heroIconBtn}
                              disabled={busy}
                              aria-label={entry.archivedAt ? w("restore") : w("archive")}
                              onClick={() => void save(`/api/v1/world-records/${entry.id}`, {
                                action: entry.archivedAt ? "restore" : "archive",
                              }, "POST", () => { void loadHistory(); })}
                            >
                              <Icon name={entry.archivedAt ? "history" : "archive"} size={15} />
                            </button>
                          </Tooltip>
                        )}
                        {canEditNow && (
                          <Tooltip content={isEditingActiveTab ? t("close") : t("edit")}>
                            <button
                              type="button"
                              className={tabCss.heroIconBtn}
                              data-active={isEditingActiveTab || undefined}
                              aria-label={isEditingActiveTab ? t("close") : t("edit")}
                              onClick={toggleHeroEdit}
                            >
                              <Icon name={isEditingActiveTab ? "close" : "edit"} size={15} />
                            </button>
                          </Tooltip>
                        )}
                      </div>
                    </div>
                  )}
                </section>

                <div className={tabCss.tabBar} role="tablist" aria-label={w("title")}>
                  <button
                    type="button"
                    role="tab"
                    className={tabCss.tabBtn}
                    aria-selected={activeTab === "details"}
                    onClick={() => setTab("details")}
                  >
                    <Icon name={category === "location" ? "mapPin" : "sliders"} size={14} />
                    <span>{t("worldTabDetails")}</span>
                  </button>
                  {entry && (
                    <button
                      type="button"
                      role="tab"
                      className={tabCss.tabBtn}
                      aria-selected={activeTab === "profile"}
                      onClick={() => setTab("profile")}
                    >
                      <Icon name="book" size={14} />
                      <span>{t("worldTabEncyclopedia")}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="tab"
                    className={tabCss.tabBtn}
                    aria-selected={activeTab === "usage"}
                    onClick={() => setTab("usage")}
                  >
                    <Icon name="link" size={14} />
                    <span>{t("usedIn")}</span>
                    <span className={tabCss.tabCount}>{itemUsage.length}</span>
                  </button>
                </div>

                {activeTab === "details" && (
                  <WorldDetailsTab
                    universeId={id}
                    path={path}
                    kind={category}
                    place={displayPlace}
                    entry={displayEntry}
                    version={displayVersion}
                    editable={canEditNow}
                    editing={editingDetails && canEditNow}
                    images={images}
                    people={people}
                    places={options.filter((row) => row.value !== place?.id)}
                    regions={regions}
                    other={other}
                    stories={stories}
                    allItems={items}
                    onSelectItem={choose}
                    onEditingChange={setEditingDetails}
                    onSaved={() => {
                      void loadHistory();
                      router.refresh();
                    }}
                  />
                )}

                {activeTab === "profile" && displayEntry && (
                  <WorldProfileStudio
                    key={`${displayEntry.id}-${displayEntry.profileRevision}-${previewEntry?.id ?? "live"}`}
                    recordId={displayEntry.id}
                    kind={displayEntry.kind}
                    creativeConfig={creativeConfig}
                    path={path}
                    editable={canEditNow}
                    editing={editingProfile && canEditNow}
                    onEditingChange={setEditingProfile}
                    initialProfile={displayEntry.profile}
                    initialRevision={displayEntry.profileRevision}
                    people={people}
                    places={options}
                    stories={stories}
                    otherRecords={other}
                    onSelectRecord={choose}
                    onProfileSaved={() => {
                      void loadHistory();
                    }}
                  />
                )}

                {activeTab === "usage" && (
                  <div className={css.stack}>
                    <EntityConnectionsPanel
                      connections={entry ? connectionsByWorld[entry.id] : place ? connectionsByPlace[place.id] : undefined}
                      aiStudioHref={entry
                        ? `${path}/ai?tab=image&record=${encodeURIComponent(entry.id)}`
                        : place
                          ? `${path}/ai?tab=image&place=${encodeURIComponent(place.id)}`
                          : undefined}
                    />
                    <UsageListTab
                      usage={itemUsage}
                      path={path}
                      emptyTitle={t("worldUsageEmptyTitle")}
                      emptyBody={t("worldUsageEmptyBody")}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        }
        right={{
          tourId: "world-history",
          title: t("historyPanel"),
          icon: "history",
          defaultWidth: 336,
          minWidth: 250,
          maxWidth: 480,
          content: (
            <div>
              {activeEntityId && historyEndpoint ? (
                <EntityHistoryPanel
                  entries={historyEntries}
                  loading={historyLoading}
                  editable={editable}
                  previewId={previewEntry?.id ?? null}
                  restorePath={(historyId) => `${historyEndpoint}/${encodeURIComponent(historyId)}/restore`}
                  onSelectPreview={(next) => {
                    setPreviewEntry(next);
                    if (next) {
                      setEditingDetails(false);
                      setEditingProfile(false);
                    }
                  }}
                  onRestored={async () => {
                    await loadHistory();
                    router.refresh();
                  }}
                />
              ) : (
                <StudioHubEmpty embedded headingLevel={3} icon="history" title={t("historyEmptyTitle")} description={t("historyEmptyBody")} />
              )}
            </div>
          ),
        }}
      />

      <StudioActionDialog
        open={Boolean(createKind)}
        size="xl"
        title={createKind ? `${w("create")} · ${labelForKind(createKind)}` : w("create")}
        onClose={() => { setCreateKind(null); setCustomKindDraft(""); }}
      >
        {createKind && (
          <WorldForm
            key={`create-${createKind}`}
            id={id}
            kind={createKind === "__custom__" ? (sanitizeSlug(customKindDraft) || "lore") : createKind}
            kindField={
              <div className={css.tight}>
                <label>
                  <FieldCaption required>{t("kind")}</FieldCaption>
                  <select
                    required
                    value={createKind}
                    onChange={(e) => setCreateKind(e.target.value)}
                  >
                    {allKinds.map((key) => <option value={key} key={key}>{labelForKind(key)}</option>)}
                    <option value="__custom__">{wd("customCategoryOption")}</option>
                  </select>
                </label>
                {createKind === "__custom__" && (
                  <label className="studioField">
                    <FieldCaption required>{wd("customCategoryOption")}</FieldCaption>
                    <input
                      value={customKindDraft}
                      maxLength={48}
                      required
                      placeholder={wd("customCategoryPlaceholder")}
                      aria-label={wd("customCategoryOption")}
                      onChange={(e) => setCustomKindDraft(e.target.value)}
                    />
                  </label>
                )}
              </div>
            }
            onCancel={() => { setCreateKind(null); setCustomKindDraft(""); }}
            images={images}
            people={people}
            places={options}
            regions={regions}
            other={records.filter((r) => !r.archivedAt).map((r) => ({ value: r.id, label: r.versions[0].title }))}
            stories={stories}
            done={(createdKey) => {
              setCreateKind(null);
              choose(createdKey);
              router.refresh();
            }}
          />
        )}
      </StudioActionDialog>

      <StudioActionDialog
        open={propsSheetOpen}
        title={isId ? "Generate 1 Foto Semua Prop" : "Generate 1-Photo Props Sheet"}
        busy={propsSheetBusy}
        onClose={() => setPropsSheetOpen(false)}
      >
        <div className={css.stack}>
          <p className={css.muted}>
            {isId
              ? `Menggabungkan hingga ${Math.min(activeProps.length, 8)} prop ke dalam 1 gambar 16:9 2K (~7 kredit) lalu memotong otomatis untuk setiap prop di 0 kredit.`
              : `Combines up to ${Math.min(activeProps.length, 8)} props into ONE 16:9 2K flat-lay sheet (~7 credits) and auto-slices each prop at 0 credits.`}
          </p>
          {provider === "live" && (
            <label className={workspace.checkRow}>
              <input
                type="checkbox"
                checked={propsSheetConsent}
                onChange={(e) => setPropsSheetConsent(e.target.checked)}
              />
              <span>
                {isId
                  ? "Saya menyetujui prompt diproses oleh penyedia AI eksternal (Vertex AI / Alibaba Model Studio)."
                  : "I agree to send the prompt to the external AI provider (Vertex AI / Alibaba Model Studio) for processing."}
              </span>
            </label>
          )}
          <div className={dialogStyles.actions}>
            <button type="button" className={css.btn} onClick={() => setPropsSheetOpen(false)} disabled={propsSheetBusy}>
              {isId ? "Batal" : "Cancel"}
            </button>
            <button
              type="button"
              className={css.primary}
              disabled={propsSheetBusy || (provider === "live" && !propsSheetConsent)}
              onClick={() => void submitWorldPropsSheet()}
            >
              {propsSheetBusy ? (isId ? "Mengantrekan..." : "Queueing...") : (isId ? "Generate Props Sheet" : "Generate Props Sheet")}
            </button>
          </div>
        </div>
      </StudioActionDialog>

      {editable && isOwner && (
        <AiPromptDialog
          open={aiOpen}
          title={ai("drawer.worldTitle")}
          onClose={() => setAiOpen(false)}
          universeId={id}
          path={path}
          planCode={plan.code}
          limits={plan.limits}
          provider={provider}
          editable={editable}
          images={images.map((item) => ({ id: item.value, title: item.label }))}
          feature="world"
          fixedKind="image"
          promptExpandAvailable={aiCapabilities?.promptExpand ?? true}
          worldRecordId={entry?.id}
          locationVersionId={place?.versionId}
          initialTitle={name ?? ""}
          initialPrompt={worldPrompt}
          autoPromptText={worldPrompt}
        />
      )}
    </section>
  );
}
