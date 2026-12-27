"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/studio-icon";
import {
  getRelationshipCategoryPalette,
  relationshipCategories,
  relationshipStatuses,
  type RelationshipItem,
} from "@/modules/story/relationship-contracts";
import type { EntityConnections } from "@/modules/universe/connections";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import {
  ReferenceImageStrip,
  resolveReferenceImageIds,
  toGalleryOptions,
} from "../ai/reference-gallery-picker";
import { Still, type Option } from "../creative-ui";
import { EntityConnectionsPanel } from "../entity-connections-panel";
import type { Person, Usage } from "../reference-data";
import prodCss from "../production.module.css";
import css from "./character-tabs.module.css";

const identityFields = ["role", "age", "species", "origin"] as const;
const visualFields = ["build", "face", "hair", "marks", "outfit", "accessories", "constraints"] as const;
const psychologyFields = ["personality", "charisma", "motivation", "goals", "fears", "principles", "habits"] as const;
const stateKeys = ["knowledge", "emotion", "condition", "outfit"] as const;
const stateKeyIcons: Record<(typeof stateKeys)[number], IconName> = {
  knowledge: "book",
  emotion: "persona",
  condition: "info",
  outfit: "layers",
};

export function CharacterEmptyState({
  icon,
  title,
  body,
  stage = false,
  actions,
}: {
  icon: IconName;
  title: string;
  body: string;
  stage?: boolean;
  actions?: ReactNode;
}) {
  return (
    <div className={stage ? `${css.emptyState} ${css.emptyStateStage}` : css.emptyState}>
      <span className={css.emptyIcon}>
        <Icon name={icon} size={22} />
      </span>
      <h3>{title}</h3>
      <p>{body}</p>
      {actions && <div className={css.emptyActions}>{actions}</div>}
    </div>
  );
}

