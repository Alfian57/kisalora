"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import type { EntityHistoryEntry, LocationHistorySnapshot } from "@/modules/history/entity-history";
import {
  normalizePlaceProfile,
  placeCategoryPalette,
  type LocationConnectionItem,
  type PlaceNodeItem,
} from "@/modules/world/place-contracts";
import { Still, type Option } from "../creative-ui";
import { EntityHistoryPanel } from "../entity-history-panel";
import { HistoryPreviewBanner, StudioEmptyState } from "../studio-cards";
import { PlaceInlineEditor } from "./place-inline-editor";
import cardCss from "../studio-cards.module.css";
import personaCss from "../characters/persona.module.css";
import tabCss from "../characters/character-tabs.module.css";
import css from "../relationships/relationships.module.css";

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
  onPlaceUpdated: (place: PlaceNodeItem) => void;
  onRefresh: () => void;
  onEditConnection: (conn: LocationConnectionItem) => void;
  onDeleteConnection: (conn: LocationConnectionItem) => void;
  onConnectFromPlace: (locationId: string) => void;
};

export function PlacePanel({
  path, editable, places, connections, filteredConnections, characters, stories, selection,
  onSelectEdge, onSelectNode, onPlaceUpdated, onRefresh, onEditConnection, onDeleteConnection, onConnectFromPlace,
}: PanelProps) {
  const t = useTranslations("places");
  const pt = useTranslations("production");
  const [panelTab, setPanelTab] = useState<"detail" | "history">("detail");
  const [editingNode, setEditingNode] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<EntityHistoryEntry<LocationHistorySnapshot>[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [previewEntry, setPreviewEntry] = useState<EntityHistoryEntry<LocationHistorySnapshot> | null>(null);

  const selectedNodeId = selection.kind === "node" ? selection.id : null;
  const placeMap = new Map(places.map((pl) => [pl.id, pl]));
  const selectedNode = selectedNodeId ? placeMap.get(selectedNodeId) ?? null : null;
  const charLabel = (id: string) => characters.find((ch) => ch.value === id)?.label;
  const storyLabel = (id: string) => stories.find((st) => st.value === id)?.label ?? id;

  const loadHistory = useCallback(async () => {
    if (!selectedNodeId) {
      setHistoryEntries([]);
      return;
    }
    setHistoryLoading(true);
    try {
      const res = await fetch(`/api/v1/locations/${encodeURIComponent(selectedNodeId)}/history`, { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as { data?: EntityHistoryEntry<LocationHistorySnapshot>[] };
        setHistoryEntries(Array.isArray(json.data) ? json.data : []);
      }
    } catch {
      // Ignore transient errors
    } finally {
      setHistoryLoading(false);
    }
  }, [selectedNodeId]);

  useEffect(() => {
    setEditingNode(false);
    setPreviewEntry(null);
    setPanelTab("detail");
  }, [selectedNodeId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, selectedNode?.placeRevision]);

  if (selection.kind === "edge") {
    const edge = connections.find((item) => item.id === selection.id);
    if (edge) {
      const source = placeMap.get(edge.sourceLocationId);
      const target = placeMap.get(edge.targetLocationId);
      const palette = placeCategoryPalette[edge.category];
      return (
        <aside className={css.panel}>
          <div className={css.panelHeader}>
            <div className={cardCss.cardHead}>
              <h2 style={{ margin: 0 }}>{edge.label}</h2>
              {editable && (
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className={cardCss.iconEditBtn}
                    aria-label={t("editConnection")}
                    title={t("editConnection")}
                    onClick={() => onEditConnection(edge)}
                  >
                    <Icon name="edit" size={14} />
                  </button>
                  <button
                    type="button"
                    className={cardCss.iconEditBtn}
                    aria-label={t("deleteConnection")}
                    title={t("deleteConnection")}
                    onClick={() => onDeleteConnection(edge)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              )}
            </div>
            <small style={{ color: palette.text, fontWeight: 600 }}>
              {t(`categories.${edge.category}`)} · {t(`statuses.${edge.status}`)} · {t(`directions.${edge.direction}`)}
            </small>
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
            <div className={cardCss.traitBox}>
              <small>{t("travelTime")}</small>
              <p>{edge.travelTime}</p>
            </div>
          )}

          {edge.description && (
            <div className={cardCss.traitBox}>
              <small>{t("connectionDescription")}</small>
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
        </aside>
      );
    }
  }

  if (selection.kind === "node" && selectedNode) {
    const snap = previewEntry?.snapshot ?? null;
    const displayName = snap ? snap.name : selectedNode.name;
    const displayImage = snap ? snap.imageId : selectedNode.imageId;
    const displayDesc = snap ? snap.description : selectedNode.description;
    const profile = snap ? normalizePlaceProfile(snap.placeProfile) : selectedNode.placeProfile;
    const nodeEdges = connections.filter(
      (conn) => conn.sourceLocationId === selectedNode.id || conn.targetLocationId === selectedNode.id,
    );
    const canEdit = editable && !previewEntry;

    return (
      <aside className={css.panel}>
        <div className={css.panelHeader}>
          <div className={cardCss.cardHead}>
            <div className={css.chipRow}>
              <span className={css.nodeAvatar} style={{ width: 44, height: 44 }}>
                <Still id={displayImage} alt={displayName} icon="mapPin" />
              </span>
              <div className={css.nodeMeta}>
                <h2>{displayName}</h2>
                <span className={css.nodeSub}>{t(`types.${profile.placeType}`)}</span>
              </div>
            </div>
            {canEdit && panelTab === "detail" && (
              <button
                type="button"
                className={cardCss.iconEditBtn}
                data-active={editingNode || undefined}
                aria-label={editingNode ? pt("close") : t("editPlace")}
                title={editingNode ? pt("close") : t("editPlace")}
                onClick={() => setEditingNode((v) => !v)}
              >
                <Icon name={editingNode ? "close" : "edit"} size={14} />
              </button>
            )}
          </div>

          <div className={tabCss.tabBar} role="tablist" style={{ width: "100%", marginTop: 6 }}>
            <button
              type="button"
              role="tab"
              className={tabCss.tabBtn}
              style={{ flex: 1 }}
              aria-selected={panelTab === "detail"}
              onClick={() => setPanelTab("detail")}
            >
              <Icon name="mapPin" size={13} />
              <span>{pt("worldTabDetails")}</span>
            </button>
            <button
              type="button"
              role="tab"
              className={tabCss.tabBtn}
              style={{ flex: 1 }}
              aria-selected={panelTab === "history"}
              onClick={() => {
                setEditingNode(false);
                setPanelTab("history");
              }}
            >
              <Icon name="history" size={13} />
              <span>{pt("historyTab")}</span>
              <span className={tabCss.tabCount}>{historyEntries.length}</span>
            </button>
          </div>
        </div>

        {previewEntry && (
          <HistoryPreviewBanner
            versionNumber={previewEntry.versionNumber}
            subtitle={pt("historyPreviewReadOnly")}
            editable={editable}
            onExit={() => setPreviewEntry(null)}
          />
        )}

        {panelTab === "history" ? (
          <EntityHistoryPanel
            compact
            entries={historyEntries}
            loading={historyLoading}
            editable={editable}
            previewId={previewEntry?.id ?? null}
            restorePath={(historyId) => `/api/v1/locations/${encodeURIComponent(selectedNode.id)}/history/${encodeURIComponent(historyId)}/restore`}
            onSelectPreview={(entry) => {
              setPreviewEntry(entry);
              if (entry) setEditingNode(false);
            }}
            onRestored={async () => {
              await loadHistory();
              onRefresh();
            }}
          />
        ) : editingNode && canEdit ? (
          <PlaceInlineEditor
            key={`${selectedNode.id}-${selectedNode.placeRevision}`}
            place={selectedNode}
            characters={characters}
            stories={stories}
            onCancel={() => setEditingNode(false)}
            onSaved={(updated) => {
              setEditingNode(false);
              onPlaceUpdated(updated);
              void loadHistory();
            }}
          />
        ) : (
          <>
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

            {(profile.summary || displayDesc) && (
              <div className={cardCss.traitBox}>
                <small>{t("summary")}</small>
                <p>{profile.summary || displayDesc}</p>
              </div>
            )}

            {profile.atmosphere && (
              <div className={cardCss.traitBox}>
                <small>{t("atmosphere")}</small>
                <p>{profile.atmosphere}</p>
              </div>
            )}

            {profile.architecture && (
              <div className={cardCss.traitBox}>
                <small>{t("architecture")}</small>
                <p>{profile.architecture}</p>
              </div>
            )}

            {profile.history && (
              <div className={cardCss.traitBox}>
                <small>{t("history")}</small>
                <p>{profile.history}</p>
              </div>
            )}

            {profile.secrets && (
              <div className={cardCss.secretBox}>
                <small>{t("secrets")}</small>
                <p>{profile.secrets}</p>
              </div>
            )}

            {profile.linkedCharacterIds.length > 0 && (
              <div className={cardCss.traitBox}>
                <small>{t("linkedCharacters")}</small>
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
              <div className={cardCss.traitBox}>
                <small>{t("linkedStories")}</small>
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
                {canEdit && places.length >= 2 && (
                  <button
                    type="button"
                    className={cardCss.iconEditBtn}
                    aria-label={t("addConnection")}
                    title={t("addConnection")}
                    onClick={() => onConnectFromPlace(selectedNode.id)}
                  >
                    <Icon name="plus" size={14} />
                  </button>
                )}
              </div>
              {nodeEdges.length > 0 ? (
                <div className={css.bondList}>
                  {nodeEdges.map((conn) => {
                    const isSource = conn.sourceLocationId === selectedNode.id;
                    const other = placeMap.get(isSource ? conn.targetLocationId : conn.sourceLocationId);
                    const palette = placeCategoryPalette[conn.category];
                    return (
                      <button key={conn.id} type="button" className={css.bondRow} onClick={() => onSelectEdge(conn.id)}>
                        <div className={css.bondRowTop}>
                          <strong>{isSource ? conn.label : (conn.reverseLabel || conn.label)}</strong>
                          <small style={{ color: palette.text, fontWeight: 600 }}>
                            {t(`categories.${conn.category}`)}
                          </small>
                        </div>
                        <span className={css.bondRowSub}>
                          {isSource ? "→" : "←"} {other?.name ?? "?"}{conn.travelTime ? ` · ${conn.travelTime}` : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className={css.bondRowSub}>{t("noPlaceConnections")}</p>
              )}
            </div>
          </>
        )}
      </aside>
    );
  }

  return (
    <aside className={css.panel}>
      <div className={css.panelHeader}>
        <h2>{t("overviewHeading")}</h2>
        <small style={{ color: "var(--studio-muted)" }}>
          {t("statsPlaces", { count: places.length })} · {t("statsConnections", { count: connections.length })}
        </small>
      </div>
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
                  <small style={{ color: palette.text, fontWeight: 600 }}>
                    {t(`categories.${conn.category}`)}
                  </small>
                </div>
                <span className={css.bondRowSub}>
                  {source?.name ?? "?"} {conn.direction === "mutual" ? "↔" : "→"} {target?.name ?? "?"}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <StudioEmptyState
          icon="mapPin"
          title={t("overviewHeading")}
          body={t("noPlaceConnections")}
        />
      )}
    </aside>
  );
}
