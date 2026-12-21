"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import { useBrowseUrl } from "@/app/browse-url";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { profileFields } from "@/modules/story/production";
import { Backlinks } from "../backlinks";
import { mediaPath, Still, useSave, type Option } from "../creative-ui";
import type { Person, Usage } from "../reference-data";
import { ProfileEditor, type Slot } from "./profile-editor";
import css from "../production.module.css";

type Desk = {
  id: string; path: string; usage: Usage; editable: boolean; images: Option[]; stories: Option[];
  people: Person[]; browserIds: string[]; browserTotal: number; nextCursor: string | null;
  slots: Slot[]; initial: string; initialVersion: string;
};

export function CharacterDesk({ id, path, usage, editable, images, stories, people, browserIds, browserTotal, nextCursor, slots, initial, initialVersion }: Desk) {
  const c = useTranslations("creative");
  const t = useTranslations("production");
  const kit = useTranslations("characterKit");
  const h = useTranslations("hub");
  const { params, push, replace } = useBrowseUrl();
  const query = params.get("q") ?? "";
  const updateSearch = useCallback((value: string) => replace({ q: value || null }, true), [replace]);
  const selected = (params.get("character") ?? initial) || people[0]?.id;
  const version = params.get("version") ?? initialVersion;
  const [create, setCreate] = useState(!people.length);
  const [tab, changeTab] = useState<"overview" | "gallery" | "relationships" | "states">("overview");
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
  const links = person ? latest.flatMap((other) => {
    const source = other.id === person.id ? person : other;
    return (source.profile.relationships ?? []).flatMap((edge) => {
      if (source.id !== person.id && edge.characterId !== person.id) return [];
      const target = latest.find((row) => row.id === edge.characterId);
      return target ? [{ source, target, edge }] : [];
    });
  }) : [];
  const clone = () => save(`/api/v1/characters/${person.id}/versions`, {
    imageId: person.imageId, identity: person.identity, appearance: person.appearance, profile: person.profile,
    slots: Object.fromEntries(person.slots.map((slot) => [slot.slot, slot.assetId])),
  }, "POST", (result) => choose(person.id, result.versionId));
  function node(row: Person) {
    return <button type="button" className={css.tile} onClick={() => choose(row.id)} aria-current={row.id === person.id || undefined}>
      <span className={css.avatar}><Still id={row.imageId} alt="" icon="user" /></span>{row.name}
    </button>;
  }
  return <section className={css.workspace}>
    <header className={css.tools}>
      <Icon name="users" /><h1>{c("characters")}</h1><span className={css.muted}>{query ? browserTotal : latest.length}</span>
      <span className={css.grow} />
      <Link className={css.btn} href={path+"/assets"}><Icon name="image" size={15} />{t("gallery")}</Link>
    </header>
    <div className={css.columns}>
      <aside className={css.browser}><div className={css.stack}>
        <BrowseSearchInput key={query} query={query} onSearch={updateSearch} placeholder={t("search")} label={t("search")} />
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
      </div></aside>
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
          <div className={css.tabs}>{(["overview", "gallery", "relationships", "states"] as const).map((key) =>
            <button className={css.tab} key={key} type="button" aria-pressed={tab === key} onClick={() => changeTab(key)}>{t(key)}</button>)}</div>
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
          {tab === "gallery" && <>
            <p className={css.muted}>{kit("description")}</p>
            <div className={css.gallery}>
              {slots.map((key) => {
                const slot = person.slots.find((slot) => slot.slot === key);
                return <a key={key} className={css.tile} href={slot ? mediaPath(slot.assetId) : path + "/assets"}>
                  <span className={css.portrait}><Still id={slot?.assetId} alt={kit(key)} icon="plus" /></span>{kit(key)}
                </a>;
              })}
              {p.gallery?.map((look, index) => <article key={index} className={css.tile}>
                <span className={css.portrait}><Still id={look.imageId} alt={look.name} /></span>
                <small>{t(look.kind)}</small><strong>{look.name}</strong><p>{look.notes}</p></article>)}
            </div>
          </>}
          {tab === "states" && (p.states?.length ? p.states.map((state) => <section className={css.panel} key={state.storyId}>
            <Link className={css.accent} href={path+"/stories/"+state.storyId}>{story(state.storyId)}</Link>
            {(["knowledge", "emotion", "condition", "outfit"] as const).map((key) => state[key] &&
              <p key={key}><small>{t(key)}</small> · {state[key]}</p>)}
          </section>) : <p className={css.tip}>{stories.length ? t("addState") : t("noStory")}</p>)}
          {tab === "relationships" && <div className={css.diagram+" "+css.stack}>
            {links.map(({ source, target, edge }, i) => <div key={i} className={css.tight}>
              <div className={css.edge}>{node(source)}<span>{edge.relation} →</span>{node(target)}</div>
              {edge.storyId && <small>{story(edge.storyId)}</small>}<p>{edge.notes}</p>
            </div>)}
            {!links.length && <p className={css.tip}>{options.length ? t("addRelation") : t("selectPerson")}</p>}
          </div>}
        </div>}
      </div>
      <aside className={css.inspector}>
        <div className={css.stack}>
          <h2 className={css.row}><Icon name="sliders" />{create ? c("createCharacter") : t("inspector")}</h2>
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
      </aside>
    </div>
  </section>;
}