export function CharacterOverviewTab({
  person,
  creativeConfig,
  images,
  emptyAction,
}: {
  person: Person;
  creativeConfig?: NormalizedCreativeConfig;
  images?: Option[];
  emptyAction?: ReactNode;
}) {
  const t = useTranslations("production");
  const c = useTranslations("creative");
  const p = person.profile ?? {};
  const fieldOverrides = creativeConfig?.characterFieldOverrides;

  const identityItems = identityFields.filter((key) => {
    if (key === "species" && fieldOverrides?.hideSpecies) return false;
    return Boolean(p[key]);
  });
  const visualItems = visualFields.filter((key) => Boolean(p[key]));
  const psychologyItems = psychologyFields.filter((key) => Boolean(p[key]));
  const refIds = resolveReferenceImageIds(person.imageId, p.referenceImageIds);
  const hasIdentity = identityItems.length > 0 || Boolean(p.biography);
  const hasVisual = Boolean(person.appearance) || visualItems.length > 0;
  const hasPsychology = psychologyItems.length > 0;
  const hasVoice = Boolean(p.speech) || Boolean(p.voiceDirection);

  if (!hasIdentity && !hasVisual && !hasPsychology && !hasVoice && refIds.length === 0) {
    return (
      <CharacterEmptyState
        icon="user"
        title={t("overviewEmptyTitle")}
        body={t("overviewEmptyBody")}
        actions={emptyAction}
      />
    );
  }

  return (
    <div className={css.panelStack}>
      {hasIdentity && (
        <section className={css.card}>
          <div className={css.cardTitle}>
            <span className={css.cardTitleLabel}>
              <Icon name="user" size={14} />
              {t("identity")}
            </span>
          </div>
          {identityItems.length > 0 && (
            <div className={css.metaPills}>
              {identityItems.map((key) => (
                <div key={key} className={css.metaPill}>
                  <small>{key === "species" && fieldOverrides?.speciesLabel ? fieldOverrides.speciesLabel : t(key)}</small>
                  <span>{p[key]}</span>
                </div>
              ))}
            </div>
          )}
          {p.biography && (
            <div className={css.proseSurface}>
              <small>{t("backstory")}</small>
              <p className={css.prose}>{p.biography}</p>
            </div>
          )}
        </section>
      )}

      {hasVisual && (
        <section className={css.card}>
          <div className={css.cardTitle}>
            <span className={css.cardTitleLabel}>
              <Icon name="palette" size={14} />
              {t("overviewVisualSection")}
            </span>
          </div>
          {person.appearance && (
            <div className={css.proseSurface}>
              <small>{t("appearance")}</small>
              <p className={css.prose}>{person.appearance}</p>
            </div>
          )}
          {visualItems.length > 0 && (
            <div className={css.traitGrid}>
              {visualItems.map((key) => (
                <div key={key} className={css.traitBox}>
                  <small>{t(key)}</small>
                  <p>{p[key]}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {hasPsychology && (
        <section className={css.card}>
          <div className={css.cardTitle}>
            <span className={css.cardTitleLabel}>
              <Icon name="sparkles" size={14} />
              {t("psychology")}
            </span>
          </div>
          <div className={css.traitGrid}>
            {psychologyItems.map((key) => (
              <div key={key} className={css.traitBox}>
                <small>{t(key)}</small>
                <p>{p[key]}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {hasVoice && (
        <section className={css.card}>
          <div className={css.cardTitle}>
            <span className={css.cardTitleLabel}>
              <Icon name="mic" size={14} />
              {t("overviewVoiceSection")}
            </span>
          </div>
          <div className={css.traitGrid}>
            {p.speech && (
              <div className={css.traitBox}>
                <small>{t("speech")}</small>
                <p>{p.speech}</p>
              </div>
            )}
            {p.voiceDirection && (
              <div className={css.traitBox}>
                <small>{t("voiceDirection")}</small>
                <p>{p.voiceDirection}</p>
              </div>
            )}
          </div>
        </section>
      )}

      {refIds.length > 0 && (
        <section className={css.card}>
          <div className={css.cardTitle}>
            <span className={css.cardTitleLabel}>
              <Icon name="image" size={14} />
              {c("image")}
            </span>
          </div>
          <ReferenceImageStrip ids={refIds} images={images ? toGalleryOptions(images) : undefined} />
        </section>
      )}
    </div>
  );
}

export function CharacterRelationshipsTab({
  person,
  latest,
  relationships,
  path,
  onSelectCharacter,
}: {
  person: Person;
  latest: Person[];
  relationships: RelationshipItem[];
  path: string;
  onSelectCharacter: (id: string) => void;
}) {
  const t = useTranslations("production");
  const rt = useTranslations("relationships");

  const hasOtherCharacters = latest.some((row) => row.id !== person.id);

  if (!relationships.length) {
    return (
      <CharacterEmptyState
        icon="network"
        title={rt("noRelationships")}
        body={hasOtherCharacters ? t("relationshipsEmptyBody") : t("relationshipsNeedMoreBody")}
        actions={hasOtherCharacters ? (
          <Link href={`${path}/relationships?character=${encodeURIComponent(person.id)}`} className={prodCss.btn}>
            <Icon name="network" size={14} />{rt("title")}
          </Link>
        ) : undefined}
      />
    );
  }

  function node(row: Person) {
    return (
      <button
        type="button"
        className={prodCss.tile}
        onClick={() => onSelectCharacter(row.id)}
        aria-current={row.id === person.id || undefined}
      >
        <span className={prodCss.avatar}>
          <Still id={row.imageId} alt="" icon="user" />
        </span>
        {row.name}
      </button>
    );
  }

  const builtinCats = new Set<string>(relationshipCategories);
  const builtinStatuses = new Set<string>(relationshipStatuses);

  return (
    <div className={prodCss.stack}>
      <div className={`${prodCss.diagram} ${prodCss.stack}`}>
        {relationships.map((rel) => {
          const source = latest.find((row) => row.id === rel.sourceCharacterId);
          const target = latest.find((row) => row.id === rel.targetCharacterId);
          if (!source || !target) return null;
          const palette = getRelationshipCategoryPalette(rel.category);
          const catLabel = builtinCats.has(rel.category)
            ? rt(`categories.${rel.category}` as Parameters<typeof rt>[0])
            : rel.category;
          const statusLabel = builtinStatuses.has(rel.status)
            ? rt(`statuses.${rel.status}` as Parameters<typeof rt>[0])
            : rel.status;

          return (
            <div key={rel.id} className={prodCss.tight}>
              <div className={prodCss.edge}>
                {node(source)}
                <span style={{ borderColor: palette.stroke, color: palette.text }}>
                  {rel.label} {rel.direction === "mutual" ? "↔" : "→"}
                  {rel.reverseLabel ? ` ${rel.reverseLabel}` : ""}
                </span>
                {node(target)}
              </div>
              <small style={{ color: palette.text }}>
                {catLabel} · {statusLabel}
              </small>
              {rel.description && <p className={prodCss.text}>{rel.description}</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CharacterStatesTab({
  person,
  stories,
  path,
}: {
  person: Person;
  stories: Option[];
  path: string;
}) {
  const t = useTranslations("production");
  const pt = useTranslations("persona");
  const states = person.profile?.states ?? [];
  const arcs = person.persona?.arcs ?? [];

  const storyOrder = new Map(stories.map((item, idx) => [item.value, idx]));
  const storyLabel = (storyId: string) => stories.find((item) => item.value === storyId)?.label ?? storyId;

  const stateByStory = new Map(states.map((row) => [row.storyId, row]));
  const arcByStory = new Map(arcs.map((row) => [row.storyId, row]));
  const storyIds = Array.from(new Set([...states.map((s) => s.storyId), ...arcs.map((a) => a.storyId)]))
    .sort((a, b) => (storyOrder.get(a) ?? 999) - (storyOrder.get(b) ?? 999));

  if (!storyIds.length) {
    if (!stories.length) {
      return (
        <CharacterEmptyState
          icon="film"
          title={t("statesNoStoryTitle")}
          body={t("statesNoStoryBody")}
        />
      );
    }

    return (
      <CharacterEmptyState
        icon="history"
        title={t("statesEmptyTitle")}
        body={t("statesEmptyBody")}
      />
    );
  }

  return (
    <div className={css.panelStack}>
      <div className={css.sectionHeader}>
        <div className={css.sectionHeaderMeta}>
          <div className={css.sectionHeaderTitle}>
            <h3>{t("states")}</h3>
          </div>
          <small>{t("statesSubtitle")}</small>
        </div>
        <span className={css.countPill}>
          {storyIds.length} {t("episode")}
        </span>
      </div>

      <div className={css.stateList}>
        {storyIds.map((storyId, index) => {
          const state = stateByStory.get(storyId);
          const arc = arcByStory.get(storyId);
          const filledStateKeys = state ? stateKeys.filter((key) => Boolean(state[key])) : [];
          const arcSteps = arc
            ? ([
                { key: "startingState", label: pt("startingState"), value: arc.startingState },
                { key: "turningPoint", label: pt("turningPoint"), value: arc.turningPoint },
                { key: "endingState", label: pt("endingState"), value: arc.endingState },
              ] as const).filter((step) => Boolean(step.value))
            : [];

          return (
            <div key={storyId} className={css.stateRow}>
              <div className={css.stateRail} aria-hidden="true">
                <span className={css.stateNode}>{String(index + 1).padStart(2, "0")}</span>
                {index < storyIds.length - 1 && <span className={css.stateLine} />}
              </div>

              <section className={css.stateCard}>
                <div className={css.stateHeader}>
                  <Link className={css.stateEpisodeLink} href={`${path}/stories/${storyId}`}>
                    <Icon name="film" size={16} />
                    <span>{storyLabel(storyId)}</span>
                  </Link>
                  <Icon name="arrowRight" size={15} className={css.stateHeaderArrow} />
                </div>

                {arcSteps.length > 0 && (
                  <div className={css.stateSection}>
                    <span className={css.stateSectionLabel}>
                      <Icon name="compass" size={13} />
                      {t("statesArcSection")}
                    </span>
                    <div className={css.arcStepsGrid}>
                      {arcSteps.map((step, stepIndex) => (
                        <div key={step.key} className={css.arcStepCard}>
                          <span className={css.arcStepHead}>
                            <span className={css.arcStepIndex}>{stepIndex + 1}</span>
                            <span>{step.label}</span>
                          </span>
                          <p>{step.value}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {filledStateKeys.length > 0 && (
                  <div className={css.stateSection}>
                    <span className={css.stateSectionLabel}>
                      <Icon name="history" size={13} />
                      {t("statesContinuitySection")}
                    </span>
                    <div className={css.stateGrid}>
                      {filledStateKeys.map((key) => (
                        <div key={key} className={css.traitBox}>
                          <span className={css.stateTraitHead}>
                            <Icon name={stateKeyIcons[key]} size={13} />
                            <span>{t(key)}</span>
                          </span>
                          <p>{state?.[key]}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CharacterUsageTab({
  usage,
  path,
  characterId,
  versionId,
  connections,
}: {
  usage: Usage;
  path: string;
  characterId: string;
  versionId: string;
  connections?: EntityConnections;
}) {
  const t = useTranslations("production");

  return (
    <div className={css.panelStack}>
      <EntityConnectionsPanel
        connections={connections}
        aiStudioHref={`${path}/ai?tab=image&character=${encodeURIComponent(characterId)}&characterVersion=${encodeURIComponent(versionId)}`}
      />
      {!usage.length ? (
        <CharacterEmptyState
          icon="link"
          title={t("usageEmptyTitle")}
          body={t("usageEmptyBody")}
        />
      ) : (
        <div className={css.usageList}>
          {usage.map((row) => (
            <Link
              key={row.shotId ?? row.sceneId}
              className={css.usageCard}
              prefetch={false}
              href={`${path}/stories/${row.storyId}?scene=${row.sceneId}${row.shotId ? `&shot=${row.shotId}` : ""}`}
            >
              <span className={css.usageBody}>
                <span className={css.usageHead}>
                  <Icon name="storyboard" size={16} />
                  <strong className={css.usageTitle}>{row.shot ?? row.scene}</strong>
                </span>
                <small className={css.usageMeta}>
                  {row.story} · {row.scene}
                </small>
              </span>
              <span className={css.usageArrow}>
                <Icon name="arrowRight" size={16} />
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
