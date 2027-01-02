"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { EntityHistoryEntry, LocationHistorySnapshot } from "@/modules/history/entity-history";
import {
  getPlaceCategoryPalette,
  locationConnectionCategories,
  locationConnectionStatuses,
  normalizePlaceProfile,
  placeTypes,
  type LocationConnectionItem,
  type PlaceNodeItem,
} from "@/modules/world/place-contracts";
import type { EntityConnections } from "@/modules/universe/connections";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import {
  ReferenceImageStrip,
  resolveReferenceImageIds,
  toGalleryOptions,
} from "../ai/reference-gallery-picker";
import { Still, type Option } from "../creative-ui";
import { EntityConnectionsPanel } from "../entity-connections-panel";
import { HistoryPreviewBanner } from "../studio-cards";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { PlaceInlineEditor } from "./place-inline-editor";
import cardCss from "../studio-cards.module.css";
import placeCss from "./places.module.css";
import css from "../relationships/relationships.module.css";

type Selection =
  | { kind: "none" }
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string };

type PanelProps = {
  universeId?: string;
  provider?: "mock" | "live";
  videoTestAllowed?: boolean;
  path: string;
  editable: boolean;
  isOwner?: boolean;
  creativeConfig: NormalizedCreativeConfig;
  connectionsByPlace: Record<string, EntityConnections>;
  places: PlaceNodeItem[];
  connections: LocationConnectionItem[];
  filteredConnections: LocationConnectionItem[];
  characters: Option[];
  stories: Option[];
  images: Option[];
  selection: Selection;
  locationPreview: EntityHistoryEntry<LocationHistorySnapshot> | null;
  onExitLocationPreview: () => void;
  onSelectEdge: (id: string) => void;
  onSelectNode: (id: string) => void;
  onPlaceUpdated: (place: PlaceNodeItem) => void;
  onApprovePlace?: (place: PlaceNodeItem) => void;
  onDeletePlace?: (place: PlaceNodeItem) => void;
  onEditConnection: (conn: LocationConnectionItem) => void;
  onDeleteConnection: (conn: LocationConnectionItem) => void;
};

const builtinTypeSet = new Set<string>(placeTypes);
const builtinCatSet = new Set<string>(locationConnectionCategories);
const builtinStatusSet = new Set<string>(locationConnectionStatuses);
const perspectiveModeValues = ["three_quarter", "front_back", "wide"] as const;
const builtinPerspectiveSet = new Set<string>(perspectiveModeValues);
const environmentStateValues = ["base", "damaged", "night", "weather_shift", "custom"] as const;
const builtinEnvStateSet = new Set<string>(environmentStateValues);

