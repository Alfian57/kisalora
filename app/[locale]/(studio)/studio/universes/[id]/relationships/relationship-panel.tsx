"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { hasPersonaDetails, spectrumAxes } from "@/modules/story/persona";
import {
  categoryPalette,
  type GraphCharacterNode,
  type RelationshipItem,
} from "@/modules/story/relationship-contracts";
import { Still, type Option } from "../creative-ui";
import css from "./relationships.module.css";

type Selection =
  | { kind: "none" }
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string };

type PanelProps = {
  path: string;
  editable: boolean;
  characters: GraphCharacterNode[];
  relationships: RelationshipItem[];
  filteredRelationships: RelationshipItem[];
  stories: Option[];
  selection: Selection;
  onSelectEdge: (id: string) => void;
  onSelectNode: (id: string) => void;
  onEditEdge: (edge: RelationshipItem) => void;
  onDeleteEdge: (edge: RelationshipItem) => void;
  onAddFromNode: (characterId: string) => void;
};

export function RelationshipPanel({
  path, editable, characters, relationships, filteredRelationships, stories, selection,
  onSelectEdge, onSelectNode, onEditEdge, onDeleteEdge, onAddFromNode,
}: PanelProps) {
  const t = useTranslations("relationships");
  const pt = useTranslations("persona");
  const charMap = new Map(characters.map((ch) => [ch.id, ch]));
  const storyLabel = (storyId: string) => stories.find((st) => st.value === storyId)?.label ?? storyId;

  if (selection.kind === "edge") {
    const edge = relationships.find((item) => item.id === selection.id);
    if (edge) {
      const source = charMap.get(edge.sourceCharacterId);
      const target = charMap.get(edge.targetCharacterId);
      const palette = categoryPalette[edge.category];
      return (
        <aside className={css.panel}>
          <div className={css.panelHeader}>
            <div className={css.chipRow}>
              <span className={css.badge} style={{ borderColor: palette.stroke, background: palette.bg, color: palette.text }}>
                <span className={css.edgeDot} style={{ background: palette.stroke }} />
                {t(`categories.${edge.category}`)}
              </span>
              <span className={css.badge}>{t(`statuses.${edge.status}`)}</span>
              <span className={css.badge}>{t(`directions.${edge.direction}`)}</span>
            </div>
            <h2>{edge.label}</h2>
            {edge.reverseLabel && (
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
            <span style={{ color: palette.text }}>{edge.direction === "mutual" ? "↔" : "→"}</span>
            {target && (
              <button type="button" className={css.btn} onClick={() => onSelectNode(target.id)}>
                {target.name}
              </button>
            )}
          </div>

          <div className={css.sectionBlock}>
            <span className={css.sectionLabel}>{t("strength")}</span>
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
            <div className={css.sectionBlock}>
              <span className={css.sectionLabel}>{t("description")}</span>
              <p className={css.storyText}>{edge.description}</p>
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

          {editable && (
            <div className={css.panelActions}>
              <button type="button" className={css.primaryBtn} onClick={() => onEditEdge(edge)}>
                <Icon name="edit" size={14} />{t("edit")}
              </button>
              <button type="button" className={css.dangerBtn} onClick={() => onDeleteEdge(edge)}>
                <Icon name="trash" size={14} />{t("delete")}
              </button>
            </div>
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
              <span className={css.nodeAvatar} style={{ width: 46, height: 46 }}>
                <Still id={node.imageId} alt={node.name} icon="user" />
              </span>
              <div className={css.nodeMeta}>
                <h2>{node.name}</h2>
                <span className={css.nodeSub}>{node.persona.archetype || node.role || node.identity}</span>
              </div>
            </div>
            <div className={css.panelActions} style={{ marginTop: 6 }}>
              <Link className={css.primaryBtn} href={`${path}/characters?character=${node.id}&tab=persona`}>
                <Icon name="sparkles" size={14} />{t("openPersona")}
              </Link>
              <Link className={css.btn} href={`${path}/characters?character=${node.id}`}>
                <Icon name="user" size={14} />{t("openCharacter")}
              </Link>
            </div>
          </div>

          {node.persona.motto && <blockquote className={css.mottoQuote}>“{node.persona.motto}”</blockquote>}

          {hasPersona ? (
            <>
              {node.persona.summary && (
                <div className={css.sectionBlock}>
                  <span className={css.sectionLabel}>{pt("summary")}</span>
                  <p className={css.storyText}>{node.persona.summary}</p>
                </div>
              )}

              <div className={css.sectionBlock}>
                <span className={css.sectionLabel}>{pt("spectrumSection")}</span>
                <div className={css.miniSpectrum}>
                  {spectrumAxes.map((axis) => (
                    <div key={axis} className={css.miniAxis}>
                      <div className={css.miniAxisLabels}>
                        <span>{pt(`axes.${axis}.left`)}</span>
                        <span>{pt(`axes.${axis}.right`)}</span>
                      </div>
                      <div className={css.miniTrack}>
                        <span className={css.miniThumb} style={{ left: `${node.persona.spectrum[axis]}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {node.persona.motivations && (
                <div className={css.sectionBlock}>
                  <span className={css.sectionLabel}>{pt("motivations")}</span>
                  <p className={css.storyText}>{node.persona.motivations}</p>
                </div>
              )}

              {node.persona.greatestSecret && (
                <div className={css.sectionBlock}>
                  <span className={css.sectionLabel}>{pt("greatestSecret")}</span>
                  <p className={css.storyText}>{node.persona.greatestSecret}</p>
                </div>
              )}
            </>
          ) : (
            <p className={css.bondRowSub}>{pt("previewEmpty")}</p>
          )}

          <div className={css.sectionBlock}>
            <div className={css.bondRowTop}>
              <span className={css.sectionLabel}>{t("characterBonds")} ({nodeEdges.length})</span>
              {editable && characters.length >= 2 && (
                <button type="button" className={css.btn} onClick={() => onAddFromNode(node.id)}>
                  <Icon name="plus" size={13} />{t("add")}
                </button>
              )}
            </div>
            {nodeEdges.length > 0 ? (
              <div className={css.bondList}>
                {nodeEdges.map((edge) => {
                  const isSource = edge.sourceCharacterId === node.id;
                  const other = charMap.get(isSource ? edge.targetCharacterId : edge.sourceCharacterId);
                  const palette = categoryPalette[edge.category];
                  return (
                    <button key={edge.id} type="button" className={css.bondRow} onClick={() => onSelectEdge(edge.id)}>
                      <div className={css.bondRowTop}>
                        <strong>{isSource ? edge.label : (edge.reverseLabel || edge.label)}</strong>
                        <span className={css.badge} style={{ borderColor: palette.stroke, color: palette.text, background: palette.bg }}>
                          {t(`categories.${edge.category}`)}
                        </span>
                      </div>
                      <span className={css.bondRowSub}>
                        {isSource ? "→" : "←"} {other?.name ?? "?"}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className={css.bondRowSub}>{t("noCharacterBonds")}</p>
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
        <div className={css.chipRow}>
          <span className={css.badge}>{t("statsCharacters", { count: characters.length })}</span>
          <span className={css.badge}>{t("statsLinks", { count: relationships.length })}</span>
        </div>
        <p className={css.bondRowSub}>{t("dragHint")}</p>
      </div>

      <div className={css.sectionBlock}>
        <span className={css.sectionLabel}>{t("allBonds")} ({filteredRelationships.length})</span>
        {filteredRelationships.length > 0 ? (
          <div className={css.bondList}>
            {filteredRelationships.map((edge) => {
              const source = charMap.get(edge.sourceCharacterId);
              const target = charMap.get(edge.targetCharacterId);
              const palette = categoryPalette[edge.category];
              return (
                <button key={edge.id} type="button" className={css.bondRow} onClick={() => onSelectEdge(edge.id)}>
                  <div className={css.bondRowTop}>
                    <strong>{edge.label}</strong>
                    <span className={css.badge} style={{ borderColor: palette.stroke, color: palette.text, background: palette.bg }}>
                      {t(`categories.${edge.category}`)}
                    </span>
                  </div>
                  <span className={css.bondRowSub}>
                    {source?.name ?? "?"} {edge.direction === "mutual" ? "↔" : "→"} {target?.name ?? "?"}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className={css.bondRowSub}>
            {relationships.length ? t("noMatches") : t("noRelationshipsHint")}
          </p>
        )}
      </div>
    </aside>
  );
}
