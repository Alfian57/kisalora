"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import { notifySuccess } from "@/lib/ui/toast";
import {
  locationConnectionCategories,
  placeTypes,
  type LocationConnectionCategory,
  type LocationConnectionItem,
  type PlaceNodeItem,
  type PlaceType,
} from "@/modules/world/place-contracts";
import { Still, type Option } from "../creative-ui";
import { ResizableColumns } from "../resizable-panels";
import { AiPromptDialog } from "../ai/ai-prompt-drawer";
import type { PlanLimits } from "@/modules/plans/catalog";
import { NODE_HEIGHT, NODE_WIDTH, type NodePoint, type PositionMap } from "../relationships/graph-layout";
import relCss from "../relationships/relationships.module.css";
import { PlaceConnectionDialog, type ConnectionDraftSeed } from "./connection-dialog";
import { PlaceCanvas } from "./place-canvas";
import { PlaceDialog } from "./place-dialog";
import { PlacePanel } from "./place-panel";
import css from "./places.module.css";

type WorkspaceProps = {
  universeId: string;
  path: string;
  editable: boolean;
  initialPlaces: PlaceNodeItem[];
  initialConnections: LocationConnectionItem[];
  characters: Option[];
  stories: Option[];
  images: Option[];
  planCode: string;
  limits: PlanLimits;
  provider: "mock" | "fal";
};

type Selection =
  | { kind: "none" }
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string };

function initialPlacePositions(nodes: PlaceNodeItem[]): PositionMap {
  const positions: PositionMap = {};
  const unpositioned: PlaceNodeItem[] = [];
  for (const node of nodes) {
    if (node.mapX !== null && node.mapY !== null) positions[node.id] = { x: node.mapX, y: node.mapY };
    else unpositioned.push(node);
  }
  const radius = Math.max(220, Math.min(460, nodes.length * 58));
  unpositioned.forEach((node, idx) => {
    const angle = (2 * Math.PI * idx) / Math.max(1, unpositioned.length) - Math.PI / 2;
    positions[node.id] = {
      x: Math.round(480 + Math.cos(angle) * radius - NODE_WIDTH / 2),
      y: Math.round(300 + Math.sin(angle) * radius - NODE_HEIGHT / 2),
    };
  });
  return positions;
}

function autoPlacePositions(nodes: PlaceNodeItem[], edges: LocationConnectionItem[]): PositionMap {
  const positions: PositionMap = {};
  if (!nodes.length) return positions;
  if (nodes.length === 1) {
    positions[nodes[0].id] = { x: 360, y: 240 };
    return positions;
  }
  const degree = new Map<string, number>();
  for (const n of nodes) degree.set(n.id, 0);
  for (const e of edges) {
    degree.set(e.sourceLocationId, (degree.get(e.sourceLocationId) ?? 0) + 1);
    degree.set(e.targetLocationId, (degree.get(e.targetLocationId) ?? 0) + 1);
  }
  const sorted = [...nodes].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0));
  const rx = Math.max(250, sorted.length * 64);
  const ry = Math.max(180, sorted.length * 42);
  sorted.forEach((node, idx) => {
    const angle = (2 * Math.PI * idx) / sorted.length - Math.PI / 2;
    positions[node.id] = {
      x: Math.round(500 + Math.cos(angle) * rx - NODE_WIDTH / 2),
      y: Math.round(320 + Math.sin(angle) * ry - NODE_HEIGHT / 2),
    };
  });
  return positions;
}