export function PlacePanel({
  universeId, provider = "mock", videoTestAllowed = true,
  path, editable, isOwner = false, creativeConfig, connectionsByPlace, places, connections, filteredConnections,
  characters, stories, images, selection,
  locationPreview, onExitLocationPreview,
  onSelectEdge, onSelectNode, onPlaceUpdated, onApprovePlace, onDeletePlace, onEditConnection, onDeleteConnection,
}: PanelProps) {
  const t = useTranslations("places");
  const pt = useTranslations("production");
  const ai = useTranslations("aiStudio");
  const [editingNode, setEditingNode] = useState(false);
  const [smokeBusy, setSmokeBusy] = useState(false);
  const [smokeConsent, setSmokeConsent] = useState(false);

  async function runConsistencySmokeTest(locationVersionId: string) {
    if (!universeId || smokeBusy) return;
    if (provider === "live" && !smokeConsent) {
      notifyError(t("smokeConsentRequired"));
      return;
    }
    setSmokeBusy(true);
    try {
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/consistency-test`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          locationVersionId,
          durationSeconds: 4,
          ...(provider === "live" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = body?.error?.code;
        notifyError(
          code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? ai("providerDisabled")
            : t("smokeFailed"),
        );
        return;
      }
      notifySuccess(t("smokeQueued"));
    } finally {
      setSmokeBusy(false);
    }
  }

  const perspectiveLabel = (mode: string) => (
    builtinPerspectiveSet.has(mode)
      ? t(`perspectiveModes.${mode as (typeof perspectiveModeValues)[number]}`)
      : mode
  );
  const envStateLabel = (state: string) => (
    builtinEnvStateSet.has(state)
      ? t(`environmentStates.${state as (typeof environmentStateValues)[number]}`)
      : state
  );

  const typeLabel = (kind: string) => {
    const custom = creativeConfig.placeTypes.find((item) => item.slug === kind);
    if (custom) return custom.label;
    return builtinTypeSet.has(kind) ? t(`types.${kind as (typeof placeTypes)[number]}`) : kind;
  };
  const catLabel = (cat: string) => {
    const custom = creativeConfig.connectionCategories.find((item) => item.slug === cat);
    if (custom) return custom.label;
    return builtinCatSet.has(cat) ? t(`categories.${cat as (typeof locationConnectionCategories)[number]}`) : cat;
  };
  const statusLabel = (st: string) => (builtinStatusSet.has(st) ? t(`statuses.${st as (typeof locationConnectionStatuses)[number]}`) : st);
  const selectedNodeId = selection.kind === "node" ? selection.id : null;
  const resetKey = `${selectedNodeId ?? ""}:${locationPreview?.id ?? ""}`;
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (resetKey !== prevResetKey) {
    setPrevResetKey(resetKey);
    setEditingNode(false);
  }

  const placeMap = new Map(places.map((pl) => [pl.id, pl]));
  const selectedNode = selectedNodeId ? placeMap.get(selectedNodeId) ?? null : null;
  const charLabel = (id: string) => characters.find((ch) => ch.value === id)?.label;
  const storyLabel = (id: string) => stories.find((st) => st.value === id)?.label ?? id;

  if (selection.kind === "edge") {
    const edge = connections.find((item) => item.id === selection.id);
    if (edge) {
      const source = placeMap.get(edge.sourceLocationId);
      const target = placeMap.get(edge.targetLocationId);
      const palette = getPlaceCategoryPalette(edge.category);
      return (
        <aside className={css.panel}>
          <div className={css.panelHeader}>
            <div className={cardCss.cardHead}>
              <h2 style={{ margin: 0 }}>{edge.label}</h2>
              {editable && (
                <div style={{ display: "flex", gap: 6 }}>
                  <Tooltip content={t("editConnection")}>
                    <button
                      type="button"
                      className={cardCss.iconEditBtn}
                      aria-label={t("editConnection")}
                      onClick={() => onEditConnection(edge)}
                    >
                      <Icon name="edit" size={14} />
                    </button>
                  </Tooltip>
                  <Tooltip content={t("deleteConnection")}>
                    <button
                      type="button"
                      className={cardCss.iconEditBtn}
                      aria-label={t("deleteConnection")}
                      onClick={() => onDeleteConnection(edge)}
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
            {edge.reverseLabel && (
              <small style={{ color: "var(--studio-muted)" }}>
                {t("reverseLabel")}: <strong style={{ color: "var(--studio-text)" }}>{edge.reverseLabel}</strong>
              </small>
            )}
          </div>

          <div className={css.pairBanner}>
            {source && <button type="button" className={css.btn} onClick={() => onSelectNode(source.id)}>{source.name}</button>}
            <span className={css.pairArrow} style={{ color: palette.text }}>{edge.direction === "mutual" ? "↕" : "↓"}</span>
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
    const snap = locationPreview?.snapshot ?? null;
    const displayName = snap ? snap.name : selectedNode.name;
    const displayImage = snap ? snap.imageId : selectedNode.imageId;
    const displayRefIds = snap
      ? resolveReferenceImageIds(snap.imageId, snap.details?.referenceImageIds)
      : resolveReferenceImageIds(selectedNode.imageId, selectedNode.referenceImageIds);
    const displayDesc = snap ? snap.description : selectedNode.description;
    const profile = snap ? normalizePlaceProfile(snap.placeProfile) : selectedNode.placeProfile;
    const nodeEdges = connections.filter(
      (conn) => conn.sourceLocationId === selectedNode.id || conn.targetLocationId === selectedNode.id,
    );
    const canEdit = editable && !locationPreview;

    return (
      <aside className={css.panel}>
        <div className={css.panelHeader}>
          <div className={cardCss.cardHead}>
            <div className={css.chipRow}>
              <span className={`${css.nodeAvatar} ${css.nodeAvatarPanel}`} data-empty={!displayImage || undefined}>
                <Still id={displayImage} alt={displayName} icon="mapPin" size={20} />
              </span>
              <div className={css.nodeMeta}>
                <h2>{displayName}</h2>
                <span className={css.nodeSub}>{typeLabel(profile.placeType)}</span>
              </div>
            </div>
            {canEdit && (
              <div style={{ display: "flex", gap: 6 }}>
                {!selectedNode.approved && onApprovePlace && (
                  <Tooltip content={t("approvePlace")}>
                    <button
                      type="button"
                      className={cardCss.iconEditBtn}
                      aria-label={t("approvePlace")}
                      onClick={() => onApprovePlace(selectedNode)}
                    >
                      <Icon name="check" size={14} />
                    </button>
                  </Tooltip>
                )}
                <Tooltip content={editingNode ? pt("close") : t("editPlace")}>
                  <button
                    type="button"
                    className={cardCss.iconEditBtn}
                    data-active={editingNode || undefined}
                    aria-label={editingNode ? pt("close") : t("editPlace")}
                    onClick={() => setEditingNode((v) => !v)}
                  >
                    <Icon name={editingNode ? "close" : "edit"} size={14} />
                  </button>
                </Tooltip>
                {onDeletePlace && (
                  <Tooltip content={t("deletePlace")}>
                    <button
                      type="button"
                      className={cardCss.iconEditBtn}
                      aria-label={t("deletePlace")}
                      onClick={() => onDeletePlace(selectedNode)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </Tooltip>
                )}
              </div>
            )}
          </div>
        </div>

        {locationPreview && (
          <HistoryPreviewBanner
            versionNumber={locationPreview.versionNumber}
            subtitle={pt("historyPreviewReadOnly")}
            editable={editable}
            onExit={onExitLocationPreview}
          />
        )}

        {editingNode && canEdit ? (
          <PlaceInlineEditor
            key={`${selectedNode.id}-${selectedNode.placeRevision}-${selectedNode.versionRevision}`}
            place={selectedNode}
            creativeConfig={creativeConfig}
            characters={characters}
            stories={stories}
            images={images}
            onCancel={() => setEditingNode(false)}
            onSaved={(updated) => {
              setEditingNode(false);
              onPlaceUpdated(updated);
            }}
          />
        ) : (
          <>
            {profile.tags.length > 0 && (
              <div className={cardCss.traitBox}>
                <small>{t("tags")}</small>
                <div className={placeCss.tagWrap}>
                  {profile.tags.map((item) => (
                    <span key={item} className={placeCss.tagChip}>{item}</span>
                  ))}
                </div>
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

            {displayRefIds.length > 0 && (
              <div className={cardCss.traitBox}>
                <ReferenceImageStrip
                  ids={displayRefIds}
                  images={toGalleryOptions(images)}
                  label={t("referenceImage")}
                  compact
                />
              </div>
            )}

            <div className={cardCss.traitBox}>
              <small>{t("golden3Title")}</small>
              <div className={placeCss.goldenRuleRow}>
                <span className={selectedNode.details?.motivatedLightSource ? placeCss.goldenRuleOk : placeCss.goldenRuleMuted}>
                  {selectedNode.details?.motivatedLightSource && <Icon name="check" size={12} />}
                  {selectedNode.details?.motivatedLightSource ? t("golden3LightOk") : t("golden3LightUnset")}
                </span>
                <span className={selectedNode.details?.spatialAnchor ? placeCss.goldenRuleOk : placeCss.goldenRuleMuted}>
                  {selectedNode.details?.spatialAnchor && <Icon name="check" size={12} />}
                  {selectedNode.details?.spatialAnchor ? t("golden3AnchorOk") : t("golden3AnchorUnset")}
                </span>
              </div>
              <span className={placeCss.goldenRuleMeta}>
                {`${perspectiveLabel(selectedNode.details?.perspectiveMode ?? "three_quarter")} · ${envStateLabel(selectedNode.details?.environmentState ?? "base")}`}
              </span>
              {selectedNode.details?.spatialAnchor && (
                <p>{`${t("golden3AnchorLabel")}: ${selectedNode.details.spatialAnchor}`}</p>
              )}
              {selectedNode.details?.motivatedLightSource && (
                <p>{`${t("golden3LightLabel")}: ${selectedNode.details.motivatedLightSource}`}</p>
              )}
              {canEdit && isOwner && universeId && videoTestAllowed && (
                <div className={placeCss.smokeActions}>
                  {provider === "live" && (
                    <label className={placeCss.smokeConsent}>
                      <input type="checkbox" checked={smokeConsent} onChange={(e) => setSmokeConsent(e.target.checked)} />
                      <span>{t("smokeConsent")}</span>
                    </label>
                  )}
                  <Tooltip content={t("smokeTooltip")} side="top">
                    <button
                      type="button"
                      className={css.btn}
                      disabled={smokeBusy}
                      onClick={() => void runConsistencySmokeTest(selectedNode.versionId)}
                    >
                      <Icon name="film" size={13} />
                      {smokeBusy ? t("smokeQueueing") : t("smokeButton")}
                    </button>
                  </Tooltip>
                </div>
              )}
            </div>

            <EntityConnectionsPanel
              connections={connectionsByPlace[selectedNode.id]}
              aiStudioHref={`${path}/ai?tab=image&place=${encodeURIComponent(selectedNode.id)}`}
            />

            <div className={css.sectionBlock}>
              <span className={css.sectionLabel}>{t("placeConnections")} ({nodeEdges.length})</span>
              {nodeEdges.length > 0 ? (
                <div className={css.bondList}>
                  {nodeEdges.map((conn) => {
                    const isSource = conn.sourceLocationId === selectedNode.id;
                    const other = placeMap.get(isSource ? conn.targetLocationId : conn.sourceLocationId);
                    const palette = getPlaceCategoryPalette(conn.category);
                    return (
                      <button key={conn.id} type="button" className={css.bondRow} onClick={() => onSelectEdge(conn.id)}>
                        <div className={css.bondRowTop}>
                          <strong>{isSource ? conn.label : (conn.reverseLabel || conn.label)}</strong>
                          <small style={{ color: palette.text, fontWeight: 600 }}>
                            {catLabel(conn.category)}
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
                <StudioHubEmpty embedded headingLevel={3} icon="link" title={t("noPlaceConnections")} />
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
            const palette = getPlaceCategoryPalette(conn.category);
            return (
              <button key={conn.id} type="button" className={css.bondRow} onClick={() => onSelectEdge(conn.id)}>
                <div className={css.bondRowTop}>
                  <strong>{conn.label}</strong>
                  <small style={{ color: palette.text, fontWeight: 600 }}>
                    {catLabel(conn.category)}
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
        <StudioHubEmpty
          embedded
          headingLevel={3}
          icon="link"
          title={connections.length ? t("noMatches") : t("noConnections")}
          description={connections.length ? undefined : t("noConnectionsHint")}
        />
      )}
    </aside>
  );
}
