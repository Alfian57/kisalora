"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import {
  hasPersonaDetails,
  spectrumAxes,
  type NormalizedCharacterPersona,
} from "@/modules/story/persona";
import type { Option } from "../creative-ui";
import prodCss from "../production.module.css";
import { PersonaEditor } from "./persona-editor";
import css from "./persona.module.css";

type StudioProps = {
  characterId: string;
  path: string;
  editable: boolean;
  initialPersona: NormalizedCharacterPersona;
  initialRevision: number;
  stories: Option[];
};

export function PersonaStudio({ characterId, path, editable, initialPersona, initialRevision, stories }: StudioProps) {
  const t = useTranslations("persona");
  const [persona, setPersona] = useState(initialPersona);
  const [revision, setRevision] = useState(initialRevision);
  const [editing, setEditing] = useState(false);

  const hasContent = hasPersonaDetails(persona);
  const storyLabel = (storyId: string) => stories.find((st) => st.value === storyId)?.label ?? storyId;

  if (editing && editable) {
    return (
      <div className={css.studio}>
        <div className={css.header}>
          <div className={css.headerMeta}>
            <h3>{t("title")}</h3>
            <small>{t("subtitle")}</small>
          </div>
        </div>
        <PersonaEditor
          characterId={characterId}
          initialPersona={persona}
          revision={revision}
          stories={stories}
          onCancel={() => setEditing(false)}
          onSaved={(nextPersona, nextRev) => {
            setPersona(nextPersona);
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
          <Icon name="sparkles" size={32} />
          <h3>{t("emptyTitle")}</h3>
          <p>{t("emptyBody")}</p>
          {editable && (
            <button type="button" className={prodCss.primary} onClick={() => setEditing(true)}>
              <Icon name="plus" size={14} />{t("startEditing")}
            </button>
          )}
        </div>
      ) : (
        <>
          {(persona.archetype || persona.motto || persona.summary || persona.coreValues.length > 0 ||
            persona.strengths.length > 0 || persona.flaws.length > 0 || persona.quirks.length > 0) && (
            <section className={css.card}>
              <div className={css.cardTitle}>{t("identitySection")}</div>
              {persona.archetype && (
                <span className={css.archetypeBadge}>
                  <Icon name="sparkles" size={13} />{persona.archetype}
                </span>
              )}
              {persona.motto && <blockquote className={css.motto}>“{persona.motto}”</blockquote>}
              {persona.summary && <p className={css.prose}>{persona.summary}</p>}
              <div className={css.gridTwo}>
                {persona.coreValues.length > 0 && (
                  <div className={css.traitBox}>
                    <small>{t("coreValues")}</small>
                    <div className={css.tags}>
                      {persona.coreValues.map((item) => <span key={item} className={css.tag} data-tone="green">{item}</span>)}
                    </div>
                  </div>
                )}
                {persona.strengths.length > 0 && (
                  <div className={css.traitBox}>
                    <small>{t("strengths")}</small>
                    <div className={css.tags}>
                      {persona.strengths.map((item) => <span key={item} className={css.tag} data-tone="gold">{item}</span>)}
                    </div>
                  </div>
                )}
                {persona.flaws.length > 0 && (
                  <div className={css.traitBox}>
                    <small>{t("flaws")}</small>
                    <div className={css.tags}>
                      {persona.flaws.map((item) => <span key={item} className={css.tag} data-tone="amber">{item}</span>)}
                    </div>
                  </div>
                )}
                {persona.quirks.length > 0 && (
                  <div className={css.traitBox}>
                    <small>{t("quirks")}</small>
                    <div className={css.tags}>
                      {persona.quirks.map((item) => <span key={item} className={css.tag}>{item}</span>)}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          <section className={css.card}>
            <div className={css.cardTitle}>{t("spectrumSection")}</div>
            <div className={css.spectrumGrid}>
              {spectrumAxes.map((axis) => (
                <div key={axis} className={css.axisRow}>
                  <div className={css.axisHead}>
                    <span>{t(`axes.${axis}.left`)}</span>
                    <span className={css.axisScore}>{persona.spectrum[axis]}%</span>
                    <span>{t(`axes.${axis}.right`)}</span>
                  </div>
                  <div className={css.axisTrack}>
                    <span className={css.axisFill} style={{ left: `${persona.spectrum[axis]}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {(persona.motivations || persona.goals || persona.fears || persona.internalConflict || persona.greatestSecret) && (
            <section className={css.card}>
              <div className={css.cardTitle}>{t("psychologySection")}</div>
              <div className={css.gridTwo}>
                {persona.motivations && (
                  <div className={css.traitBox}>
                    <small>{t("motivations")}</small>
                    <p className={css.prose}>{persona.motivations}</p>
                  </div>
                )}
                {persona.goals && (
                  <div className={css.traitBox}>
                    <small>{t("goals")}</small>
                    <p className={css.prose}>{persona.goals}</p>
                  </div>
                )}
                {persona.fears && (
                  <div className={css.traitBox}>
                    <small>{t("fears")}</small>
                    <p className={css.prose}>{persona.fears}</p>
                  </div>
                )}
                {persona.internalConflict && (
                  <div className={css.traitBox}>
                    <small>{t("internalConflict")}</small>
                    <p className={css.prose}>{persona.internalConflict}</p>
                  </div>
                )}
              </div>
              {persona.greatestSecret && (
                <div className={css.secretBox}>
                  <small>{t("greatestSecret")}</small>
                  <p className={css.prose}>{persona.greatestSecret}</p>
                </div>
              )}
            </section>
          )}

          {(persona.voiceTone || persona.speechStyle) && (
            <section className={css.card}>
              <div className={css.cardTitle}>{t("voiceSection")}</div>
              {persona.voiceTone && (
                <div className={css.traitBox}>
                  <small>{t("voiceTone")}</small>
                  <p className={css.prose}>{persona.voiceTone}</p>
                </div>
              )}
              {persona.speechStyle && (
                <div className={css.traitBox}>
                  <small>{t("speechStyle")}</small>
                  <p className={css.prose}>{persona.speechStyle}</p>
                </div>
              )}
            </section>
          )}

          {(persona.backstory || persona.arcs.length > 0) && (
            <section className={css.card}>
              <div className={css.cardTitle}>{t("backstorySection")}</div>
              {persona.backstory && <p className={css.prose}>{persona.backstory}</p>}
              {persona.arcs.map((arc) => (
                <div key={arc.storyId} className={css.arcCard}>
                  <div className={css.arcHeader}>
                    <Link className={prodCss.accent} href={`${path}/stories/${arc.storyId}`}>
                      {storyLabel(arc.storyId)}
                    </Link>
                  </div>
                  <div className={css.arcSteps}>
                    {arc.startingState && (
                      <div className={css.arcStep}>
                        <small>{t("startingState")}</small>
                        <p className={css.prose}>{arc.startingState}</p>
                      </div>
                    )}
                    {arc.turningPoint && (
                      <div className={css.arcStep}>
                        <small>{t("turningPoint")}</small>
                        <p className={css.prose}>{arc.turningPoint}</p>
                      </div>
                    )}
                    {arc.endingState && (
                      <div className={css.arcStep}>
                        <small>{t("endingState")}</small>
                        <p className={css.prose}>{arc.endingState}</p>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