export function PlacesWorkspace({
  universeId, path, editable, initialPlaces, initialConnections, characters, stories, images, planCode, limits, provider,
}: WorkspaceProps) {
  const t = useTranslations("places");
  const ai = useTranslations("aiStudio");
  const router = useRouter();
  const [aiOpen, setAiOpen] = useState(false);
  const [view, setView] = useState<"map" | "list">("map");
  const [places, setPlaces] = useState<PlaceNodeItem[]>(initialPlaces);
  const [connections, setConnections] = useState<LocationConnectionItem[]>(initialConnections);
  const [positions, setPositions] = useState<PositionMap>(() => initialPlacePositions(initialPlaces));
  const [selection, setSelection] = useState<Selection>({ kind: "none" });
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<PlaceType | "all">("all");
  const [categoryFilter, setCategoryFilter] = useState<LocationConnectionCategory | "all">("all");
  const [storyFilter, setStoryFilter] = useState("all");
  const [placeDialog, setPlaceDialog] = useState<{ open: boolean; editing: PlaceNodeItem | null }>({ open: false, editing: null });
  const [connSeed, setConnSeed] = useState<ConnectionDraftSeed | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LocationConnectionItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [layoutStatus, setLayoutStatus] = useState<"" | "saving" | "saved">("");
  const [fitSignal, setFitSignal] = useState(0);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = deleteDialogRef.current;
    if (!el) return;
    if (deleteTarget) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [deleteTarget]);

  const placeNameMap = useMemo(() => new Map(places.map((pl) => [pl.id, pl.name])), [places]);

  const filteredConnections = useMemo(() => {
    const q = search.trim().toLowerCase();
    return connections.filter((conn) => {
      if (categoryFilter !== "all" && conn.category !== categoryFilter) return false;
      if (storyFilter !== "all" && !conn.storyLinks.some((link) => link.storyId === storyFilter)) return false;
      if (!q) return true;
      const src = (placeNameMap.get(conn.sourceLocationId) ?? "").toLowerCase();
      const dst = (placeNameMap.get(conn.targetLocationId) ?? "").toLowerCase();
      return conn.label.toLowerCase().includes(q)
        || conn.reverseLabel.toLowerCase().includes(q)
        || conn.travelTime.toLowerCase().includes(q)
        || conn.description.toLowerCase().includes(q)
        || src.includes(q)
        || dst.includes(q);
    });
  }, [connections, categoryFilter, storyFilter, search, placeNameMap]);

  const visiblePlaces = useMemo(() => {
    const q = search.trim().toLowerCase();
    return places.filter((pl) => {
      if (typeFilter !== "all" && pl.placeProfile.placeType !== typeFilter) return false;
      if (storyFilter !== "all") {
        const linkedDirect = pl.placeProfile.linkedStoryIds.includes(storyFilter);
        const linkedViaEdge = filteredConnections.some(
          (conn) => conn.sourceLocationId === pl.id || conn.targetLocationId === pl.id,
        );
        if (!linkedDirect && !linkedViaEdge) return false;
      }
      if (!q) return true;
      return pl.name.toLowerCase().includes(q)
        || pl.description.toLowerCase().includes(q)
        || pl.placeProfile.summary.toLowerCase().includes(q)
        || pl.placeProfile.tags.some((tag) => tag.toLowerCase().includes(q))
        || filteredConnections.some((conn) => conn.sourceLocationId === pl.id || conn.targetLocationId === pl.id);
    });
  }, [places, typeFilter, storyFilter, search, filteredConnections]);

  async function persistPositions(entries: Array<{ locationId: string; x: number; y: number }>) {
    if (!editable || !entries.length) return;
    setLayoutStatus("saving");
    try {
      const response = await fetch(`/api/v1/universes/${universeId}/place-connections/layout`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ positions: entries }),
      });
      if (response.ok) {
        setLayoutStatus("saved");
        window.setTimeout(() => setLayoutStatus(""), 1800);
      } else {
        setLayoutStatus("");
      }
    } catch {
      setLayoutStatus("");
    }
  }

  function handleNodeDragEnd(locationId: string, point: NodePoint) {
    void persistPositions([{ locationId, x: point.x, y: point.y }]);
  }

  function handleAutoArrange() {
    const next = autoPlacePositions(places, connections);
    setPositions(next);
    setFitSignal((v) => v + 1);
    void persistPositions(Object.entries(next).map(([locationId, pt]) => ({ locationId, x: pt.x, y: pt.y })));
  }

  function openNewConnection(sourceId?: string, targetId?: string) {
    if (places.length < 2) return;
    const first = sourceId ?? places[0].id;
    const second = targetId && targetId !== first
      ? targetId
      : (places.find((p) => p.id !== first)?.id ?? places[1].id);
    setConnSeed({ sourceLocationId: first, targetLocationId: second });
  }

  function handlePlaceSaved(saved: PlaceNodeItem, isNew: boolean) {
    if (isNew) {
      const nextPlaces = [...places, saved];
      setPlaces(nextPlaces);
      setPositions((prev) => ({
        ...prev,
        [saved.id]: { x: 380 + (nextPlaces.length * 40) % 280, y: 240 + (nextPlaces.length * 36) % 200 },
      }));
      setFitSignal((v) => v + 1);
    } else {
      setPlaces((prev) => prev.map((row) => (row.id === saved.id ? saved : row)));
    }
    setSelection({ kind: "node", id: saved.id });
    setPlaceDialog({ open: false, editing: null });
    notifySuccess(t("saved"));
    router.refresh();
  }

  function handleConnectionSaved(saved: LocationConnectionItem, isNew: boolean) {
    setConnections((prev) => (isNew ? [...prev, saved] : prev.map((row) => (row.id === saved.id ? saved : row))));
    setSelection({ kind: "edge", id: saved.id });
    setConnSeed(null);
    notifySuccess(t("connectionSaved"));
    router.refresh();
  }

  async function confirmDeleteConnection() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const res = await fetch(`/api/v1/universes/${universeId}/place-connections/${deleteTarget.id}`, { method: "DELETE" });
      if (!res.ok) {
        setDeleteError(t("saveFailed"));
        return;
      }
      setConnections((prev) => prev.filter((row) => row.id !== deleteTarget.id));
      if (selection.kind === "edge" && selection.id === deleteTarget.id) setSelection({ kind: "none" });
      setDeleteTarget(null);
      notifySuccess(t("connectionDeleted"));
      router.refresh();
    } catch {
      setDeleteError(t("saveFailed"));
    } finally {
      setDeleting(false);
    }
  }

  const hasFilters = Boolean(search.trim()) || typeFilter !== "all" || categoryFilter !== "all" || storyFilter !== "all";

  return (
    <section className={relCss.workspace}>
      <header className={relCss.toolbar}>
        <div className={relCss.toolbarTitle}>
          <Icon name="mapPin" size={18} />
          <h1>{t("title")}</h1>
        </div>

        <div className={css.viewToggle} role="group">
          <button type="button" className={css.viewBtn} aria-pressed={view === "map"} onClick={() => setView("map")}>
            <Icon name="network" size={14} />{t("mapView")}
          </button>
          <button type="button" className={css.viewBtn} aria-pressed={view === "list"} onClick={() => setView("list")}>
            <Icon name="grid" size={14} />{t("listView")}
          </button>
        </div>

        <div className={relCss.toolbarFilters}>
          <div className={relCss.searchWrap}>
            <Icon name="search" size={14} />
            <input
              className={relCss.searchInput}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchPlaceholder")}
            />
          </div>

          <select className={relCss.filterSelect} aria-label={t("placeType")} value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as PlaceType | "all")}>
            <option value="all">{t("allTypes")}</option>
            {placeTypes.map((kind) => <option key={kind} value={kind}>{t(`types.${kind}`)}</option>)}
          </select>

          <select className={relCss.filterSelect} aria-label={t("category")} value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as LocationConnectionCategory | "all")}>
            <option value="all">{t("allCategories")}</option>
            {locationConnectionCategories.map((cat) => <option key={cat} value={cat}>{t(`categories.${cat}`)}</option>)}
          </select>

          {stories.length > 0 && (
            <select className={relCss.filterSelect} aria-label={t("linkedStories")} value={storyFilter}
              onChange={(e) => setStoryFilter(e.target.value)}>
              <option value="all">{t("allEpisodes")}</option>
              {stories.map((st) => <option key={st.value} value={st.value}>{st.label}</option>)}
            </select>
          )}

          {hasFilters && (
            <button type="button" className={relCss.btn}
              onClick={() => { setSearch(""); setTypeFilter("all"); setCategoryFilter("all"); setStoryFilter("all"); }}>
              {t("clearFilters")}
            </button>
          )}
        </div>

        <div className={relCss.toolbarActions}>
          {layoutStatus && (
            <small style={{ color: "var(--studio-green)", marginInlineEnd: 4 }} role="status">
              {layoutStatus === "saving" ? t("savingLayout") : t("layoutSaved")}
            </small>
          )}
          {view === "map" && places.length >= 2 && (
            <button type="button" className={relCss.btn} onClick={handleAutoArrange}>
              <Icon name="sparkles" size={14} />{t("autoLayout")}
            </button>
          )}
          {editable && places.length >= 2 && (
            <button type="button" className={relCss.btn} onClick={() => openNewConnection()}>
              <Icon name="link" size={14} />{t("addConnection")}
            </button>
          )}
          {editable && (
            <button type="button" className={relCss.btn} onClick={() => setAiOpen(true)}>
              <Icon name="sparkles" size={14} />{ai("generateWithAi")}
            </button>
          )}
          {editable && (
            <button type="button" className={relCss.primaryBtn} onClick={() => setPlaceDialog({ open: true, editing: null })}>
              <Icon name="plus" size={15} />{t("addPlace")}
            </button>
          )}
        </div>
      </header>

      {places.length === 0 ? (
        <div className={relCss.emptyState}>
          <Icon name="mapPin" size={44} />
          <h2>{t("emptyTitle")}</h2>
          <p>{t("emptyBody")}</p>
          {editable && (
            <button type="button" className={relCss.btn} onClick={() => setAiOpen(true)}>
              <Icon name="sparkles" size={14} />{ai("generateWithAi")}
            </button>
          )}
          {editable && (
            <button type="button" className={relCss.primaryBtn} onClick={() => setPlaceDialog({ open: true, editing: null })}>
              <Icon name="plus" size={15} />{t("addPlace")}
            </button>
          )}
        </div>
      ) : (
        <ResizableColumns
          storageKey="places"
          center={
            view === "map" ? (
              <PlaceCanvas
                nodes={visiblePlaces}
                edges={filteredConnections}
                positions={positions}
                editable={editable}
                selectedNodeId={selection.kind === "node" ? selection.id : null}
                selectedEdgeId={selection.kind === "edge" ? selection.id : null}
                fitSignal={fitSignal}
                onPositionsChange={setPositions}
                onNodeDragEnd={handleNodeDragEnd}
                onSelectNode={(id) => setSelection({ kind: "node", id })}
                onSelectEdge={(id) => setSelection({ kind: "edge", id })}
                onClearSelection={() => setSelection({ kind: "none" })}
                onConnectPlaces={(sourceId, targetId) => openNewConnection(sourceId, targetId)}
              />
            ) : (
              <div className={css.listStage}>
                <div className={css.placeGrid}>
                  {visiblePlaces.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      className={css.placeCard}
                      data-selected={selection.kind === "node" && selection.id === pl.id || undefined}
                      onClick={() => setSelection({ kind: "node", id: pl.id })}
                    >
                      <div className={css.placeCardBody}>
                        <div className={css.placeCardMedia}>
                          <Still id={pl.imageId} alt={pl.name} icon="mapPin" />
                        </div>
                        <div className={css.placeCardHead}>
                          <h3>{pl.name}</h3>
                          <span className={relCss.badge}>{t(`types.${pl.placeProfile.placeType}`)}</span>
                        </div>
                        <p className={css.placeCardDesc}>{pl.placeProfile.summary || pl.description}</p>
                      </div>
                      {pl.placeProfile.tags.length > 0 && (
                        <div className={css.tagWrap}>
                          {pl.placeProfile.tags.slice(0, 4).map((tag) => (
                            <span key={tag} className={css.tagChip}>{tag}</span>
                          ))}
                        </div>
                      )}
                    </button>
                  ))}
                </div>
                {!visiblePlaces.length && <p className={relCss.bondRowSub}>{t("noMatches")}</p>}
              </div>
            )
          }
          right={{
            title: t("overviewHeading"),
            icon: "sliders",
            defaultWidth: 360,
            minWidth: 260,
            maxWidth: 540,
            padded: false,
            content: (
              <PlacePanel
                path={path}
                editable={editable}
                places={places}
                connections={connections}
                filteredConnections={filteredConnections}
                characters={characters}
                stories={stories}
                selection={selection}
                onSelectEdge={(id) => setSelection({ kind: "edge", id })}
                onSelectNode={(id) => setSelection({ kind: "node", id })}
                onEditPlace={(pl) => setPlaceDialog({ open: true, editing: pl })}
                onEditConnection={(conn) => setConnSeed({
                  sourceLocationId: conn.sourceLocationId,
                  targetLocationId: conn.targetLocationId,
                  editing: conn,
                })}
                onDeleteConnection={(conn) => { setDeleteError(""); setDeleteTarget(conn); }}
                onConnectFromPlace={(locationId) => openNewConnection(locationId)}
              />
            ),
          }}
        />
      )}

      {placeDialog.open && (
        <PlaceDialog
          key={placeDialog.editing ? `${placeDialog.editing.id}-${placeDialog.editing.placeRevision}` : "new-place"}
          universeId={universeId}
          editing={placeDialog.editing}
          characters={characters}
          stories={stories}
          images={images}
          onClose={() => setPlaceDialog({ open: false, editing: null })}
          onSaved={handlePlaceSaved}
        />
      )}

      {connSeed && (
        <PlaceConnectionDialog
          key={connSeed.editing?.id ?? `${connSeed.sourceLocationId}-${connSeed.targetLocationId}`}
          universeId={universeId}
          places={places}
          stories={stories}
          seed={connSeed}
          onClose={() => setConnSeed(null)}
          onSaved={handleConnectionSaved}
        />
      )}

      <WorkspaceDialog
        ref={deleteDialogRef}
        busy={deleting}
        title={t("deleteConnectionTitle")}
        description={deleteTarget ? t("deleteConnectionBody", {
          label: deleteTarget.label,
          source: placeNameMap.get(deleteTarget.sourceLocationId) ?? "",
          target: placeNameMap.get(deleteTarget.targetLocationId) ?? "",
        }) : undefined}
        onClose={() => setDeleteTarget(null)}
      >
        {deleteError && <p className={dialogStyles.error} role="alert">{deleteError}</p>}
        <div className={dialogStyles.actions}>
          <button type="button" className={relCss.btn} onClick={() => setDeleteTarget(null)} disabled={deleting}>
            {t("cancel")}
          </button>
          <button type="button" className={dialogStyles.destructive} onClick={confirmDeleteConnection} disabled={deleting}>
            {t("deleteConnection")}
          </button>
        </div>
      </WorkspaceDialog>

      <AiPromptDialog
        open={aiOpen}
        title={ai("drawer.placeTitle")}
        onClose={() => setAiOpen(false)}
        universeId={universeId}
        path={path}
        planCode={planCode}
        limits={limits}
        provider={provider}
        editable={editable}
        images={images.map((item) => ({ id: item.value, title: item.label }))}
        feature="place"
        fixedKind="image"
        locationVersionId={selection.kind === "node" ? places.find((pl) => pl.id === selection.id)?.versionId : undefined}
        initialTitle={selection.kind === "node" ? (placeNameMap.get(selection.id) ?? "") : ""}
        initialPrompt={(() => {
          const picked = selection.kind === "node" ? places.find((pl) => pl.id === selection.id) : places[0];
          if (!picked) return "";
          return [
            `Cinematic environment art of ${picked.name}`,
            picked.placeProfile.summary || picked.description,
            picked.placeProfile.atmosphere ? `Atmosphere: ${picked.placeProfile.atmosphere}` : "",
            picked.placeProfile.architecture ? `Architecture: ${picked.placeProfile.architecture}` : "",
          ].filter(Boolean).join(". ").slice(0, 1800);
        })()}
        autoPromptText={(() => {
          const picked = selection.kind === "node" ? places.find((pl) => pl.id === selection.id) : places[0];
          if (!picked) return "";
          return [
            `Cinematic environment art of ${picked.name}`,
            picked.placeProfile.summary || picked.description,
            picked.placeProfile.atmosphere ? `Atmosphere: ${picked.placeProfile.atmosphere}` : "",
            picked.placeProfile.architecture ? `Architecture: ${picked.placeProfile.architecture}` : "",
          ].filter(Boolean).join(". ").slice(0, 1800);
        })()}
        applyLabel={selection.kind === "node" ? ai("applyToTarget") : undefined}
        onAssetApproved={async (assetId) => {
          const picked = selection.kind === "node" ? places.find((pl) => pl.id === selection.id) : null;
          if (!picked) {
            notifySuccess(ai("approvedBadge"));
            return;
          }
          const res = await fetch(`/api/v1/locations/${picked.id}/versions`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ description: picked.description, imageId: assetId }),
          });
          if (res.ok) {
            setPlaces((prev) => prev.map((row) => (row.id === picked.id ? { ...row, imageId: assetId } : row)));
            notifySuccess(ai("drawer.appliedSuccess"));
            setAiOpen(false);
          }
        }}
      />
    </section>
  );
}
