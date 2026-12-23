"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import {
  hasWorldProfileDetails,
  worldKindSectionKeys,
  type NormalizedWorldProfile,
  type WorldRecordKind,
} from "@/modules/world/world-profile";
import type { Option } from "../creative-ui";
import prodCss from "../production.module.css";
import { WorldProfileEditor } from "./world-profile-editor";
import css from "./world-profile.module.css";

type StudioProps = {
  recordId: string;
  kind: WorldRecordKind;
  path: string;
  editable: boolean;
  initialProfile: NormalizedWorldProfile;
  initialRevision: number;
  people: Option[];
  places: Option[];
  stories: Option[];
  otherRecords: Option[];
  onSelectRecord: (id: string) => void;
};

export function WorldProfileStudio({
  recordId, kind, path, editable, initialProfile, initialRevision,
  people, places, stories, otherRecords, onSelectRecord,
}: StudioProps) {
  const t = useTranslations("worldDetails");
  const [profile, setProfile] = useState(initialProfile);
  const [revision, setRevision] = useState(initialRevision);
  const [editing, setEditing] = useState(false);

  const sectionKeys = worldKindSectionKeys[kind];
  const filledSections = sectionKeys.filter((k) => Boolean(profile.sections[k]));
  const hasContent = hasWorldProfileDetails(profile);
  const labelFor = (list: Option[], id: string) => list.find((item) => item.value === id)?.label;

  if (editing && editable) {
    return (
      <div className={css.studio}>
        <div className={css.header}>
          <div className={css.headerMeta}>
            <h3>{t("title")}</h3>
            <small>{t("subtitle")}</small>
          </div>
        </div>
        <WorldProfileEditor
          recordId={recordId}
          kind={kind}
          initialProfile={profile}
          revision={revision}
          people={people}
          places={places}
          stories={stories}
          otherRecords={otherRecords}
          onCancel={() => setEditing(false)}
          onSaved={(nextProfile, nextRev) => {
            setProfile(nextProfile);
            setRevision(nextRev);
            setEditing(false);
          }}
        />
      </div>
    );
  }

  return (
    <div className={css.studio}>
      <div className={css.header}>
        <div className={css.headerMeta}>
          <h3>{t("title")}</h3>
          <small>{t("subtitle")}</small>
        </div>
        {editable && (
          <button type="button" className={prodCss.primary} onClick={() => setEditing(true)}>
            <Icon name="edit" size={14} />{t("edit")}
          </button>
        )}
      </div>

      {!hasContent ? (
        <div className={css.emptyCard}>
          <Icon name="book" size={28} />
          <strong>{t("emptyTitle")}</strong>
          <p>{t("emptyBody")}</p>
          {editable && (
            <button type="button" className={prodCss.primary} onClick={() => setEditing(true)}>
              <Icon name="plus" size={14} />{t("startEditing")}
            </button>
          )}
        </div>
      ) : (
        <>
          {(profile.overview || profile.tags.length > 0) && (
            <section className={css.card}>
              <div className={css.cardTitle}>{t("overview")}</div>
              {profile.tags.length > 0 && (
                <div className={css.tags}>
                  {profile.tags.map((item) => <span key={item} className={css.tag}>{item}</span>)}
                </div>
              )}
              {profile.overview && <p className={css.prose}>{profile.overview}</p>}
            </section>
          )}

          {filledSections.length > 0 && (
            <section className={css.card}>
              <div className={css.cardTitle}>{t("specificSection")}</div>
              <div className={css.gridTwo}>
                {filledSections.map((fieldKey) => (
                  <div key={fieldKey} className={css.fieldCard}>
                    <small>{t(`fields.${fieldKey}`)}</small>
                    <p className={css.prose}>{profile.sections[fieldKey]}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {(profile.secrets || profile.continuityNotes) && (
            <section className={css.card}>
              {profile.secrets && (
                <div className={css.secretBox}>
                  <small>{t("secrets")}</small>
                  <p className={css.prose}>{profile.secrets}</p>
                </div>
              )}
              {profile.continuityNotes && (
                <div className={css.fieldCard}>
                  <small>{t("continuityNotes")}</small>
                  <p className={css.prose}>{profile.continuityNotes}</p>
                </div>
              )}
            </section>
          )}

          {(profile.linkedCharacterIds.length > 0 || profile.linkedLocationIds.length > 0 ||
            profile.linkedStoryIds.length > 0 || profile.relations.length > 0) && (
            <section className={css.card}>
              <div className={css.cardTitle}>{t("linksSection")}</div>

              {profile.linkedCharacterIds.length > 0 && (
                <div>
                  <small style={{ color: "var(--studio-muted)", display: "block", marginBottom: 6 }}>{t("linkedCharacters")}</small>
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
                <div>
                  <small style={{ color: "var(--studio-muted)", display: "block", marginBottom: 6 }}>{t("linkedLocations")}</small>
                  <div className={prodCss.row}>
                    {profile.linkedLocationIds.map((locId) => {
                      const label = labelFor(places, locId);
                      return label ? (
                        <Link key={locId} className={prodCss.btn} href={`${path}/places`}>
                          <Icon name="mapPin" size={13} />{label}
                        </Link>
                      ) : null;
                    })}
                  </div>
                </div>
              )}

              {profile.linkedStoryIds.length > 0 && (
                <div>
                  <small style={{ color: "var(--studio-muted)", display: "block", marginBottom: 6 }}>{t("linkedStories")}</small>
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
                  <small style={{ color: "var(--studio-muted)" }}>{t("relatedEntries")}</small>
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
                        {rel.notes && <p className={css.prose} style={{ fontSize: 12.5 }}>{rel.notes}</p>}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
