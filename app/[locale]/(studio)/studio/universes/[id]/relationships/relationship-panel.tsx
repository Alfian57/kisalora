"use client";

import Link from "next/link";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { hasPersonaDetails, resolveEffectiveSpectrum } from "@/modules/story/persona";
import {
  getRelationshipCategoryPalette,
  relationshipCategories,
  relationshipStatuses,
  type GraphCharacterNode,
  type RelationshipItem,
} from "@/modules/story/relationship-contracts";
import type { EntityConnections } from "@/modules/universe/connections";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { Still, type Option } from "../creative-ui";
import { EntityConnectionsPanel } from "../entity-connections-panel";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { RelationshipInlineEditor } from "./relationship-inline-editor";
import cardCss from "../studio-cards.module.css";
import css from "./relationships.module.css";

type Selection =
  | { kind: "none" }
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string };

type PanelProps = {
  universeId: string;
  path: string;
  editable: boolean;
  creativeConfig: NormalizedCreativeConfig;
  connectionsByCharacter: Record<string, EntityConnections>;
  characters: GraphCharacterNode[];
  relationships: RelationshipItem[];
  filteredRelationships: RelationshipItem[];
  stories: Option[];
  selection: Selection;
  onSelectEdge: (id: string) => void;
  onSelectNode: (id: string) => void;
  onEdgeUpdated: (edge: RelationshipItem) => void;
  onDeleteEdge: (edge: RelationshipItem) => void;
};

const builtinCatSet = new Set<string>(relationshipCategories);
const builtinStatusSet = new Set<string>(relationshipStatuses);

