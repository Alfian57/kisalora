"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import { useBrowseUrl } from "@/app/browse-url";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { profileFields } from "@/modules/story/production";
import { categoryPalette, type RelationshipItem } from "@/modules/story/relationship-contracts";
import type { PlanLimits } from "@/modules/plans/catalog";
import { notifySuccess } from "@/lib/ui/toast";
import { Backlinks } from "../backlinks";
import { mediaPath, Still, useSave, type Option } from "../creative-ui";
import type { Person, Usage } from "../reference-data";
import { AiPromptDialog } from "../ai/ai-prompt-drawer";
import { CharacterReferenceSheet } from "./character-reference-sheet";
import { PersonaStudio } from "./persona-studio";
import { ProfileEditor, type Slot } from "./profile-editor";
import { ResizableColumns } from "../resizable-panels";
import css from "../production.module.css";

type CharacterTab = "overview" | "persona" | "gallery" | "relationships" | "states";
const characterTabs: readonly CharacterTab[] = ["overview", "persona", "gallery", "relationships", "states"];

type Desk = {
  id: string; path: string; usage: Usage; editable: boolean; images: Option[]; stories: Option[];
  planCode: string; limits: PlanLimits; provider: "mock" | "fal";
  people: Person[]; relationships: RelationshipItem[]; browserIds: string[]; browserTotal: number; nextCursor: string | null;
  slots: Slot[]; initial: string; initialVersion: string; initialTab: string;
};

