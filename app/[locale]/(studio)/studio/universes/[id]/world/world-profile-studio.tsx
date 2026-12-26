"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import {
  hasWorldProfileDetails,
  worldKindSectionKeys,
  type BuiltinWorldRecordKind,
  type NormalizedWorldProfile,
  type WorldRecordKind,
  type WorldSectionKey,
} from "@/modules/world/world-profile";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import type { Option } from "../creative-ui";
import { StudioEmptyState } from "../studio-cards";
import prodCss from "../production.module.css";
import cardCss from "../studio-cards.module.css";
import personaCss from "../characters/persona.module.css";
import { WorldProfileEditor } from "./world-profile-editor";
import css from "./world-profile.module.css";

type StudioProps = {
  recordId: string;
  kind: WorldRecordKind;
  creativeConfig?: NormalizedCreativeConfig;
  path: string;
  editable: boolean;
  editing: boolean;
  onEditingChange: (next: boolean) => void;
  initialProfile: NormalizedWorldProfile;
  initialRevision: number;
  people: Option[];
  places: Option[];
  stories: Option[];
  otherRecords: Option[];
  onSelectRecord: (id: string) => void;
  onProfileSaved?: () => void;
};

export function WorldProfileStudio({
  recordId, kind, creativeConfig, path, editable, editing, onEditingChange, initialProfile, initialRevision,
  people, places, stories, otherRecords, onSelectRecord, onProfileSaved,
}: StudioProps) {
  const t = useTranslations("worldDetails");
  const [profile, setProfile] = useState(initialProfile);
  const [revision, setRevision] = useState(initialRevision);

  const sectionKeys: readonly WorldSectionKey[] =
    kind in worldKindSectionKeys ? worldKindSectionKeys[kind as BuiltinWorldRecordKind] : [];
  const filledSections = sectionKeys.filter((k) => Boolean(profile.sections[k]));
  const filledCustomSections = (profile.customSections ?? []).filter((s) => Boolean(s.value.trim()));
  const hasContent = hasWorldProfileDetails(profile);
  const labelFor = (list: Option[], id: string) => list.find((item) => item.value === id)?.label;

  if (editing && editable) {
    return (
      <WorldProfileEditor
        recordId={recordId}
        kind={kind}
        creativeConfig={creativeConfig}
        initialProfile={profile}
        revision={revision}
        people={people}
        places={places}
        stories={stories}
        otherRecords={otherRecords}
        onCancel={() => onEditingChange(false)}
        onSaved={(nextProfile, nextRev) => {
          setProfile(nextProfile);
          setRevision(nextRev);
          onEditingChange(false);
          onProfileSaved?.();
        }}
      />
    );
  }

  if (!hasContent) {
    return (
      <StudioEmptyState
        icon="book"
        title={t("emptyTitle")}
        body={t("emptyBody")}
        actions={editable ? (
          <button type="button" className={prodCss.primary} onClick={() => onEditingChange(true)}>
            <Icon name="plus" size={14} />{t("startEditing")}
          </button>
        ) : undefined}
      />
    );
  }

  return (
    <div className={cardCss.panelStack}>
      {(profile.overview || profile.tags.length > 0) && (
        <section className={cardCss.card}>
          <div className={cardCss.cardTitle}>
            <span className={cardCss.cardTitleLabel}>
              <Icon name="book" size={14} />
              {t("overview")}
            </span>
          </div>
          {profile.overview && (
            <div className={cardCss.proseSurface}>
              <small>{t("overview")}</small>
              <p className={cardCss.prose}>{profile.overview}</p>
            </div>
          )}
          {profile.tags.length > 0 && (
            <div className={cardCss.traitBox}>
              <small>{t("tags")}</small>
              <ul className={personaCss.traitList}>
                {profile.tags.map((item) => (
                  <li key={item} className={personaCss.traitListItem} data-tone="green">
                    <span className={personaCss.traitDot} aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {(filledSections.length > 0 || filledCustomSections.length > 0) && (
        <section className={cardCss.card}>
          <div className={cardCss.cardTitle}>
            <span className={cardCss.cardTitleLabel}>
              <Icon name="layers" size={14} />
              {t("specificSection")}
            </span>
          </div>
          <div className={cardCss.traitGrid}>
            {filledSections.map((fieldKey) => (
              <div key={fieldKey} className={cardCss.traitBox}>
                <small>{t(`fields.${fieldKey}`)}</small>
                <p>{profile.sections[fieldKey]}</p>
              </div>
            ))}
            {filledCustomSections.map((sec) => (
              <div key={sec.id} className={cardCss.traitBox}>
                <small>{sec.title}</small>
                <p>{sec.value}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {(profile.secrets || profile.continuityNotes) && (
        <section className={cardCss.card}>
          <div className={cardCss.cardTitle}>
            <span className={cardCss.cardTitleLabel}>
              <Icon name="lock" size={14} />
              {t("secrets")} &amp; {t("continuityNotes")}
            </span>
          </div>
          <div className={cardCss.traitGrid}>
            {profile.secrets && (
              <div className={cardCss.secretBox}>
                <small>{t("secrets")}</small>
                <p>{profile.secrets}</p>
              </div>
            )}
            {profile.continuityNotes && (
              <div className={cardCss.traitBox}>
                <small>{t("continuityNotes")}</small>
                <p>{profile.continuityNotes}</p>
              </div>
            )}
          </div>
        </section>
      )}

      {(profile.linkedCharacterIds.length > 0 || profile.linkedLocationIds.length > 0 ||
        profile.linkedStoryIds.length > 0 || profile.relations.length > 0) && (
        <section className={cardCss.card}>
          <div className={cardCss.cardTitle}>
            <span className={cardCss.cardTitleLabel}>
              <Icon name="link" size={14} />
              {t("linksSection")}
            </span>
          </div>

          {profile.linkedCharacterIds.length > 0 && (
            <div className={cardCss.traitBox}>
              <small>{t("linkedCharacters")}</small>
              <div className={prodCss.row}>
                {profile.linkedCharacterIds.map((chId) => {
                  const label = labelFor(people, chId);
                  return label ? (
                    <Link key={chId} className={prodCss.btn} href={`${path}/characters?character=${chId}`}>
                      <Icon name="user" size={13} />{label}
                    </Link>
                  ) : null;
                })}
              </div>
            </div>
          )}

          {profile.linkedLocationIds.length > 0 && (
            <div className={cardCss.traitBox}>
              <small>{t("linkedLocations")}</small>
              <div className={prodCss.row}>
                {profile.linkedLocationIds.map((locId) => {
                  const label = labelFor(places, locId);
                  return label ? (
                    <Link key={locId} className={prodCss.btn} href={`${path}/places?place=${encodeURIComponent(locId)}`}>
                      <Icon name="mapPin" size={13} />{label}
                    </Link>
                  ) : null;
                })}
              </div>
            </div>
          )}

          {profile.linkedStoryIds.length > 0 && (
            <div className={cardCss.traitBox}>
              <small>{t("linkedStories")}</small>
              <div className={prodCss.row}>
                {profile.linkedStoryIds.map((stId) => {
                  const label = labelFor(stories, stId);
                  return label ? (
                    <Link key={stId} className={prodCss.btn} href={`${path}/stories/${stId}`}>
                      <Icon name="film" size={13} />{label}
                    </Link>
                  ) : null;
                })}
              </div>
            </div>
          )}

          {profile.relations.length > 0 && (
            <div style={{ display: "grid", gap: 8 }}>
              <small style={{ color: "var(--studio-muted)", fontSize: 11, fontWeight: 700, textTransform: "uppercase" }}>
                {t("relatedEntries")}
              </small>
              {profile.relations.map((rel, idx) => {
                const label = labelFor(otherRecords, rel.recordId);
                if (!label) return null;
                return (
                  <div key={`${rel.recordId}-${idx}`} className={css.relationCard}>
                    <div className={prodCss.row}>
                      <strong style={{ color: "var(--studio-accent)" }}>{rel.label}</strong>
                      <button type="button" className={prodCss.btn} onClick={() => onSelectRecord(rel.recordId)}>
                        {label}
                      </button>
                    </div>
                    {rel.notes && <p className={cardCss.prose} style={{ fontSize: 12.5 }}>{rel.notes}</p>}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
