"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/studio-icon";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { StudioPagination } from "@/app/studio-pagination";
import { Tooltip } from "@/app/studio-tooltip";
import { useBrowseUrl } from "@/app/browse-url";
import { BrowseSearchInput } from "@/app/browse-search-input";
import type { CharacterHistoryEntry } from "@/modules/story/character-history";
import type { RelationshipItem } from "@/modules/story/relationship-contracts";
import type { AiCapabilityFlags } from "@/modules/generation/provider-availability";
import type { PlanLimits } from "@/modules/plans/catalog";
import type { EntityConnections } from "@/modules/universe/connections";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { Still, useSave, type Option } from "../creative-ui";
import type { Person, Usage } from "../reference-data";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { AiPromptDialog } from "../ai/ai-prompt-drawer";
import { CharacterReferenceSheet } from "./character-reference-sheet";
import { CharacterVersionBar } from "./character-version-bar";
import {
  CharacterEmptyState,
  CharacterRelationshipsTab,
  CharacterStatesTab,
  CharacterUsageTab,
} from "./character-tab-panels";
import { CharacterHistoryPanel } from "./history-panel";
import { PersonaStudio } from "./persona-studio";
import { ProfileEditor, type Slot } from "./profile-editor";
import { CharacterProfileTab } from "./profile-tab";
import { ResizableColumns } from "../resizable-panels";
import css from "../production.module.css";
import tabCss from "./character-tabs.module.css";

type CharacterTab = "profile" | "persona" | "gallery" | "relationships" | "states" | "usage";
const characterTabs: readonly CharacterTab[] = [
  "profile",
  "persona",
  "gallery",
  "relationships",
  "states",
  "usage",
];
const tabIcons: Record<CharacterTab, IconName> = {
  profile: "user",
  persona: "persona",
  gallery: "image",
  relationships: "network",
  states: "history",
  usage: "link",
};

type Desk = {
  id: string; path: string; usage: Usage; isOwner?: boolean; editable: boolean; images: Option[]; videos?: Option[]; stories: Option[];
  planCode: string; limits: PlanLimits; provider: "mock" | "live";
  aiCapabilities?: AiCapabilityFlags;
  creativeConfig: NormalizedCreativeConfig;
  universeRevision: number;
  connectionsByCharacter: Record<string, EntityConnections>;
  people: Person[]; relationships: RelationshipItem[]; browserIds: string[]; browserTotal: number;
  browserPage: number; browserTotalPages: number; browserLimit: number;
  slots: Slot[]; initial: string; initialVersion: string; initialTab: string;
  initialHistory: CharacterHistoryEntry[];
};

