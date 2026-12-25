"use client";

import Link from "next/link";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import {
  hasPersonaDetails,
  resolveEffectiveSpectrum,
  type NormalizedCharacterPersona,
} from "@/modules/story/persona";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import type { Option } from "../creative-ui";
import prodCss from "../production.module.css";
import { CharacterEmptyState } from "./character-tab-panels";
import { PersonaEditor } from "./persona-editor";
import css from "./persona.module.css";

type StudioProps = {
  universeId: string;
  universeRevision: number;
  creativeConfig: NormalizedCreativeConfig;
  isOwner: boolean;
  characterId: string;
  path: string;
  editable: boolean;
  editing: boolean;
  onEditingChange: (next: boolean) => void;
  onMutated?: () => void;
  initialPersona: NormalizedCharacterPersona;
  initialRevision: number;
  stories: Option[];
};

export function PersonaStudio({
  universeId,
  universeRevision,
  creativeConfig,
  isOwner,
  characterId,
  path,
  editable,
  editing,
  onEditingChange,
  onMutated,
  initialPersona,
  initialRevision,
  stories,
}: StudioProps) {
  const t = useTranslations("persona");
  const locale = useLocale();
  const [persona, setPersona] = useState(initialPersona);
  const [revision, setRevision] = useState(initialRevision);

  const hasContent = hasPersonaDetails(persona);
  const storyLabel = (storyId: string) => stories.find((st) => st.value === storyId)?.label ?? storyId;
  const activeSpectrum = resolveEffectiveSpectrum(persona, creativeConfig.personaSpectrumAxes, locale);

  if (editing && editable) {
    return (
      <div className={css.studio}>
        <PersonaEditor
          universeId={universeId}
          universeRevision={universeRevision}
          creativeConfig={creativeConfig}
          isOwner={isOwner}
          characterId={characterId}
          initialPersona={persona}
          revision={revision}
          stories={stories}
          onCancel={() => onEditingChange(false)}
          onSaved={(nextPersona, nextRev) => {
            setPersona(nextPersona);
            setRevision(nextRev);
            onEditingChange(false);
            onMutated?.();
          }}
        />
      </div>
    );
  }

  const traitGroups = [
    { key: "coreValues", label: t("coreValues"), items: persona.coreValues, tone: "green" as const },
    { key: "strengths", label: t("strengths"), items: persona.strengths, tone: "gold" as const },
    { key: "flaws", label: t("flaws"), items: persona.flaws, tone: "amber" as const },
    { key: "quirks", label: t("quirks"), items: persona.quirks, tone: "neutral" as const },
    ...persona.customTraitGroups.map((group) => ({
      key: `custom-${group.id}`,
      label: group.label,
      items: group.items,
      tone: "green" as const,
    })),
  ].filter((group) => group.items.length > 0);

  const filledCustomFields = persona.customFields.filter((field) => field.value.trim().length > 0);

  return (
    <div className={css.studio}>
      {!hasContent ? (
        <CharacterEmptyState
          icon="persona"
          title={t("emptyTitle")}
          body={t("emptyBody")}
          actions={editable ? (
            <button type="button" className={prodCss.primary} onClick={() => onEditingChange(true)}>
              <Icon name="plus" size={14} />{t("startEditing")}
            </button>
          ) : undefined}
        />
      ) : (
        <>
          {(persona.archetype || persona.motto || persona.summary || traitGroups.length > 0) && (
            <section className={css.card}>
              <div className={css.identityHead}>
                <span className={css.cardTitle}>
                  <span className={css.cardTitleLabel}>
                    <Icon name="persona" size={14} />
                    {t("identitySection")}
                  </span>
                </span>
                {persona.archetype && (
                  <span className={css.archetypeText}>
                    <Icon name="compass" size={14} />
                    <span>{persona.archetype}</span>
                  </span>
                )}
              </div>

              {persona.motto && (
                <blockquote className={css.mottoClean}>“{persona.motto}”</blockquote>
              )}

              {persona.summary && <p className={css.prose}>{persona.summary}</p>}

              {traitGroups.length > 0 && (
                <div className={css.traitListGrid}>
                  {traitGroups.map((group) => (
                    <div key={group.key} className={css.traitBox}>
                      <small>{group.label}</small>
                      <ul className={css.traitList}>
                        {group.items.map((item) => (
                          <li key={item} className={css.traitListItem} data-tone={group.tone}>
                            <span className={css.traitDot} aria-hidden="true" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          <section className={css.card}>
            <div className={css.cardTitle}>
              <span className={css.cardTitleLabel}>
                <Icon name="sliders" size={14} />
                {t("spectrumSection")}
              </span>
            </div>
            <div className={css.spectrumGrid}>
              {activeSpectrum.map((axis) => (
                <div key={axis.id} className={css.axisRow}>
                  <div className={css.axisHead}>
                    <span>{axis.leftLabel}</span>
                    <span className={css.axisScore}>{axis.value}%</span>
                    <span>{axis.rightLabel}</span>
                  </div>
                  <div className={css.axisTrack}>
                    <span className={css.axisFill} style={{ left: `${axis.value}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {filledCustomFields.length > 0 && (
            <section className={css.card}>
              <div className={css.cardTitle}>
                <span className={css.cardTitleLabel}>
                  <Icon name="tune" size={14} />
                  {t("customFieldsSection")}
                </span>
              </div>
              <div className={css.gridTwo}>
                {filledCustomFields.map((field) => (
                  <div key={field.id} className={css.traitBox}>
                    <small>{field.label}</small>
                    <p className={css.prose}>{field.value}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {(persona.motivations || persona.goals || persona.fears || persona.internalConflict || persona.greatestSecret) && (
            <section className={css.card}>
              <div className={css.cardTitle}>
                <span className={css.cardTitleLabel}>
                  <Icon name="sparkles" size={14} />
                  {t("psychologySection")}
                </span>
              </div>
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
              <div className={css.cardTitle}>
                <span className={css.cardTitleLabel}>
                  <Icon name="mic" size={14} />
                  {t("voiceSection")}
                </span>
              </div>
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
              <div className={css.cardTitle}>
                <span className={css.cardTitleLabel}>
                  <Icon name="book" size={14} />
                  {t("backstorySection")}
                </span>
              </div>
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
