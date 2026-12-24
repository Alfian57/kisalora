"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import { useBrowseUrl } from "@/app/browse-url";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { recordKinds, detailFields } from "@/modules/world/contracts";
import { Backlinks } from "../backlinks";
import { Still, useSave, type Option } from "../creative-ui";
import type { Place, Usage } from "../reference-data";
import { WorldForm, locationFields, type Entry, type Kind } from "./world-form";
import { WorldProfileStudio } from "./world-profile-studio";
import { ResizableColumns } from "../resizable-panels";
import { AiPromptDialog } from "../ai/ai-prompt-drawer";
import type { PlanLimits } from "@/modules/plans/catalog";
import css from "../production.module.css";

type Props = {
  id: string; path: string; usage: Usage; editable: boolean; images: Option[]; stories: Option[];
  plan: { code: string; limits: PlanLimits }; provider: "mock" | "fal";
  people: Option[]; locations: Place[]; records: Entry[]; initial: string;
  browserItems: { id: string; kind: Kind; name: string; image: string | null; archivedAt: Date | null }[];
  browserCounts: Partial<Record<Kind, number>>; browserTotal: number; nextCursor: string | null;
};
const kinds = ["location", ...recordKinds] as const;
const title = (options: Option[], id?: string | null) => options.find((item) => item.value === id)?.label;