export function CharacterDesk({
  id, path, usage, isOwner = false, editable, images, videos = [], stories, planCode, limits, provider, aiCapabilities,
  creativeConfig, universeRevision, connectionsByCharacter,
  people, relationships, browserIds, browserTotal, browserPage, browserTotalPages, browserLimit, slots,
  initial, initialVersion, initialTab, initialHistory,
}: Desk) {
  const locale = useLocale();
  const c = useTranslations("creative");
  const t = useTranslations("production");
  const pt = useTranslations("persona");
  const ai = useTranslations("aiStudio");

  const [aiOpen, setAiOpen] = useState(false);
  const [editingPersona, setEditingPersona] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);

  const { params, pushLocal, replace } = useBrowseUrl();
  const query = params.get("q") ?? "";
  const updateSearch = useCallback((value: string) => replace({ q: value || null }, true), [replace]);
  const selected = (params.get("character") ?? initial) || people[0]?.id;
  const version = params.get("version") ?? initialVersion;
  const [create, setCreate] = useState(false);
  const rawTab = params.get("tab") ?? initialTab;
  const tab: CharacterTab = characterTabs.includes(rawTab as CharacterTab) ? (rawTab as CharacterTab) : "profile";

  const [historyEntries, setHistoryEntries] = useState<CharacterHistoryEntry[]>(initialHistory);
  const [historyCharId, setHistoryCharId] = useState<string>(initial);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [previewEntry, setPreviewEntry] = useState<CharacterHistoryEntry | null>(null);

  const changeTab = useCallback((next: CharacterTab) => {
    if (next !== "persona") setEditingPersona(false);
    if (next !== "profile") setEditingProfile(false);
    pushLocal({ tab: next });
  }, [pushLocal]);

  const { error, save } = useSave();

  const latestMap = new Map<string, Person>();
  for (const row of people) {
    const existing = latestMap.get(row.id);
    const isRowActive = row.activeVersionId === row.versionId;
    const isExistingActive = existing ? existing.activeVersionId === existing.versionId : false;
    if (!existing || isRowActive || (!isExistingActive && row.version >= existing.version)) {
      latestMap.set(row.id, row);
    }
  }
  const latest = Array.from(latestMap.values());
  const versions = people.filter((row) => row.id === selected).reverse();
  const activeVersion = versions.find((row) => row.activeVersionId === row.versionId) ?? versions[0];
  const person = versions.find((row) => row.versionId === version) ?? activeVersion ?? latest[0];
  const personId = person?.id;
  const searchResults = browserIds.map((rowId) => latestMap.get(rowId)).filter((row): row is Person => !!row);
  const options = latest.filter((row) => row.id !== (create ? undefined : personId)).map((row) => ({ value: row.id, label: row.name }));

  const [prevPersonId, setPrevPersonId] = useState(personId);
  if (personId !== prevPersonId) {
    setPrevPersonId(personId);
    setPreviewEntry(null);
  }

  const refreshHistory = useCallback(async (targetId?: string) => {
    if (!targetId) {
      setHistoryEntries([]);
      setHistoryCharId("");
      return;
    }
    setLoadingHistory(true);
    try {
      const res = await fetch(`/api/v1/characters/${encodeURIComponent(targetId)}/history`, { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as { data: CharacterHistoryEntry[] };
      setHistoryEntries(json.data);
      setHistoryCharId(targetId);
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    if (!personId || create) return;
    if (personId === historyCharId) return;
    const timer = window.setTimeout(() => {
      void refreshHistory(personId);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [personId, create, historyCharId, refreshHistory]);

  const activePreview = previewEntry && person && previewEntry.characterId === person.id ? previewEntry : null;
  const displayPerson: Person | undefined = person && activePreview
    ? {
        ...person,
        identity: activePreview.snapshot.identity,
        appearance: activePreview.snapshot.appearance,
        imageId: activePreview.snapshot.imageId,
        profile: activePreview.snapshot.profile,
        persona: activePreview.snapshot.persona,
        slots: activePreview.snapshot.slots.map((s) => ({
          versionId: person.versionId,
          slot: s.slot,
          assetId: s.assetId,
          notes: s.notes,
          createdAt: new Date(activePreview.createdAt),
        })),
      }
    : person;

  const p = displayPerson?.profile ?? {};
  const canEditNow = editable && !activePreview;

  function choose(charId?: string, versionId?: string) {
    setEditingPersona(false);
    setEditingProfile(false);
    setPreviewEntry(null);
    if (charId) {
      pushLocal({ character: charId, version: versionId || null });
    } else if (versionId) {
      pushLocal({ version: versionId });
    }
    setCreate(false);
    if (charId) {
      void refreshHistory(charId);
    } else if (person?.id) {
      void refreshHistory(person.id);
    }
  }

  function selectPreview(entry: CharacterHistoryEntry | null) {
    setPreviewEntry(entry);
    if (entry) {
      setEditingPersona(false);
      setEditingProfile(false);
    }
  }

  const graphLinks = displayPerson
    ? relationships.filter((rel) => rel.sourceCharacterId === displayPerson.id || rel.targetCharacterId === displayPerson.id)
    : [];
  const characterUsage = person
    ? usage.filter((row) => versions.some((v) => row.cast.includes(v.versionId)))
    : [];
  const stateStoryCount = displayPerson
    ? new Set([
        ...(p.states?.map((s) => s.storyId) ?? []),
        ...(displayPerson.persona?.arcs?.map((a) => a.storyId) ?? []),
      ]).size
    : 0;
  const tabCounts: Partial<Record<CharacterTab, number>> = displayPerson ? {
    gallery: displayPerson.slots.filter((s) => Boolean(s.assetId)).length,
    relationships: graphLinks.length,
    states: stateStoryCount,
    usage: characterUsage.length,
  } : {};

  const autoPrompt = person
    ? [
        `Character portrait of ${person.name}`,
        person.profile?.role ? `Role: ${person.profile.role}` : "",
        person.appearance || person.identity,
        person.persona.archetype ? `Archetype: ${person.persona.archetype}` : "",
        person.persona.summary ? person.persona.summary : "",
        "Cinematic lighting, highly detailed character design",
      ].filter(Boolean).join(". ").slice(0, 1800)
    : "";

  async function applyGeneratedPortrait(assetId: string) {
    if (!person) {
      notifySuccess(ai("approvedBadge"));
      return;
    }
    const nextRefs = [
      assetId,
      ...(person.profile?.referenceImageIds ?? []).filter((refId) => refId !== assetId),
    ].slice(0, 6);
    await save(`/api/v1/character-versions/${person.versionId}`, {
      revision: person.revision,
      label: person.label ?? "",
      imageId: assetId,
      identity: person.identity,
      appearance: person.appearance,
      profile: { ...person.profile, referenceImageIds: nextRefs },
      slots: Object.fromEntries(person.slots.map((slot) => [slot.slot, slot.assetId])),
    }, "PATCH", () => {
      notifySuccess(ai("drawer.appliedSuccess"));
      setAiOpen(false);
      void refreshHistory(person.id);
    }, {
      silentSuccess: true,
      onError: (msg) => notifyError(msg),
    });
  }

  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  function tabLabel(key: CharacterTab) {
    if (key === "persona") return pt("tab");
    if (key === "profile") return t("profileTab");
    if (key === "usage") return t("usage");
    return t(key);
  }

  return <section className={css.workspace}>
    <header className={css.tools}>
      <Icon name="users" /><h1>{c("characters")}</h1><span className={css.muted}>{query ? browserTotal : latest.length}</span>
      <span className={css.grow} />
      {editable && (
        <button type="button" className={css.btn} onClick={() => setCreate(true)}>
          <Icon name="plus" size={15} />{c("createCharacter")}
        </button>
      )}
      {editable && isOwner && (
        <button type="button" className={css.primary} data-tour="characters-ai" onClick={() => setAiOpen(true)}>
          <Icon name="sparkles" size={15} />{ai("generateCharacter")}
        </button>
      )}
    </header>
    <ResizableColumns
      storageKey="characters"
      left={{
        tourId: "characters-list",
        title: c("characters"),
        icon: "users",
        defaultWidth: 256,
        minWidth: 190,
        maxWidth: 420,
        content: (
          <div className={css.stack}>
            <BrowseSearchInput query={query} onSearch={updateSearch} placeholder={t("search")} label={t("search")} />
            <div className={css.rail}>
              {searchResults.map((row) => <button type="button" key={row.id} onClick={() => choose(row.id)}
                className={css.item} aria-current={!create && row.id === person?.id || undefined}>
                <span className={css.avatar} data-empty={!row.imageId || undefined}><Still id={row.imageId} alt="" icon="user" size={18} /></span>
                <span className={css.ellipsis}><strong className={css.ellipsis}>{row.name}</strong>
                  <small className={css.ellipsis}>{row.profile.role || c("character")}</small></span>
              </button>)}
              {!latest.length ? (
                <StudioHubEmpty
                  embedded
                  headingLevel={3}
                  icon="users"
                  title={c("characterListEmptyTitle")}
                  description={c("characterListEmptyBody")}
                  action={editable ? (
                    <button type="button" className={css.primary} onClick={() => setCreate(true)}>
                      <Icon name="plus" size={15} />{c("createCharacter")}
                    </button>
                  ) : undefined}
                />
              ) : !searchResults.length && query && (
                <StudioHubEmpty embedded headingLevel={3} icon="search" title={t("noItems")} />
              )}
              <StudioPagination
                compact
                page={browserPage}
                totalPages={browserTotalPages}
                total={browserTotal}
                pageSize={browserLimit}
                itemCount={searchResults.length}
              />
            </div>
          </div>
        ),
      }}
      center={
        <div className={css.stage} data-tour="characters-stage">
        {!displayPerson ? (
          <CharacterEmptyState
            stage
            icon="user"
            title={c("createCharacter")}
            body={c("charactersIntro")}
            actions={editable ? (
              <button type="button" className={css.primary} onClick={() => setCreate(true)}>
                <Icon name="plus" size={15} />{c("createCharacter")}
              </button>
            ) : undefined}
          />
        ) : <div className={css.stack}>
          {activePreview && (
            <div className={tabCss.previewBanner} role="status">
              <div className={tabCss.previewBannerMeta}>
                <span className={tabCss.previewBannerTitle}>
                  <Icon name="history" size={15} />
                  {t("historyPreviewBanner", {
                    version: activePreview.versionNumber,
                    time: fmt.format(new Date(activePreview.createdAt)),
                  })}
                </span>
                <small>{t("historyPreviewHint")}</small>
              </div>
              <div className={tabCss.previewBannerActions}>
                <button type="button" className={css.btn} onClick={() => selectPreview(null)}>
                  {t("historyBackToCurrent")}
                </button>
              </div>
            </div>
          )}

          <div className={tabCss.heroBanner}>
            {(displayPerson.imageId ?? displayPerson.slots[0]?.assetId) && (
              <div className={tabCss.heroBg} aria-hidden="true">
                <Still id={displayPerson.imageId ?? displayPerson.slots[0]?.assetId} alt="" icon="user" />
              </div>
            )}
            <div className={tabCss.heroScrim} aria-hidden="true" />
            <div className={tabCss.heroMain}>
              <h2 className={tabCss.heroName}>{displayPerson.name}</h2>
              {p.role && <strong className={tabCss.heroRole}>{p.role}</strong>}
              <p className={tabCss.heroIdentity}>{displayPerson.identity}</p>
            </div>
            {tab === "persona" && (
              <div className={tabCss.heroPersonaBar}>
                <div className={tabCss.heroPersonaMeta}>
                  <h3>{pt("title")}</h3>
                  <small>{pt("subtitle")}</small>
                </div>
                {canEditNow && (
                  <Tooltip content={editingPersona ? pt("cancel") : pt("edit")}>
                    <button
                      type="button"
                      className={tabCss.heroIconBtn}
                      data-active={editingPersona || undefined}
                      aria-label={editingPersona ? pt("cancel") : pt("edit")}
                      onClick={() => setEditingPersona((prev) => !prev)}
                    >
                      <Icon name={editingPersona ? "close" : "edit"} size={15} />
                    </button>
                  </Tooltip>
                )}
              </div>
            )}
            {tab === "profile" && (
              <div className={tabCss.heroPersonaBar}>
                <div className={tabCss.heroPersonaMeta}>
                  <h3>{t("profileTitle")}</h3>
                  <small>{t("profileSubtitle")}</small>
                </div>
                {canEditNow && (
                  <Tooltip content={editingProfile ? pt("cancel") : t("profileEdit")}>
                    <button
                      type="button"
                      className={tabCss.heroIconBtn}
                      data-active={editingProfile || undefined}
                      aria-label={editingProfile ? pt("cancel") : t("profileEdit")}
                      onClick={() => setEditingProfile((prev) => !prev)}
                    >
                      <Icon name={editingProfile ? "close" : "edit"} size={15} />
                    </button>
                  </Tooltip>
                )}
              </div>
            )}
          </div>

          {!activePreview && person && (
            <CharacterVersionBar
              person={person}
              versions={versions}
              editable={editable}
              onSelectVersion={(versionId) => choose(person.id, versionId)}
              onDeletedCharacter={() => {
                const remaining = latest.find((row) => row.id !== person.id);
                pushLocal({ character: remaining?.id ?? null, version: null });
              }}
              onMutated={() => void refreshHistory(person.id)}
            />
          )}

          <div className={tabCss.tabBar} role="tablist" aria-label={c("characters")}>
            {characterTabs.map((key) => {
              const count = tabCounts[key];
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  className={tabCss.tabBtn}
                  onClick={() => changeTab(key)}
                >
                  <Icon name={tabIcons[key]} size={14} />
                  <span>{tabLabel(key)}</span>
                  {typeof count === "number" && <span className={tabCss.tabCount}>{count}</span>}
                </button>
              );
            })}
          </div>

          <div role="tabpanel">
            {tab === "profile" && (
              <CharacterProfileTab
                universeId={id}
                person={displayPerson}
                creativeConfig={creativeConfig}
                editable={canEditNow}
                editing={editingProfile && canEditNow}
                images={images}
                videos={videos}
                stories={stories}
                slots={slots}
                onEditingChange={setEditingProfile}
                onSaved={(charId, versionId) => choose(charId, versionId)}
              />
            )}
            {tab === "persona" && (
              <PersonaStudio
                key={`${displayPerson.id}-${displayPerson.personaRevision}-${activePreview?.id ?? "live"}`}
                universeId={id}
                universeRevision={universeRevision}
                creativeConfig={creativeConfig}
                isOwner={isOwner}
                characterId={displayPerson.id}
                path={path}
                editable={canEditNow}
                editing={editingPersona && canEditNow}
                onEditingChange={setEditingPersona}
                onMutated={() => void refreshHistory(displayPerson.id)}
                initialPersona={displayPerson.persona}
                initialRevision={displayPerson.personaRevision}
                stories={stories}
              />
            )}
            {tab === "gallery" && (
              <CharacterReferenceSheet
                universeId={id}
                universeRevision={universeRevision}
                creativeConfig={creativeConfig}
                characterId={displayPerson.id}
                characterName={displayPerson.name}
                videoIdAssetId={p.videoIdAssetId ?? null}
                versionId={displayPerson.versionId}
                editable={canEditNow}
                aiAllowed={canEditNow && isOwner}
                aiCapabilities={aiCapabilities}
                provider={provider}
                customLookKinds={creativeConfig.customLookKinds}
                slots={displayPerson.slots.map((s) => ({
                  slot: s.slot,
                  assetId: s.assetId,
                  notes: "notes" in s && typeof s.notes === "string" ? s.notes : "",
                }))}
                looks={p.gallery ?? []}
                initialAccessoryItems={p.accessoryItems ?? []}
                initialAccessoriesText={p.accessories ?? ""}
                images={images}
                onMutated={() => void refreshHistory(displayPerson.id)}
              />
            )}
            {tab === "relationships" && (
              <CharacterRelationshipsTab
                person={displayPerson}
                latest={latest}
                relationships={graphLinks}
                path={path}
                onSelectCharacter={(charId) => choose(charId)}
              />
            )}
            {tab === "states" && (
              <CharacterStatesTab
                person={displayPerson}
                stories={stories}
                path={path}
              />
            )}
            {tab === "usage" && (
              <CharacterUsageTab
                usage={characterUsage}
                path={path}
                characterId={displayPerson.id}
                connections={connectionsByCharacter[displayPerson.id]}
                versionId={displayPerson.versionId}
              />
            )}
          </div>
        </div>}
      </div>
      }
      right={{
        tourId: person ? "characters-history" : undefined,
        title: t("historyPanelTitle"),
        icon: "history",
        defaultWidth: 340,
        minWidth: 250,
        maxWidth: 500,
        content: (
          <div className={css.stack}>
            {error && <p className={css.bad} role="alert">{error}</p>}
            {person ? (
              <CharacterHistoryPanel
                characterId={person.id}
                entries={historyEntries}
                loading={loadingHistory}
                editable={editable}
                previewId={activePreview?.id ?? null}
                onSelectPreview={selectPreview}
                onRestored={() => refreshHistory(person.id)}
              />
            ) : (
              <StudioHubEmpty
                embedded
                headingLevel={3}
                icon="history"
                title={t("historyEmptyTitle")}
                description={t("historyEmptyBody")}
              />
            )}
          </div>
        ),
      }}
    />
    {editable && (
      <StudioActionDialog
        open={create}
        size="xl"
        title={c("createCharacter")}
        onClose={() => setCreate(false)}
      >
        {create && (
          <ProfileEditor
            key="new-character-dialog"
            id={id}
            creativeConfig={creativeConfig}
            people={options}
            slots={slots}
            stories={stories}
            images={images}
            onCancel={() => setCreate(false)}
            done={choose}
          />
        )}
      </StudioActionDialog>
    )}
    {editable && isOwner && (
      <AiPromptDialog
        key={`${person?.versionId ?? "new"}:portrait`}
        open={aiOpen}
        title={ai("drawer.characterTitle")}
        onClose={() => setAiOpen(false)}
        universeId={id}
        path={path}
        planCode={planCode}
        limits={limits}
        provider={provider}
        editable={editable}
        images={images.map((item) => ({ id: item.value, title: item.label }))}
        feature="character"
        fixedKind="image"
        promptExpandAvailable={aiCapabilities?.promptExpand ?? true}
        characterVersionId={person?.versionId}
        initialReference=""
        initialTitle={person ? `${person.name} Portrait` : ""}
        initialPrompt={autoPrompt}
        autoPromptText={autoPrompt}
        applyLabel={person ? ai("applyToTarget") : undefined}
        onAssetApproved={applyGeneratedPortrait}
      />
    )}
  </section>;
}
