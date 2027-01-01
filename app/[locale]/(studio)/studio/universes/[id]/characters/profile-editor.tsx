"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import { Tooltip } from "@/app/studio-tooltip";
import { profileFields } from "@/modules/story/production";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import {
  ReferenceGalleryPicker,
  resolveReferenceImageIds,
  toGalleryOptions,
} from "../ai/reference-gallery-picker";
import { EditForm, Field, Rows, read, values, type Option } from "../creative-ui";
import type { Person } from "../reference-data";
import css from "../production.module.css";
import personaCss from "./persona.module.css";
import tabCss from "./character-tabs.module.css";

export type Slot = Person["slots"][number]["slot"];

type FieldSpec = {
  name: string;
  title: string;
  value?: string | number | null;
  max?: number;
  multiline?: boolean;
  required?: boolean;
  number?: number;
  options?: Option[];
  pattern?: string;
};

function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY)) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function CardField({ name, title, value, max = 400, multiline, required, number, options, pattern }: FieldSpec) {
  const t = useTranslations("creative");
  const placeholder = number !== undefined ? String(number) : t("fieldPlaceholder", { field: title.toLocaleLowerCase() });
  return (
    <label className={tabCss.editFieldCard}>
      <span className={tabCss.editFieldLabel}>
        <FieldCaption required={required}>{title}</FieldCaption>
      </span>
      {options ? (
        <select name={name} required={required} defaultValue={value ?? ""} className={tabCss.editFieldSelect}>
          <option value="" disabled={required}>{required ? t("selectPlaceholder", { field: title.toLocaleLowerCase() }) : t("noReference")}</option>
          {options.map((row) => <option key={row.value} value={row.value}>{row.label}</option>)}
        </select>
      ) : multiline ? (
        <textarea
          name={name}
          required={required}
          defaultValue={value ?? ""}
          rows={2}
          maxLength={max}
          placeholder={placeholder}
          className={tabCss.editFieldTextarea}
        />
      ) : number !== undefined ? (
        <input
          type="number"
          name={name}
          required={required}
          defaultValue={value ?? ""}
          min={number}
          max={max}
          placeholder={placeholder}
          className={tabCss.editFieldInput}
        />
      ) : (
        <input
          name={name}
          required={required}
          defaultValue={value ?? ""}
          maxLength={max}
          pattern={pattern}
          placeholder={placeholder}
          className={tabCss.editFieldInput}
        />
      )}
    </label>
  );
}