export function WorldRecords({ id, path, usage, editable, images, stories, plan, provider, people, locations, records, initial,
  browserItems, browserCounts, browserTotal, nextCursor }: Props) {
  const t = useTranslations("production");
  const c = useTranslations("creative");
  const w = useTranslations("world");
  const h = useTranslations("hub");
  const pt = useTranslations("places");
  const ai = useTranslations("aiStudio");
  const [aiOpen, setAiOpen] = useState(false);
  const places = Array.from(new Map(locations.map((row) => [row.id, row])).values());
  const { params, push, replace } = useBrowseUrl();
  const query = params.get("q") ?? "";
  const updateSearch = useCallback((value: string) => replace({ q: value || null }, true), [replace]);
  const items = [
    ...places.map((row) => ({ id: row.id, kind: "location" as const, name: row.name, image: row.imageId, archivedAt: null })),
    ...records.map((row) => ({
      id: row.id, kind: row.kind, name: row.versions[0].title, image: row.versions[0].referenceId, archivedAt: row.archivedAt,
    })),
  ];
  const picked = params.get("location") ?? params.get("record") ?? initial;
  const [kind, setKind] = useState<Kind>("location");
  const [creating, create] = useState(!items.length);
  const chronology = params.get("view") === "timeline";
  const { busy, save, error } = useSave();
  const entry = creating ? undefined : records.find((row) => row.id === picked || row.versions.some((v) => v.id === picked))
    ?? (!places.length && !picked ? records[0] : undefined);
  const place = !entry && !creating ? locations.find((row) => row.versionId === picked) ?? places.find((row) => row.id === picked) ?? places[0] : undefined;
  const version = entry?.versions.find((row) => row.id === picked) ?? entry?.versions[0];
  const category = creating ? kind : entry?.kind ?? "location";
  const name = place?.name ?? version?.title;
  const versionId = place?.versionId ?? version?.id;
  const ref = place?.imageId ?? version?.referenceId;
  const approved = place?.approvedAt ?? version?.approvedAt;
  const active = !!entry && entry.activeVersion === version?.version;
  const d = version?.details;
  const options = places.map((item) => ({ value: item.id, label: item.name }));
  const other = records.filter((row) => row.id !== entry?.id && !row.archivedAt)
    .map((row) => ({ value: row.id, label: row.versions[0].title }));
  const events = records.filter((row) => !row.archivedAt && row.versions[0].details.chronology)
    .sort((a, b) => (a.versions[0].details.chronology ?? "").localeCompare(b.versions[0].details.chronology ?? "", undefined, { numeric: true }));
  const history = place ? locations.filter((row) => row.id === place.id).reverse().map((row) =>
    ({ id: row.versionId, version: row.version, approvedAt: row.approvedAt })) : entry?.versions ?? [];
  const api = "/api/v1/world-records/"+entry?.id;
  function choose(key: string) {
    if (locations.some((row) => row.id === key || row.versionId === key)) push({ location: key, record: null, view: null });
    else if (records.some((row) => row.id === key || row.versions.some((version) => version.id === key))) push({ record: key, location: null, view: null });
    else if (creating && kind === "location") push({ location: key, record: null, view: null });
    else if (creating) push({ record: key, location: null, view: null });
    create(false);
  }
  function clone() {
    const done = (row: { id?: string; versionId?: string }) => choose(row.versionId ?? row.id ?? "");
    if (place) return save(`/api/v1/locations/${place.id}/versions`, {
      description: place.description, imageId: place.imageId, details: place.details,
    }, "POST", done);
    if (version) return save(api, {
      action: "version", title: version.title, description: version.description, referenceId: version.referenceId, ...version.details,
    }, "POST", done);
  }
  function add(next: Kind) {
    setKind(next);
    create(true);
    push({ view: null });
  }
  const worldPrompt = name
    ? [
        `Worldbuilding visual for ${name} (${t(category)})`,
        place?.description ?? version?.description ?? "",
        "Rich atmospheric concept art, cinematic lighting",
      ].filter(Boolean).join(". ").slice(0, 1800)
    : "";

  return <section className={css.workspace}>
    <header className={css.tools}><Icon name="globe" /><h1>{w("title")}</h1>
      <button className={css.tab} aria-pressed={chronology} onClick={() => push({ view: chronology ? null : "timeline" })}><Icon name="history" size={16} />{t("timeline")}</button>
      <span className={css.grow} />
      {editable && (
        <button type="button" className={css.primary} onClick={() => setAiOpen(true)}>
          <Icon name="sparkles" size={15} />{ai("generateWithAi")}
        </button>
      )}
    </header>
    <ResizableColumns
      storageKey="world"
      left={{
        title: w("title"),
        icon: "globe",
        defaultWidth: 256,
        minWidth: 190,
        maxWidth: 420,
        content: (
          <div className={css.tight}>
            <BrowseSearchInput query={query} onSearch={updateSearch} placeholder={t("search")} label={t("search")} />
            {kinds.map((key) => {
              const rows = browserItems.filter((item) => item.kind === key);
              if (!rows.length && query) return null;
              return <div key={key}>
                <div className={css.row}><span className={css.eyebrow}>{t(key)} · {browserCounts[key] ?? 0}</span>
                  {editable && <button type="button" className={css.tab+" "+css.end} aria-label={w("create")+" · "+t(key)} onClick={() => add(key)}>
                    <Icon name="plus" size={14} /></button>}</div>
                <div className={css.rail}>{rows.map((row) => <button key={row.id} className={css.item} onClick={() => choose(row.id)}
                  aria-current={row.id === (place?.id ?? entry?.id) || undefined}>
                  <span className={css.avatar}><Still id={row.image} alt="" icon={row.kind === "location" ? "globe" : "book"} /></span>
                  <span className={css.ellipsis}>{row.name}{row.archivedAt && <small>{w("archived")}</small>}</span>
                </button>)}</div>
              </div>;
            })}
            {query && browserTotal === 0 && <small>{t("noItems")}</small>}
            {nextCursor && <button type="button" className={css.btn} onClick={() => push({ cursor: nextCursor })}>{h("more")}</button>}
          </div>
        ),
      }}
      center={
        <div className={css.stage}>
        {chronology ? <div className={css.stack}>
          <h2>{t("timeline")}</h2>
          {events.map((row) => <button key={row.id} className={css.item} onClick={() => choose(row.id)}>
            <span className={css.mono}>{row.versions[0].details.chronology}</span>
            <span><strong>{row.versions[0].title}</strong><small>{row.versions[0].description}</small></span>
          </button>)}
          {!events.length && <p className={css.tip}>{t("noItems")}</p>}
        </div> : creating || !name ? <div className={css.empty}>
          <Icon name="globe" size={45} /><h2>{t(category)}</h2>
          {category === "location" && <p>{c("locationsIntro")}</p>}
          {editable && <div className={css.tabs}>{kinds.map((key) => <button className={css.tab} key={key}
            aria-pressed={key === category} onClick={() => add(key)}>{t(key)}</button>)}</div>}
        </div> : <div className={css.stack}>
          {ref && <div className={css.viewer}><Still id={ref} alt={name} /></div>}
          <div className={css.row}><span className={css.eyebrow}>{t(category)}</span>
            <span className={approved ? css.good : css.muted}>v{place?.version ?? version?.version} · {active ? w("active") : approved ? c("approved") : c("draft")}</span></div>
          <h2 className={css.title}>{name}</h2><p className={css.text}>{place?.description ?? version?.description}</p>
          <div className={css.cards}>
            {place?.details.space && <p>{t(place.details.space)}</p>}
            {place && locationFields.map((field) => place.details[field] && <div key={field}><small>{t(field)}</small><p>{place.details[field]}</p></div>)}
            {detailFields.map((field) => d?.[field] && <div key={field}><small>{w(field)}</small><p>{d[field]}</p></div>)}
            {d?.condition && <div><small>{t("condition")}</small><p>{d.condition}</p></div>}
          </div>
          <div className={css.row}>
            {d?.ownerId && <Link className={css.btn} href={path+"/characters?character="+d.ownerId}>{title(people, d.ownerId)}</Link>}
            {d?.storyId && title(stories, d.storyId) && <Link className={css.btn} href={path+"/stories/"+d.storyId}>{title(stories, d.storyId)}</Link>}
            {[place?.details.regionId, place?.details.parentLocationId, d?.locationId, d?.relatedRecordId].map((key) => key && <button key={key}
              className={css.btn} onClick={() => choose(key)}>{items.find((row) => row.id === key)?.name}</button>)}
          </div>
          {d?.history?.map((item, i) => <div className={css.panel} key={i}>
            <strong>{title(stories, item.storyId)}</strong><p>{[title(people, item.ownerId), title(options, item.locationId), item.condition].filter(Boolean).join(" · ")}</p>
          </div>)}
          {place && <div className={css.row}>
            <Link className={css.primary} href={path + "/places"}>
              <Icon name="mapPin" size={15} />{pt("openMap")}
            </Link>
          </div>}
          {entry && !entry.archivedAt && (
            <WorldProfileStudio
              key={`${entry.id}-${entry.profileRevision}`}
              recordId={entry.id}
              kind={entry.kind}
              path={path}
              editable={editable}
              initialProfile={entry.profile}
              initialRevision={entry.profileRevision}
              people={people}
              places={options}
              stories={stories}
              otherRecords={other}
              onSelectRecord={choose}
            />
          )}
          {versionId && <Backlinks path={path} usage={usage.filter((row) => row.location === versionId || row.props.includes(versionId))} />}
        </div>}
      </div>
      }
      right={{
        title: creating ? t(kind) : t("inspector"),
        icon: "sliders",
        defaultWidth: 356,
        minWidth: 250,
        maxWidth: 540,
        content: (
          <div className={css.stack}>
            {creating && <label><FieldCaption required>{t("kind")}</FieldCaption><select required value={kind} onChange={(e) => add(kinds.find((k) => k === e.target.value) ?? "location")}>
              {kinds.map((key) => <option value={key} key={key}>{t(key)}</option>)}
            </select></label>}
            {!creating && <label><FieldCaption required>{w("history")}</FieldCaption><select required value={versionId} onChange={(e) => choose(e.target.value)}>
              {history.map((row) => <option key={row.id} value={row.id}>v{row.version} · {row.approvedAt ? c("approved") : c("draft")}</option>)}
            </select></label>}
            {error && <p className={css.bad} role="alert">{error}</p>}
            {editable && !entry?.archivedAt && <>
              {approved && <button disabled={busy} className={css.primary} onClick={clone}><Icon name="copy" />{t("newVersion")}</button>}
              {place && !approved && <button disabled={busy} className={css.btn} onClick={() =>
                save(`/api/v1/location-versions/${place.versionId}/approve`, { revision: place.revision })}>{c("approve")}</button>}
              {entry && !active && <button disabled={busy} className={css.btn} onClick={() =>
                save(api, { action: "approve", versionId, revision: version?.revision })}>{w("activate")}</button>}
              {!approved && <WorldForm key={versionId ? versionId+(place?.revision ?? version?.revision) : kind}
                {...{ id, place, version, entry, images, people, stories, other }} kind={category}
                regions={records.filter((row) => row.kind === "region" && !row.archivedAt).map((row) => ({ value: row.id, label: row.versions[0].title }))}
                places={options.filter((row) => row.value !== place?.id)} done={choose} />}
            </>}
            {entry && editable && <button disabled={busy} className={css.btn} onClick={() => save(api, { action: entry.archivedAt ? "restore" : "archive" })}>
              {entry.archivedAt ? w("restore") : w("archive")}</button>}
          </div>
        ),
      }}
    />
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
      worldRecordId={entry?.id}
      locationVersionId={place?.versionId}
      initialTitle={name ?? ""}
      initialPrompt={worldPrompt}
      autoPromptText={worldPrompt}
    />
  </section>;
}