export function RelationshipPanel({
  universeId, path, editable, creativeConfig, connectionsByCharacter,
  characters, relationships, filteredRelationships, stories, selection,
  onSelectEdge, onSelectNode, onEdgeUpdated, onDeleteEdge,
}: PanelProps) {
  const t = useTranslations("relationships");
  const pt = useTranslations("persona");
  const prod = useTranslations("production");
  const locale = useLocale();
  const [editingEdge, setEditingEdge] = useState(false);

  const catLabel = (cat: string) => {
    const custom = creativeConfig.relationshipCategories.find((item) => item.slug === cat);
    if (custom) return custom.label;
    return builtinCatSet.has(cat) ? t(`categories.${cat as (typeof relationshipCategories)[number]}`) : cat;
  };
  const statusLabel = (st: string) => (builtinStatusSet.has(st) ? t(`statuses.${st as (typeof relationshipStatuses)[number]}`) : st);

  const selectedEdgeId = selection.kind === "edge" ? selection.id : null;
  const [prevSelectedEdgeId, setPrevSelectedEdgeId] = useState<string | null>(selectedEdgeId);
  if (selectedEdgeId !== prevSelectedEdgeId) {
    setPrevSelectedEdgeId(selectedEdgeId);
    setEditingEdge(false);
  }

  const charMap = new Map(characters.map((ch) => [ch.id, ch]));
  const storyLabel = (storyId: string) => stories.find((st) => st.value === storyId)?.label ?? storyId;

  if (selection.kind === "edge") {
    const edge = relationships.find((item) => item.id === selection.id);
    if (edge) {
      const source = charMap.get(edge.sourceCharacterId);
      const target = charMap.get(edge.targetCharacterId);
      const palette = getRelationshipCategoryPalette(edge.category);
      return (
        <aside className={css.panel}>
          <div className={css.panelHeader}>
            <div className={cardCss.cardHead}>
              <h2 style={{ margin: 0 }}>{edge.label}</h2>
              {editable && (
                <div style={{ display: "flex", gap: 6 }}>
                  <Tooltip content={editingEdge ? prod("close") : t("edit")}>
                    <button
                      type="button"
                      className={cardCss.iconEditBtn}
                      data-active={editingEdge || undefined}
                      aria-label={editingEdge ? prod("close") : t("edit")}
                      onClick={() => setEditingEdge((v) => !v)}
                    >
                      <Icon name={editingEdge ? "close" : "edit"} size={14} />
                    </button>
                  </Tooltip>
                  <Tooltip content={t("delete")}>
                    <button
                      type="button"
                      className={cardCss.iconEditBtn}
                      aria-label={t("delete")}
                      onClick={() => onDeleteEdge(edge)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </Tooltip>
                </div>
              )}
            </div>
            <small style={{ color: palette.text, fontWeight: 600 }}>
              {catLabel(edge.category)} · {statusLabel(edge.status)} · {t(`directions.${edge.direction}`)}
            </small>
            {edge.reverseLabel && !editingEdge && (
              <small style={{ color: "var(--studio-muted)" }}>
                {t("reverseLabel")}: <strong style={{ color: "var(--studio-text)" }}>{edge.reverseLabel}</strong>
              </small>
            )}
          </div>

          <div className={css.pairBanner}>
            {source && (
              <button type="button" className={css.btn} onClick={() => onSelectNode(source.id)}>
                {source.name}
              </button>
            )}
            <span className={css.pairArrow} style={{ color: palette.text }}>{edge.direction === "mutual" ? "↕" : "↓"}</span>
            {target && (
              <button type="button" className={css.btn} onClick={() => onSelectNode(target.id)}>
                {target.name}
              </button>
            )}
          </div>

          {editingEdge && editable ? (
            <RelationshipInlineEditor
              key={`${edge.id}-${edge.revision}`}
              universeId={universeId}
              creativeConfig={creativeConfig}
              edge={edge}
              onCancel={() => setEditingEdge(false)}
              onSaved={(updated) => {
                setEditingEdge(false);
                onEdgeUpdated(updated);
              }}
            />
          ) : (
            <>
              <div className={cardCss.traitBox}>
                <small>{t("strength")}</small>
                <div className={css.chipRow}>
                  <span className={css.strengthBar} aria-label={t(`strengthLevels.${edge.strength as 1 | 2 | 3 | 4 | 5}`)}>
                    {[1, 2, 3, 4, 5].map((pip) => (
                      <span key={pip} className={css.strengthPip} data-filled={pip <= edge.strength || undefined} />
                    ))}
                  </span>
                  <small style={{ color: "var(--studio-muted)" }}>
                    {t(`strengthLevels.${edge.strength as 1 | 2 | 3 | 4 | 5}`)}
                  </small>
                </div>
              </div>

              {edge.description && (
                <div className={cardCss.traitBox}>
                  <small>{t("description")}</small>
                  <p>{edge.description}</p>
                </div>
              )}

              {edge.storyLinks.length > 0 && (
                <div className={css.sectionBlock}>
                  <span className={css.sectionLabel}>{t("storyLinks")}</span>
                  {edge.storyLinks.map((link, idx) => (
                    <div key={`${link.storyId}-${idx}`} className={css.momentCard}>
                      <Link className={css.momentLink} href={`${path}/stories/${link.storyId}`}>
                        {storyLabel(link.storyId)}
                      </Link>
                      <p className={css.storyText} style={{ fontSize: 12.5 }}>{link.moment}</p>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </aside>
      );
    }
  }

  if (selection.kind === "node") {
    const node = charMap.get(selection.id);
    if (node) {
      const nodeEdges = relationships.filter(
        (rel) => rel.sourceCharacterId === node.id || rel.targetCharacterId === node.id,
      );
      const hasPersona = hasPersonaDetails(node.persona);
      return (
        <aside className={css.panel}>
          <div className={css.panelHeader}>
            <div className={css.chipRow}>
              <span className={`${css.nodeAvatar} ${css.nodeAvatarPanel}`} data-empty={!node.imageId || undefined}>
                <Still id={node.imageId} alt={node.name} icon="user" size={20} />
              </span>
              <div className={css.nodeMeta}>
                <h2>{node.name}</h2>
                <span className={css.nodeSub}>{node.persona.archetype || node.role || node.identity}</span>
              </div>
            </div>
          </div>

          {node.persona.motto && <blockquote className={css.mottoQuote}>“{node.persona.motto}”</blockquote>}

          {hasPersona ? (
            <>
              {node.persona.summary && (
                <div className={cardCss.traitBox}>
                  <small>{pt("summary")}</small>
                  <p>{node.persona.summary}</p>
                </div>
              )}

              <div className={cardCss.traitBox}>
                <small>{pt("spectrumSection")}</small>
                <div className={css.miniSpectrum}>
                  {resolveEffectiveSpectrum(node.persona, creativeConfig.personaSpectrumAxes, locale).map((axis) => (
                    <div key={axis.id} className={css.miniAxis}>
                      <div className={css.miniAxisLabels}>
                        <span>{axis.leftLabel}</span>
                        <span>{axis.rightLabel}</span>
                      </div>
                      <div className={css.miniTrack}>
                        <span className={css.miniThumb} style={{ left: `${axis.value}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {node.persona.motivations && (
                <div className={cardCss.traitBox}>
                  <small>{pt("motivations")}</small>
                  <p>{node.persona.motivations}</p>
                </div>
              )}

              {node.persona.greatestSecret && (
                <div className={cardCss.secretBox}>
                  <small>{pt("greatestSecret")}</small>
                  <p>{node.persona.greatestSecret}</p>
                </div>
              )}
            </>
          ) : (
            <StudioHubEmpty embedded headingLevel={3} icon="persona" title={pt("previewEmpty")} />
          )}

          <div className={css.chipRow}>
            <Link className={css.btn} href={`${path}/characters?character=${encodeURIComponent(node.id)}`}>
              <Icon name="user" size={13} />{node.name}
            </Link>
          </div>

          <EntityConnectionsPanel
            connections={connectionsByCharacter[node.id]}
            aiStudioHref={`${path}/ai?tab=image&character=${encodeURIComponent(node.id)}`}
          />

          <div className={css.sectionBlock}>
            <span className={css.sectionLabel}>{t("characterBonds")} ({nodeEdges.length})</span>
            {nodeEdges.length > 0 ? (
              <div className={css.bondList}>
                {nodeEdges.map((edge) => {
                  const isSource = edge.sourceCharacterId === node.id;
                  const other = charMap.get(isSource ? edge.targetCharacterId : edge.sourceCharacterId);
                  const palette = getRelationshipCategoryPalette(edge.category);
                  return (
                    <button key={edge.id} type="button" className={css.bondRow} onClick={() => onSelectEdge(edge.id)}>
                      <div className={css.bondRowTop}>
                        <strong>{isSource ? edge.label : (edge.reverseLabel || edge.label)}</strong>
                        <small style={{ color: palette.text, fontWeight: 600 }}>
                          {catLabel(edge.category)}
                        </small>
                      </div>
                      <span className={css.bondRowSub}>
                        {isSource ? "→" : "←"} {other?.name ?? "?"}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <StudioHubEmpty embedded headingLevel={3} icon="network" title={t("noCharacterBonds")} />
            )}
          </div>
        </aside>
      );
    }
  }

  return (
    <aside className={css.panel}>
      <div className={css.panelHeader}>
        <h2>{t("overviewHeading")}</h2>
        <small style={{ color: "var(--studio-muted)" }}>
          {t("statsCharacters", { count: characters.length })} · {t("statsLinks", { count: relationships.length })}
        </small>
        <p className={css.bondRowSub}>{t("dragHint")}</p>
      </div>

      <div className={css.sectionBlock}>
        <span className={css.sectionLabel}>{t("allBonds")} ({filteredRelationships.length})</span>
        {filteredRelationships.length > 0 ? (
          <div className={css.bondList}>
            {filteredRelationships.map((edge) => {
              const source = charMap.get(edge.sourceCharacterId);
              const target = charMap.get(edge.targetCharacterId);
              const palette = getRelationshipCategoryPalette(edge.category);
              return (
                <button key={edge.id} type="button" className={css.bondRow} onClick={() => onSelectEdge(edge.id)}>
                  <div className={css.bondRowTop}>
                    <strong>{edge.label}</strong>
                    <small style={{ color: palette.text, fontWeight: 600 }}>
                      {catLabel(edge.category)}
                    </small>
                  </div>
                  <span className={css.bondRowSub}>
                    {source?.name ?? "?"} {edge.direction === "mutual" ? "↔" : "→"} {target?.name ?? "?"}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <StudioHubEmpty
            embedded
            headingLevel={3}
            icon="network"
            title={relationships.length ? t("noMatches") : t("noRelationships")}
            description={relationships.length ? undefined : t("noRelationshipsHint")}
          />
        )}
      </div>
    </aside>
  );
}