export function ProfileEditor({
  id,
  person,
  creativeConfig,
  images,
  videos = [],
  stories,
  slots,
  done,
  onCancel,
  centerMode = false,
}: {
  id: string;
  person?: Person;
  creativeConfig?: NormalizedCreativeConfig;
  images: Option[];
  videos?: Option[];
  people?: Option[];
  stories: Option[];
  slots: Slot[];
  done: (id?: string, version?: string) => void;
  onCancel?: () => void;
  centerMode?: boolean;
}) {
  const c = useTranslations("creative");
  const t = useTranslations("production");
  const pt = useTranslations("persona");
  const kit = useTranslations("characterKit");
  const voice = useTranslations("dialogue");
  const p = person?.profile ?? {};

  const [footerVisible, setFooterVisible] = useState(true);
  const [saving, setSaving] = useState(false);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const initialRefIds = resolveReferenceImageIds(person?.imageId, p.referenceImageIds);
  const syncKey = `${person?.versionId ?? ""}:${person?.revision ?? 0}:${initialRefIds.join(",")}`;
  const [prevSyncKey, setPrevSyncKey] = useState(syncKey);
  const [referenceIds, setReferenceIds] = useState<string[]>(initialRefIds);
  if (syncKey !== prevSyncKey) {
    setPrevSyncKey(syncKey);
    setReferenceIds(initialRefIds);
  }
  const galleryImages = toGalleryOptions(images);

  useEffect(() => {
    if (!centerMode) return;
    const el = footerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const root = findScrollParent(el);
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setFooterVisible(entry.isIntersecting);
      },
      { root, rootMargin: "0px 0px 96px 0px", threshold: 0 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [centerMode]);

  const showFab = !footerVisible && !saving;

  function renderField(spec: FieldSpec) {
    return centerMode ? <CardField key={spec.name} {...spec} /> : <Field key={spec.name} {...spec} />;
  }

  const fieldOverrides = creativeConfig?.characterFieldOverrides;
  function fields(multiline: boolean, ...names: (typeof profileFields[number])[]) {
    return names
      .filter((field) => !(field === "species" && fieldOverrides?.hideSpecies))
      .map((field) => renderField({
        name: field,
        title: field === "species" && fieldOverrides?.speciesLabel ? fieldOverrides.speciesLabel : t(field),
        value: p[field],
        multiline: centerMode && multiline,
      }));
  }

  function payload(data: FormData) {
    return {
      ...(person ? { revision: person.revision, label: person.label ?? "" } : { name: read(data, "name") }),
      identity: read(data, "identity"),
      appearance: read(data, "appearance"),
      imageId: referenceIds[0] ?? null,
      slots: centerMode
        ? Object.fromEntries((person?.slots ?? []).filter((ref) => Boolean(ref.assetId)).map((ref) => [ref.slot, ref.assetId]))
        : Object.fromEntries(slots.flatMap((slot) => (data.get(slot) ? [[slot, data.get(slot)]] : []))),
      profile: {
        ...Object.fromEntries(profileFields.map((key) => [key, read(data, key)])),
        biography: read(data, "biography"),
        ...(data.get("heightCm") && Number(data.get("heightCm")) >= 40 ? { heightCm: Math.round(Number(data.get("heightCm"))) } : { heightCm: null }),
        ...(p.accessoryItems ? { accessoryItems: p.accessoryItems } : {}),
        ...(p.accessorySlices ? { accessorySlices: p.accessorySlices } : {}),
        ...(p.stateVariants ? { stateVariants: p.stateVariants } : {}),
        referenceImageIds: referenceIds,
        videoIdAssetId: data.has("videoIdAssetId")
          ? (read(data, "videoIdAssetId") || null)
          : (p.videoIdAssetId ?? null),
        voiceProfileCode: read(data, "voiceProfileCode") || "default",
        voiceProfileVersion: Number(data.get("voiceProfileVersion")) || 1,
        states: values(data, "state", ["storyId", "knowledge", "emotion", "condition", "outfit"]),
        gallery: centerMode
          ? (p.gallery ?? [])
          : values(data, "look", ["kind", "imageId", "name", "notes"]),
      },
    };
  }

  const galleryContent = (
    <div className={css.stack}>
      <div className={centerMode ? tabCss.traitGrid : css.pair}>
        {slots.map((slot) => renderField({
          title: kit(slot),
          name: slot,
          value: person?.slots.find((ref) => ref.slot === slot)?.assetId,
          options: images,
        }))}
      </div>
      <Rows name="look" items={p.gallery ?? []} max={48} add={t("addLook")}>
        {(look, k) => (
          <>
            <Field
              name={k + "kind"}
              title={t("kind")}
              value={look?.kind ?? "wardrobe"}
              required
              options={(["wardrobe", "expression", "pose"] as const).map((value) => ({
                value,
                label: t(value),
              }))}
            />
            <Field name={k + "name"} title={c("name")} value={look?.name} required max={120} />
            <Field name={k + "imageId"} title={c("image")} value={look?.imageId} options={images} />
            <Field name={k + "notes"} title={t("notes")} value={look?.notes} />
          </>
        )}
      </Rows>
    </div>
  );

  const statesContent = stories.length ? (
    <Rows name="state" items={p.states ?? []} max={100} add={t("addState")}>
      {(state, k) => (
        <>
          <Field name={k + "storyId"} title={t("story")} value={state?.storyId} options={stories} required />
          {(["knowledge", "emotion", "condition", "outfit"] as const).map((key) => (
            <Field key={key} name={k + key} title={t(key)} value={state?.[key]} />
          ))}
        </>
      )}
    </Rows>
  ) : (
    <p className={css.muted}>{t("noStory")}</p>
  );

  return (
    <EditForm
      path={person ? `/api/v1/character-versions/${person.versionId}` : `/api/v1/universes/${id}/characters`}
      method={person ? "PATCH" : "POST"}
      body={payload}
      label={person ? undefined : c("createCharacter")}
      footerRef={footerRef}
      onBusyChange={setSaving}
      secondaryAction={onCancel ? (
        <button type="button" className={css.btn} onClick={onCancel}>
          {pt("cancel")}
        </button>
      ) : undefined}
      done={(saved) => done(saved.id ?? person?.id, saved.versionId)}
    >
      <section className={centerMode ? tabCss.card : css.stack}>
        {centerMode && (
          <div className={tabCss.cardTitle}>
            <span className={tabCss.cardTitleLabel}>
              <Icon name="user" size={14} />
              {t("identity")}
            </span>
          </div>
        )}
        {!person && renderField({ title: c("name"), name: "name", required: true, max: 120 })}
        <div className={centerMode ? tabCss.editMetaGrid : css.pair}>
          {fields(false, "role", "age", "species", "origin")}
        </div>
        {renderField({ title: c("identity"), name: "identity", value: person?.identity, multiline: true, max: 2000, required: true })}
        {renderField({ title: t("backstory"), name: "biography", value: p.biography, multiline: true, max: 4000 })}
      </section>

      {centerMode ? (
        <>
          <section className={tabCss.card}>
            <div className={tabCss.cardTitle}>
              <span className={tabCss.cardTitleLabel}>
                <Icon name="palette" size={14} />
                {t("overviewVisualSection")}
              </span>
            </div>
            {renderField({ title: t("appearance"), name: "appearance", value: person?.appearance, multiline: true, max: 2000 })}
            <div className={tabCss.traitGrid}>
              {fields(true, "build", "face", "hair", "marks", "outfit", "accessories", "constraints")}
            </div>
          </section>

          <section className={tabCss.card}>
            <div className={tabCss.cardTitle}>
              <span className={tabCss.cardTitleLabel}>
                <Icon name="sparkles" size={14} />
                {t("psychology")}
              </span>
            </div>
            <div className={tabCss.traitGrid}>
              {fields(true, "personality", "charisma", "motivation", "goals", "fears", "principles", "habits")}
            </div>
          </section>

          <section className={tabCss.card}>
            <div className={tabCss.cardTitle}>
              <span className={tabCss.cardTitleLabel}>
                <Icon name="mic" size={14} />
                {t("overviewVoiceSection")}
              </span>
            </div>
            <div className={tabCss.traitGrid}>
              {fields(true, "speech", "voiceDirection")}
              {renderField({
                title: voice("voiceProfile"),
                name: "voiceProfileCode",
                pattern: "[A-Za-z0-9._\\-]+",
                max: 80,
                value: p.voiceProfileCode ?? "default",
              })}
              {renderField({
                title: voice("voiceVersion"),
                name: "voiceProfileVersion",
                value: p.voiceProfileVersion ?? 1,
                number: 1,
                max: 9999,
              })}
              {renderField({
                title: "Height (cm)",
                name: "heightCm",
                value: typeof p.heightCm === "number" ? p.heightCm : "",
                number: 40,
                max: 320,
              })}
            </div>
            <p className={css.muted}>{t("voiceHelp")}</p>
          </section>

          <details className={tabCss.collapsibleCard}>
            <summary className={tabCss.collapsibleSummary}>
              <span className={tabCss.cardTitleLabel}>
                <Icon name="history" size={14} />
                {t("states")}
              </span>
              <Icon name="chevronDown" size={15} className={tabCss.collapsibleChevron} />
            </summary>
            <div className={tabCss.collapsibleBody}>{statesContent}</div>
          </details>

          <section className={tabCss.card}>
            <div className={tabCss.cardTitle}>
              <span className={tabCss.cardTitleLabel}>
                <Icon name="image" size={14} />
                {c("image")}
              </span>
            </div>
            <ReferenceGalleryPicker
              label={c("image")}
              images={galleryImages}
              selectedIds={referenceIds}
              onChange={setReferenceIds}
              max={6}
              disabled={saving}
            />
            {videos.length > 0 && renderField({
              title: "Character Video ID",
              name: "videoIdAssetId",
              value: p.videoIdAssetId ?? "",
              options: videos,
            })}
          </section>
        </>
      ) : (
        <>
          <details className={css.separate}>
            <summary>{t("appearance")}</summary>
            <div className={css.tight}>
              <Field title={c("appearance")} name="appearance" value={person?.appearance} multiline max={2000} />
              <div className={css.pair}>{fields(false, "build", "face", "hair", "marks", "outfit", "accessories", "constraints")}</div>
            </div>
          </details>

          <details className={css.separate}>
            <summary>{t("psychology")}</summary>
            <div className={css.pair}>{fields(false, "personality", "charisma", "motivation", "goals", "fears", "principles", "habits")}</div>
          </details>

          <details className={css.separate}>
            <summary>{t("voice")}</summary>
            <div className={css.tight}>
              {fields(false, "speech", "voiceDirection")}
              <Field title={voice("voiceProfile")} name="voiceProfileCode" pattern="[A-Za-z0-9._\-]+" max={80} value={p.voiceProfileCode ?? "default"} />
              <Field title={voice("voiceVersion")} name="voiceProfileVersion" value={p.voiceProfileVersion ?? 1} number={1} max={9999} />
              <p className={css.muted}>{t("voiceHelp")}</p>
            </div>
          </details>

          <details className={css.separate}>
            <summary>{t("gallery")}</summary>
            {galleryContent}
          </details>

          <details className={css.separate}>
            <summary>{t("states")}</summary>
            {statesContent}
          </details>

          <ReferenceGalleryPicker
            label={c("image")}
            images={galleryImages}
            selectedIds={referenceIds}
            onChange={setReferenceIds}
            max={6}
            disabled={saving}
          />
          {videos.length > 0 && (
            <Field title="Character Video ID" name="videoIdAssetId" value={p.videoIdAssetId ?? ""} options={videos} />
          )}
        </>
      )}

      {centerMode && showFab && (
        <div className={personaCss.saveFabDock}>
          <Tooltip content={pt("scrollToSave")}>
            <button
              type="button"
              className={personaCss.saveFab}
              data-visible="true"
              aria-label={pt("scrollToSave")}
              onClick={() => footerRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })}
            >
              <Icon name="save" size={15} />
              <span>{t("save")}</span>
              <Icon name="chevronDown" size={14} />
            </button>
          </Tooltip>
        </div>
      )}
    </EditForm>
  );
}
