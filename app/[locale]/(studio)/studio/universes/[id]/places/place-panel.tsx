"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import {
  placeCategoryPalette,
  type LocationConnectionItem,
  type PlaceNodeItem,
} from "@/modules/world/place-contracts";
import { Still, type Option } from "../creative-ui";
import css from "../relationships/relationships.module.css";
import placeCss from "./places.module.css";

type Selection =
  | { kind: "none" }
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string };

type PanelProps = {
  path: string;
  editable: boolean;
  places: PlaceNodeItem[];
  connections: LocationConnectionItem[];
  filteredConnections: LocationConnectionItem[];
  characters: Option[];
  stories: Option[];
  selection: Selection;
  onSelectEdge: (id: string) => void;
  onSelectNode: (id: string) => void;
  onEditPlace: (place: PlaceNodeItem) => void;
  onEditConnection: (conn: LocationConnectionItem) => void;
  onDeleteConnection: (conn: LocationConnectionItem) => void;
  onConnectFromPlace: (locationId: string) => void;
};

export function PlacePanel({
  path, editable, places, connections, filteredConnections, characters, stories, selection,
  onSelectEdge, onSelectNode, onEditPlace, onEditConnection, onDeleteConnection, onConnectFromPlace,
}: PanelProps) {
  const t = useTranslations("places");
  const placeMap = new Map(places.map((pl) => [pl.id, pl]));
  const charLabel = (id: string) => characters.find((ch) => ch.value === id)?.label;
  const storyLabel = (id: string) => stories.find((st) => st.value === id)?.label ?? id;

  if (selection.kind === "edge") {
    const edge = connections.find((item) => item.id === selection.id);
    if (edge) {
      const source = placeMap.get(edge.sourceLocationId);
      const target = placeMap.get(edge.targetLocationId);
      const palette = placeCategoryPalette[edge.category];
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
            {source && <button type="button" className={css.btn} onClick={() => onSelectNode(source.id)}>{source.name}</button>}
            <span style={{ color: palette.text }}>{edge.direction === "mutual" ? "↔" : "→"}</span>
            {target && <button type="button" className={css.btn} onClick={() => onSelectNode(target.id)}>{target.name}</button>}
          </div>

          {edge.travelTime && (
            <div className={css.sectionBlock}>
              <span className={css.sectionLabel}>{t("travelTime")}</span>
              <span className={css.badge}><Icon name="clock" size={13} />{edge.travelTime}</span>
            </div>
          )}

          {edge.description && (
            <div className={css.sectionBlock}>
              <span className={css.sectionLabel}>{t("connectionDescription")}</span>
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
              <button type="button" className={css.primaryBtn} onClick={() => onEditConnection(edge)}>
                <Icon name="edit" size={14} />{t("editConnection")}
              </button>
              <button type="button" className={css.dangerBtn} onClick={() => onDeleteConnection(edge)}>
                <Icon name="trash" size={14} />{t("deleteConnection")}
              </button>
            </div>
          )}
        </aside>
      );
    }
  }

  if (selection.kind === "node") {
    const node = placeMap.get(selection.id);
    if (node) {
      const profile = node.placeProfile;
      const nodeEdges = connections.filter(
        (conn) => conn.sourceLocationId === node.id || conn.targetLocationId === node.id,
      );
      return (
        <aside className={css.panel}>
          <div className={css.panelHeader}>
            <div className={css.chipRow}>
              <span className={css.nodeAvatar} style={{ width: 46, height: 46 }}>
                <Still id={node.imageId} alt={node.name} icon="mapPin" />
              </span>
              <div className={css.nodeMeta}>
                <h2>{node.name}</h2>
                <span className={css.nodeSub}>{t(`types.${profile.placeType}`)}</span>
              </div>
            </div>
            <div className={css.panelActions} style={{ marginTop: 6 }}>
              {editable && (
                <button type="button" className={css.primaryBtn} onClick={() => onEditPlace(node)}>
                  <Icon name="edit" size={14} />{t("editPlace")}
                </button>
              )}
              <Link className={css.btn} href={`${path}/world?location=${node.id}`}>
                <Icon name="globe" size={14} />{t("openWorld")}
              </Link>
            </div>
          </div>

          {profile.tags.length > 0 && (
            <div className={placeCss.tagWrap}>
              {profile.tags.map((item) => <span key={item} className={placeCss.tagChip}>{item}</span>)}
            </div>
          )}

          {(profile.summary || node.description) && (
            <div className={css.sectionBlock}>
              <span className={css.sectionLabel}>{t("summary")}</span>
              <p className={css.storyText}>{profile.summary || node.description}</p>
            </div>
          )}

          {profile.atmosphere && (
            <div className={css.sectionBlock}>
              <span className={css.sectionLabel}>{t("atmosphere")}</span>
              <p className={css.storyText}>{profile.atmosphere}</p>
            </div>
          )}

          {profile.architecture && (
            <div className={css.sectionBlock}>
              <span className={css.sectionLabel}>{t("architecture")}</span>
              <p className={css.storyText}>{profile.architecture}</p>
            </div>
          )}

          {profile.history && (
            <div className={css.sectionBlock}>
              <span className={css.sectionLabel}>{t("history")}</span>
              <p className={css.storyText}>{profile.history}</p>
            </div>
          )}

          {profile.secrets && (
            <div className={placeCss.secretCard}>
              <span>{t("secrets")}</span>
              <p className={css.storyText}>{profile.secrets}</p>
            </div>
          )}

          {profile.linkedCharacterIds.length > 0 && (
            <div className={css.sectionBlock}>
              <span className={css.sectionLabel}>{t("linkedCharacters")}</span>
              <div className={css.chipRow}>
                {profile.linkedCharacterIds.map((chId) => {
                  const label = charLabel(chId);
                  return label ? (
                    <Link key={chId} className={css.btn} href={`${path}/characters?character=${chId}`}>
                      <Icon name="user" size={13} />{label}
                    </Link>
                  ) : null;
                })}
              </div>
            </div>
          )}

          {profile.linkedStoryIds.length > 0 && (
            <div className={css.sectionBlock}>
              <span className={css.sectionLabel}>{t("linkedStories")}</span>
              <div className={css.chipRow}>
                {profile.linkedStoryIds.map((stId) => (
                  <Link key={stId} className={css.btn} href={`${path}/stories/${stId}`}>
                    <Icon name="film" size={13} />{storyLabel(stId)}
                  </Link>
                ))}
              </div>
            </div>
          )}

          <div className={css.sectionBlock}>
            <div className={css.bondRowTop}>
              <span className={css.sectionLabel}>{t("placeConnections")} ({nodeEdges.length})</span>
              {editable && places.length >= 2 && (
                <button type="button" className={css.btn} onClick={() => onConnectFromPlace(node.id)}>
                  <Icon name="plus" size={13} />{t("addConnection")}
                </button>
              )}
            </div>
            {nodeEdges.length > 0 ? (
              <div className={css.bondList}>
                {nodeEdges.map((conn) => {
                  const isSource = conn.sourceLocationId === node.id;
                  const other = placeMap.get(isSource ? conn.targetLocationId : conn.sourceLocationId);
                  const palette = placeCategoryPalette[conn.category];
                  return (
                    <button key={conn.id} type="button" className={css.bondRow} onClick={() => onSelectEdge(conn.id)}>
                      <div className={css.bondRowTop}>
                        <strong>{isSource ? conn.label : (conn.reverseLabel || conn.label)}</strong>
                        <span className={css.badge} style={{ borderColor: palette.stroke, color: palette.text, background: palette.bg }}>
                          {t(`categories.${conn.category}`)}
                        </span>
                      </div>
                      <span className={css.bondRowSub}>
                        {isSource ? "→" : "←"} {other?.name ?? "?"}{conn.travelTime ? ` · ${conn.travelTime}` : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : <p className={css.bondRowSub}>{t("noPlaceConnections")}</p>}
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
          <span className={css.badge}>{t("statsPlaces", { count: places.length })}</span>
          <span className={css.badge}>{t("statsConnections", { count: connections.length })}</span>
        </div>
        <p className={css.bondRowSub}>{t("dragHint")}</p>
      </div>

      <div className={css.sectionBlock}>
        <span className={css.sectionLabel}>{t("allConnections")} ({filteredConnections.length})</span>
        {filteredConnections.length > 0 ? (
          <div className={css.bondList}>
            {filteredConnections.map((conn) => {
              const source = placeMap.get(conn.sourceLocationId);
              const target = placeMap.get(conn.targetLocationId);
              const palette = placeCategoryPalette[conn.category];
              return (
                <button key={conn.id} type="button" className={css.bondRow} onClick={() => onSelectEdge(conn.id)}>
                  <div className={css.bondRowTop}>
                    <strong>{conn.label}</strong>
                    <span className={css.badge} style={{ borderColor: palette.stroke, color: palette.text, background: palette.bg }}>
                      {t(`categories.${conn.category}`)}
                    </span>
                  </div>
                  <span className={css.bondRowSub}>
                    {source?.name ?? "?"} {conn.direction === "mutual" ? "↔" : "→"} {target?.name ?? "?"}
                    {conn.travelTime ? ` · ${conn.travelTime}` : ""}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className={css.bondRowSub}>
            {connections.length ? t("noMatches") : (places.length < 2 ? t("needTwoPlaces") : t("noConnectionsHint"))}
          </p>
        )}
      </div>
    </aside>
  );
}