export function CharacterDesk({ id, path, usage, editable, images, stories, planCode, limits, provider, people, relationships, browserIds, browserTotal, nextCursor, slots, initial, initialVersion, initialTab }: Desk) {
  const router = useRouter();
  const c = useTranslations("creative");
  const t = useTranslations("production");
  const pt = useTranslations("persona");
  const rt = useTranslations("relationships");
  const kit = useTranslations("characterKit");
  const h = useTranslations("hub");
  const ai = useTranslations("aiStudio");
  const [aiOpen, setAiOpen] = useState(false);
  const [aiTargetSlot, setAiTargetSlot] = useState<string | undefined>(undefined);
  const { params, push, replace } = useBrowseUrl();
  const query = params.get("q") ?? "";
  const updateSearch = useCallback((value: string) => replace({ q: value || null }, true), [replace]);
  const selected = (params.get("character") ?? initial) || people[0]?.id;
  const version = params.get("version") ?? initialVersion;
  const [create, setCreate] = useState(!people.length);
  const startTab = characterTabs.includes(initialTab as CharacterTab) ? (initialTab as CharacterTab) : "overview";
  const [tab, changeTab] = useState<CharacterTab>(startTab);
  const { error, save, busy } = useSave();
  const latest = Array.from(new Map(people.map((person) => [person.id, person])).values());
  const versions = people.filter((person) => person.id === selected).reverse();
  const person = versions.find((person) => person.versionId === version) ?? versions[0] ?? latest[0];
  const searchResults = browserIds.map((id) => latest.find((person) => person.id === id)).filter((row): row is Person => !!row);
  const options = latest.filter((row) => row.id !== (create ? undefined : person?.id)).map((row) => ({ value: row.id, label: row.name }));
  const p = person?.profile ?? {};
  function choose(id?: string, versionId?: string) {
    if (id) {
      push({ character: id, version: versionId || null });
    } else if (versionId) {
      push({ version: versionId });
    }
    setCreate(false);
  }
  const story = (value?: string | null) => stories.find((item) => item.value === value)?.label;
  const graphLinks = person
    ? relationships.filter((rel) => rel.sourceCharacterId === person.id || rel.targetCharacterId === person.id)
    : [];
  const clone = () => save(`/api/v1/characters/${person.id}/versions`, {
    imageId: person.imageId, identity: person.identity, appearance: person.appearance, profile: person.profile,
    slots: Object.fromEntries(person.slots.map((slot) => [slot.slot, slot.assetId])),
  }, "POST", (result) => choose(person.id, result.versionId));
  function node(row: Person) {
    return <button type="button" className={css.tile} onClick={() => choose(row.id)} aria-current={row.id === person.id || undefined}>
      <span className={css.avatar}><Still id={row.imageId} alt="" icon="user" /></span>{row.name}
    </button>;
  }
  const autoPrompt = person
    ? [
        `Character portrait of ${person.name}`,
        p.role ? `Role: ${p.role}` : "",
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
    if (aiTargetSlot && !person.approvedAt) {
      const slotRes = await fetch(`/api/v1/character-versions/${person.versionId}/references`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slot: aiTargetSlot, assetId }),
      });
      if (slotRes.ok) {
        notifySuccess(ai("approvedBadge"));
        setAiOpen(false);
        setAiTargetSlot(undefined);
        router.refresh();
        return;
      }
    }
    if (!person.approvedAt) {
      await save(`/api/v1/character-versions/${person.versionId}`, {
        revision: person.revision,
        imageId: assetId,
        identity: person.identity,
        appearance: person.appearance,
        profile: person.profile,
        slots: Object.fromEntries(person.slots.map((slot) => [slot.slot, slot.assetId])),
      }, "PATCH");
    } else {
      await save(`/api/v1/characters/${person.id}/versions`, {
        imageId: assetId,
        identity: person.identity,
        appearance: person.appearance,
        profile: person.profile,
        slots: Object.fromEntries(person.slots.map((slot) => [slot.slot, slot.assetId])),
      }, "POST", (result) => choose(person.id, result.versionId));
    }
    notifySuccess(ai("drawer.appliedSuccess"));
    setAiOpen(false);
  }

  return <section className={css.workspace}>
    <header className={css.tools}>
      <Icon name="users" /><h1>{c("characters")}</h1><span className={css.muted}>{query ? browserTotal : latest.length}</span>
      <span className={css.grow} />
      {editable && (
        <button type="button" className={css.primary} onClick={() => setAiOpen(true)}>
          <Icon name="sparkles" size={15} />{ai("generateWithAi")}
        </button>
      )}
      <Link className={css.btn} href={path+"/assets"}><Icon name="image" size={15} />{t("gallery")}</Link>
    </header>
    <ResizableColumns
      storageKey="characters"
      left={{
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
                <span className={css.avatar}><Still id={row.imageId} alt="" icon="user" /></span>
                <span className={css.ellipsis}><strong className={css.ellipsis}>{row.name}</strong>
                  <small className={css.ellipsis}>{row.profile.role || (row.approvedAt ? c("approved") : c("draft"))} · v{row.version}</small></span>
              </button>)}
              {!latest.length ? <div className={css.browserEmpty}>
                <Icon name="users" size={24} />
                <h2>{c("characterListEmptyTitle")}</h2>
                <p>{c("characterListEmptyBody")}</p>
                {editable && <button type="button" className={css.primary} onClick={() => setCreate(true)}>
                  <Icon name="plus" size={15} />{c("createCharacter")}
                </button>}
              </div> : !searchResults.length && query && <small className={css.browserNoResults}>{t("noItems")}</small>}
              {nextCursor && <button type="button" className={css.btn} onClick={() => push({ cursor: nextCursor })}>{h("more")}</button>}
            </div>
          </div>
        ),
      }}
      center={
        <div className={css.stage}>
        {create || !person ? <div className={css.empty}>
          <Icon name="user" size={46} /><h2>{c("createCharacter")}</h2><p>{c("charactersIntro")}</p>
          {person && <button className={css.btn} onClick={() => choose(person.id)}>{person.name}</button>}
        </div> : <div className={css.stack}>
          <div className={css.hero}>
            <div className={css.portrait}><Still id={person.imageId ?? person.slots[0]?.assetId} alt={person.name} icon="user" /></div>
            <div className={css.stack}>
              <span className={person.approvedAt ? css.good : css.muted}>v{person.version} · {person.approvedAt ? c("approved") : c("draft")}</span>
              <h2 className={css.title}>{person.name}</h2>
              {p.role && <strong className={css.accent}>{p.role}</strong>}
              <p className={css.text}>{person.identity}</p>
            </div>
          </div>
          <div className={css.tabs}>{characterTabs.map((key) =>
            <button className={css.tab} key={key} type="button" aria-pressed={tab === key} onClick={() => changeTab(key)}>
              {key === "persona" ? pt("tab") : t(key)}
            </button>)}</div>
          {tab === "persona" && (
            <PersonaStudio
              key={`${person.id}-${person.personaRevision}`}
              characterId={person.id}
              path={path}
              editable={editable}
              initialPersona={person.persona}
              initialRevision={person.personaRevision}
              stories={stories}
            />
          )}
          {tab === "overview" && <>
            {[person.appearance, p.biography].map((text, index) => text && <div key={index} className={css.tight}>
              <h3>{index ? t("backstory") : t("appearance")}</h3><p className={css.text}>{text}</p>
            </div>)}
            <div className={css.cards}>
              {profileFields.map((key) => p[key] && <div key={key} className={css.tight}>
                <small>{t(key)}</small><p>{p[key]}</p></div>)}
              {p.voiceProfileCode && <div><small>{t("voice")}</small><p>{p.voiceProfileCode} · v{p.voiceProfileVersion}</p></div>}
            </div>
            <Backlinks path={path} usage={usage.filter((row) => row.cast.includes(person.versionId))} />
          </>}
          {tab === "gallery" && person && (
            <CharacterReferenceSheet
              versionId={person.versionId}
              editable={editable}
              approved={Boolean(person.approvedAt)}
              fullReferenceKit={limits.fullReferenceKit}
              slots={person.slots.map((s) => ({
                slot: s.slot,
                assetId: s.assetId,
                notes: "notes" in s && typeof s.notes === "string" ? s.notes : "",
              }))}
              images={images}
              onGenerateSlot={(slot) => {
                setAiTargetSlot(slot);
                setAiOpen(true);
              }}
            />
          )}
          {tab === "states" && (p.states?.length ? p.states.map((state) => <section className={css.panel} key={state.storyId}>
            <Link className={css.accent} href={path+"/stories/"+state.storyId}>{story(state.storyId)}</Link>
            {(["knowledge", "emotion", "condition", "outfit"] as const).map((key) => state[key] &&
              <p key={key}><small>{t(key)}</small> · {state[key]}</p>)}
          </section>) : <p className={css.tip}>{stories.length ? t("addState") : t("noStory")}</p>)}
          {tab === "relationships" && <div className={css.stack}>
            <div className={css.row}>
              <Link className={css.primary} href={path + "/relationships"}>
                <Icon name="network" size={15} />{rt("openGraph")}
              </Link>
            </div>
            <div className={css.diagram + " " + css.stack}>
              {graphLinks.map((rel) => {
                const source = latest.find((row) => row.id === rel.sourceCharacterId);
                const target = latest.find((row) => row.id === rel.targetCharacterId);
                if (!source || !target) return null;
                const palette = categoryPalette[rel.category];
                return <div key={rel.id} className={css.tight}>
                  <div className={css.edge}>
                    {node(source)}
                    <span style={{ borderColor: palette.stroke, color: palette.text }}>
                      {rel.label} {rel.direction === "mutual" ? "↔" : "→"}{rel.reverseLabel ? ` ${rel.reverseLabel}` : ""}
                    </span>
                    {node(target)}
                  </div>
                  <small style={{ color: palette.text }}>{rt(`categories.${rel.category}`)} · {rt(`statuses.${rel.status}`)}</small>
                  {rel.description && <p className={css.text}>{rel.description}</p>}
                </div>;
              })}
              {!graphLinks.length && (
                <p className={css.tip}>{options.length ? rt("noRelationshipsHint") : t("selectPerson")}</p>
              )}
            </div>
          </div>}
        </div>}
      </div>
      }
      right={{
        title: create ? c("createCharacter") : t("inspector"),
        icon: "sliders",
        defaultWidth: 356,
        minWidth: 250,
        maxWidth: 540,
        content: (
          <div className={css.stack}>
            {!create && person && <label><FieldCaption required>{t("versions")}</FieldCaption>
              <select required onChange={(e) => push({ version: e.target.value })} value={person.versionId}>
                {versions.map((row) => <option key={row.versionId} value={row.versionId}>
                  v{row.version} · {row.approvedAt ? c("approved") : c("draft")}
                </option>)}
              </select>
            </label>}
            {error && <p className={css.bad} role="alert">{error}</p>}
            {editable && !create && person?.approvedAt && <button type="button" disabled={busy} className={css.primary} onClick={clone}>
              <Icon name="copy" size={15} />{t("newVersion")}</button>}
            {editable && (create || !person?.approvedAt) && <>
              {!create && person && <button type="button" disabled={busy} className={css.btn}
                onClick={() => save(`/api/v1/character-versions/${person.versionId}/approve`, { revision: person.revision })}>
                <Icon name="check" />{c("approve")}</button>}
              <ProfileEditor key={create ? "new" : person.versionId+person.revision} id={id} person={create ? undefined : person}
                people={options} slots={slots} stories={stories} images={images} done={choose} />
            </>}
            {!create && person?.approvedAt && <Backlinks path={path} usage={usage.filter((row) => row.cast.includes(person.versionId))} />}
          </div>
        ),
      }}
    />
    <AiPromptDialog
      key={`${person?.versionId ?? "new"}:${aiTargetSlot ?? "portrait"}`}
      open={aiOpen}
      title={aiTargetSlot ? `${person?.name ?? ""} · ${aiTargetSlot}` : ai("drawer.characterTitle")}
      onClose={() => { setAiOpen(false); setAiTargetSlot(undefined); }}
      universeId={id}
      path={path}
      planCode={planCode}
      limits={limits}
      provider={provider}
      editable={editable}
      images={images.map((item) => ({ id: item.value, title: item.label }))}
      feature="character"
      fixedKind="image"
      characterVersionId={person?.versionId}
      targetSlot={aiTargetSlot}
      initialReference={
        aiTargetSlot
          ? (person?.slots.find((s) => s.slot === "front")?.assetId ?? person?.imageId ?? "")
          : ""
      }
      initialTitle={person ? `${person.name} ${aiTargetSlot ?? "Portrait"}` : ""}
      initialPrompt={aiTargetSlot ? "" : autoPrompt}
      autoPromptText={autoPrompt}
      applyLabel={person ? ai("applyToTarget") : undefined}
      onAssetApproved={applyGeneratedPortrait}
    />
  </section>;
}
