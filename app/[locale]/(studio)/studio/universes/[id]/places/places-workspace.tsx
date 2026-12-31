"use client";

import { useRouter } from "next/navigation";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useBrowseUrl } from "@/app/browse-url";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { useClientPagination } from "@/app/use-client-pagination";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { EntityHistoryEntry, LocationHistorySnapshot } from "@/modules/history/entity-history";
import type { GraphPositionRecord, PlaceMapHistorySnapshot } from "@/modules/history/graph-asset-history";
import {
  locationConnectionCategories,
  placeTypes,
  type LocationConnectionItem,
  type PlaceNodeItem,
} from "@/modules/world/place-contracts";
import type { EntityConnections } from "@/modules/universe/connections";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { Still, type Option } from "../creative-ui";
import { EntityHistoryPanel } from "../entity-history-panel";
import { ResizableColumns } from "../resizable-panels";
import { HistoryPreviewBanner } from "../studio-cards";
import { AiPromptDialog } from "../ai/ai-prompt-drawer";
import type { AiCapabilityFlags } from "@/modules/generation/provider-availability";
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
  isOwner?: boolean;
  editable: boolean;
  creativeConfig: NormalizedCreativeConfig;
  connectionsByPlace: Record<string, EntityConnections>;
  initialPlaces: PlaceNodeItem[];
  initialConnections: LocationConnectionItem[];
  characters: Option[];
  stories: Option[];
  images: Option[];
  planCode: string;
  limits: PlanLimits;
  provider: "mock" | "live";
  aiCapabilities?: AiCapabilityFlags;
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
  universeId, path, isOwner = false, editable, creativeConfig, connectionsByPlace,
  initialPlaces, initialConnections, characters, stories, images, planCode, limits, provider, aiCapabilities,
}: WorkspaceProps) {
  const t = useTranslations("places");
  const pt = useTranslations("production");
  const ai = useTranslations("aiStudio");
  const router = useRouter();
  const [aiOpen, setAiOpen] = useState(false);
  const { params, pushLocal, replaceLocal } = useBrowseUrl();
  const view = params.get("view") === "list" ? "list" : "map";
  const [places, setPlaces] = useState<PlaceNodeItem[]>(initialPlaces);
  const [connections, setConnections] = useState<LocationConnectionItem[]>(initialConnections);
  const [positions, setPositions] = useState<PositionMap>(() => initialPlacePositions(initialPlaces));


  const builtinPlaceTypeSet = useMemo(() => new Set<string>(placeTypes), []);
  const builtinConnCatSet = useMemo(() => new Set<string>(locationConnectionCategories), []);
  const allPlaceTypes = useMemo(() => Array.from(new Set<string>([
    ...placeTypes,
    ...creativeConfig.placeTypes.map((p) => p.slug),
    ...places.map((p) => p.placeProfile.placeType),
  ])), [creativeConfig.placeTypes, places]);
  const allConnCategories = useMemo(() => Array.from(new Set<string>([
    ...locationConnectionCategories,
    ...creativeConfig.connectionCategories.map((c) => c.slug),
    ...connections.map((c) => c.category),
  ])), [creativeConfig.connectionCategories, connections]);
  const placeTypeLabel = useCallback((kind: string) => {
    const custom = creativeConfig.placeTypes.find((p) => p.slug === kind);
    if (custom) return custom.label;
    if (builtinPlaceTypeSet.has(kind)) return t(`types.${kind as (typeof placeTypes)[number]}`);
    return kind;
  }, [builtinPlaceTypeSet, creativeConfig.placeTypes, t]);
  const connCategoryLabel = useCallback((cat: string) => {
    const custom = creativeConfig.connectionCategories.find((c) => c.slug === cat);
    if (custom) return custom.label;
    if (builtinConnCatSet.has(cat)) return t(`categories.${cat as (typeof locationConnectionCategories)[number]}`);
    return cat;
  }, [builtinConnCatSet, creativeConfig.connectionCategories, t]);
  const search = (params.get("q") ?? "").trim().slice(0, 120);
  const typeFilter = allPlaceTypes.find((kind) => kind === params.get("type")) ?? "all";
  const categoryFilter = allConnCategories.find((kind) => kind === params.get("category")) ?? "all";
  const storyFilter = stories.find((story) => story.value === params.get("story"))?.value ?? "all";
  const [searchReset, setSearchReset] = useState(0);
  const updateSearch = useCallback((value: string) => replaceLocal({ q: value || null }, true), [replaceLocal]);
  const [placeDialog, setPlaceDialog] = useState<{ open: boolean; editing: PlaceNodeItem | null }>({ open: false, editing: null });
  const [connSeed, setConnSeed] = useState<ConnectionDraftSeed | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LocationConnectionItem | null>(null);
  const [deletePlaceTarget, setDeletePlaceTarget] = useState<PlaceNodeItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [layoutStatus, setLayoutStatus] = useState<"" | "saving" | "saved">("");
  const [fitSignal, setFitSignal] = useState(0);
  const [mapHistory, setMapHistory] = useState<EntityHistoryEntry<PlaceMapHistorySnapshot>[]>([]);
  const [mapHistoryLoading, setMapHistoryLoading] = useState(false);
  const [mapPreview, setMapPreview] = useState<EntityHistoryEntry<PlaceMapHistorySnapshot> | null>(null);
  const [locationHistory, setLocationHistory] = useState<EntityHistoryEntry<LocationHistorySnapshot>[]>([]);
  const [locationHistoryLoading, setLocationHistoryLoading] = useState(false);
  const [locationPreview, setLocationPreview] = useState<EntityHistoryEntry<LocationHistorySnapshot> | null>(null);
  const [prevInitialPlaces, setPrevInitialPlaces] = useState(initialPlaces);
  const [prevInitialConnections, setPrevInitialConnections] = useState(initialConnections);
  const [prevSelectedNodeId, setPrevSelectedNodeId] = useState<string | null>(null);

  if (initialPlaces !== prevInitialPlaces) {
    setPrevInitialPlaces(initialPlaces);
    setPlaces(initialPlaces);
    setPositions(initialPlacePositions(initialPlaces));
  }

  if (initialConnections !== prevInitialConnections) {
    setPrevInitialConnections(initialConnections);
    setConnections(initialConnections);
  }

  const selectedNode = params.get("place");
  const selectedEdge = params.get("connection");
  const selection: Selection = selectedEdge && (mapPreview?.snapshot.connections ?? connections).some((item) => item.id === selectedEdge)
    ? { kind: "edge", id: selectedEdge }
    : selectedNode && places.some((item) => item.id === selectedNode)
      ? { kind: "node", id: selectedNode }
      : { kind: "none" };
  const setSelection = useCallback((next: Selection) => pushLocal({
    place: next.kind === "node" ? next.id : null,
    connection: next.kind === "edge" ? next.id : null,
  }), [pushLocal]);

  const selectedNodeId = selection.kind === "node" ? selection.id : null;
  if (selectedNodeId !== prevSelectedNodeId) {
    setPrevSelectedNodeId(selectedNodeId);
    setLocationPreview(null);
    if (selectedNodeId) {
      setMapPreview(null);
    } else {
      setLocationHistory([]);
    }
  }

  const selectedPlace = useMemo(
    () => (selectedNodeId ? places.find((pl) => pl.id === selectedNodeId) ?? null : null),
    [places, selectedNodeId],
  );

  const loadMapHistory = useCallback(async () => {
    setMapHistoryLoading(true);
    try {
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/places/history`, { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as { data?: EntityHistoryEntry<PlaceMapHistorySnapshot>[] };
        setMapHistory(Array.isArray(json.data) ? json.data : []);
      }
    } catch {
      // Ignore transient errors
    } finally {
      setMapHistoryLoading(false);
    }
  }, [universeId]);

  const loadLocationHistory = useCallback(async (locId: string | null) => {
    if (!locId) {
      setLocationHistory([]);
      return;
    }
    setLocationHistoryLoading(true);
    try {
      const res = await fetch(`/api/v1/locations/${encodeURIComponent(locId)}/history`, { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as { data?: EntityHistoryEntry<LocationHistorySnapshot>[] };
        setLocationHistory(Array.isArray(json.data) ? json.data : []);
      }
    } catch {
      // Ignore transient errors
    } finally {
      setLocationHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadMapHistory(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadMapHistory]);

  useEffect(() => {
    if (!selectedNodeId) return;
    const timer = window.setTimeout(() => { void loadLocationHistory(selectedNodeId); }, 0);
    return () => window.clearTimeout(timer);
  }, [selectedNodeId, loadLocationHistory]);

  const applyMapPositions = useCallback(
    (snapPositions: GraphPositionRecord | undefined): PositionMap => {
      const merged = places.map((pl) => {
        const ptVal = snapPositions?.[pl.id];
        return ptVal ? { ...pl, mapX: ptVal.x, mapY: ptVal.y } : pl;
      });
      return initialPlacePositions(merged);
    },
    [places],
  );

  const effectiveConnections = mapPreview ? mapPreview.snapshot.connections : connections;
  const effectivePositions = useMemo(
    () => (mapPreview ? applyMapPositions(mapPreview.snapshot.positions) : positions),
    [mapPreview, applyMapPositions, positions],
  );
  const effectiveEditable = editable && !mapPreview;

  const placeNameMap = useMemo(() => new Map(places.map((pl) => [pl.id, pl.name])), [places]);

  const filteredConnections = useMemo(() => {
    const q = search.trim().toLowerCase();
    return effectiveConnections.filter((conn) => {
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
  }, [effectiveConnections, categoryFilter, storyFilter, search, placeNameMap]);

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
    if (!effectiveEditable || !entries.length) return;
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
        void loadMapHistory();
      } else {
        setLayoutStatus("");
      }
    } catch {
      setLayoutStatus("");
    }
  }

  function handleNodeDragEnd(locationId: string, point: NodePoint) {
    if (!effectiveEditable) return;
    void persistPositions([{ locationId, x: point.x, y: point.y }]);
  }

  function handleAutoArrange() {
    if (mapPreview) return;
    const next = autoPlacePositions(places, connections);
    setPositions(next);
    setFitSignal((v) => v + 1);
    void persistPositions(Object.entries(next).map(([locationId, ptVal]) => ({ locationId, x: ptVal.x, y: ptVal.y })));
  }

  function openNewConnection(sourceId?: string, targetId?: string) {
    if (!effectiveEditable || places.length < 2) return;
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
    void loadLocationHistory(saved.id);
    router.refresh();
  }

  function handleConnectionSaved(saved: LocationConnectionItem, isNew: boolean) {
    setConnections((prev) => (isNew ? [...prev, saved] : prev.map((row) => (row.id === saved.id ? saved : row))));
    setSelection({ kind: "edge", id: saved.id });
    setConnSeed(null);
    notifySuccess(t("connectionSaved"));
    void loadMapHistory();
    router.refresh();
  }

  async function handleApprovePlace(place: PlaceNodeItem) {
    try {
      const res = await fetch(`/api/v1/location-versions/${encodeURIComponent(place.versionId)}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: place.versionRevision }),
      });
      if (!res.ok) {
        notifyError(t("saveFailed"));
        return;
      }
      setPlaces((prev) => prev.map((row) => (
        row.id === place.id ? { ...row, approved: true, versionRevision: row.versionRevision + 1 } : row
      )));
      notifySuccess(t("placeApproved"));
      router.refresh();
    } catch {
      notifyError(t("saveFailed"));
    }
  }

  async function confirmDeletePlace() {
    if (!deletePlaceTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/v1/locations/${encodeURIComponent(deletePlaceTarget.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        return json?.error?.code === "LOCATION_IN_USE" ? t("locationInUseError") : t("saveFailed");
      }
      const deletedId = deletePlaceTarget.id;
      setPlaces((prev) => prev.filter((row) => row.id !== deletedId));
      setConnections((prev) => prev.filter((row) => row.sourceLocationId !== deletedId && row.targetLocationId !== deletedId));
      if (selection.kind === "node" && selection.id === deletedId) setSelection({ kind: "none" });
      setDeletePlaceTarget(null);
      notifySuccess(t("placeDeleted"));
      void loadMapHistory();
      router.refresh();
    } catch {
      return t("saveFailed");
    } finally {
      setDeleting(false);
    }
  }

  async function confirmDeleteConnection() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/v1/universes/${universeId}/place-connections/${deleteTarget.id}`, { method: "DELETE" });
      if (!res.ok) {
        return t("saveFailed");
      }
      setConnections((prev) => prev.filter((row) => row.id !== deleteTarget.id));
      if (selection.kind === "edge" && selection.id === deleteTarget.id) setSelection({ kind: "none" });
      setDeleteTarget(null);
      notifySuccess(t("connectionDeleted"));
      void loadMapHistory();
      router.refresh();
    } catch {
      return t("saveFailed");
    } finally {
      setDeleting(false);
    }
  }

  const hasFilters = Boolean(search.trim()) || typeFilter !== "all" || categoryFilter !== "all" || storyFilter !== "all";
  const pagedPlaces = useClientPagination(visiblePlaces, 12);

  return (
    <section className={relCss.workspace}>
      <header className={relCss.toolbar} data-tour="places-toolbar">
        <div className={relCss.toolbarTitle}>
          <Icon name="mapPin" size={18} />
          <h1>{t("title")}</h1>
        </div>

        <div className={css.viewToggle} role="group" aria-label={t("title")}>
          <button type="button" className={css.viewBtn} aria-pressed={view === "map"} onClick={() => pushLocal({ view: null })}>
            <Icon name="network" size={14} />{t("mapView")}
          </button>
          <button type="button" className={css.viewBtn} aria-pressed={view === "list"} onClick={() => pushLocal({ view: "list" })}>
            <Icon name="list" size={14} />{t("listView")}
          </button>
        </div>

        <div className={relCss.toolbarFilters}>
          <div className={relCss.searchWrap}>
            <Icon name="search" size={14} />
            <BrowseSearchInput key={searchReset} className={relCss.searchInput} query={search} onSearch={updateSearch}
              placeholder={t("searchPlaceholder")} label={t("searchPlaceholder")} />
          </div>

          <select className={relCss.filterSelect} aria-label={t("placeType")} value={typeFilter}
            onChange={(e) => pushLocal({ type: e.target.value === "all" ? null : e.target.value }, true)}>
            <option value="all">{t("allTypes")}</option>
            {allPlaceTypes.map((kind) => <option key={kind} value={kind}>{placeTypeLabel(kind)}</option>)}
          </select>

          <select className={relCss.filterSelect} aria-label={t("category")} value={categoryFilter}
            onChange={(e) => pushLocal({ category: e.target.value === "all" ? null : e.target.value }, true)}>
            <option value="all">{t("allCategories")}</option>
            {allConnCategories.map((cat) => <option key={cat} value={cat}>{connCategoryLabel(cat)}</option>)}
          </select>

          {stories.length > 0 && (
            <select className={relCss.filterSelect} aria-label={t("linkedStories")} value={storyFilter}
              onChange={(e) => pushLocal({ story: e.target.value === "all" ? null : e.target.value }, true)}>
              <option value="all">{t("allEpisodes")}</option>
              {stories.map((st) => <option key={st.value} value={st.value}>{st.label}</option>)}
            </select>
          )}

          {hasFilters && (
            <button type="button" className={relCss.btn}
              onClick={() => { setSearchReset((value) => value + 1); pushLocal({ q: null, type: null, category: null, story: null }, true); }}>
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
          {editable && isOwner && (
            <button type="button" className={relCss.btn} onClick={() => setAiOpen(true)}>
              <Icon name="sparkles" size={14} />{ai("generatePlace")}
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
        <div className={relCss.emptyWrap}>
          <StudioHubEmpty
            icon="mapPin"
            title={t("emptyTitle")}
            description={t("emptyBody")}
            action={editable ? (
              <button type="button" className={relCss.primaryBtn} onClick={() => setPlaceDialog({ open: true, editing: null })}>
                <Icon name="plus" size={15} />{t("addPlace")}
              </button>
            ) : undefined}
          />
        </div>
      ) : (
        <ResizableColumns
          storageKey="places"
          center={
            <div data-tour="places-stage" style={{ display: "grid", gridTemplateRows: mapPreview ? "auto minmax(0, 1fr)" : "minmax(0, 1fr)", height: "100%", minHeight: 0 }}>
              {mapPreview && (
                <div style={{ padding: "10px 14px", background: "var(--studio-bg)", borderBottom: "1px solid var(--studio-border)" }}>
                  <HistoryPreviewBanner
                    versionNumber={mapPreview.versionNumber}
                    subtitle={pt("historyPreviewMapHint")}
                    editable={editable}
                    onExit={() => setMapPreview(null)}
                  />
                </div>
              )}
              {visiblePlaces.length === 0 ? (
                <div className={relCss.canvasEmptyWrap}>
                  <StudioHubEmpty
                    embedded
                    icon="search"
                    title={t("noMatches")}
                    action={hasFilters ? (
                      <button
                        type="button"
                        className={relCss.btn}
                        onClick={() => { setSearchReset((value) => value + 1); pushLocal({ q: null, type: null, category: null, story: null }, true); }}
                      >
                        {t("clearFilters")}
                      </button>
                    ) : undefined}
                  />
                </div>
              ) : view === "map" ? (
                <PlaceCanvas
                  nodes={visiblePlaces}
                  edges={filteredConnections}
                  positions={effectivePositions}
                  editable={effectiveEditable}
                  creativeConfig={creativeConfig}
                  selectedNodeId={selection.kind === "node" ? selection.id : null}
                  selectedEdgeId={selection.kind === "edge" ? selection.id : null}
                  fitSignal={fitSignal}
                  onPositionsChange={(next) => {
                    if (!mapPreview) setPositions(next);
                  }}
                  onNodeDragEnd={handleNodeDragEnd}
                  onSelectNode={(id) => setSelection({ kind: "node", id })}
                  onSelectEdge={(id) => setSelection({ kind: "edge", id })}
                  onClearSelection={() => setSelection({ kind: "none" })}
                  onConnectPlaces={(sourceId, targetId) => openNewConnection(sourceId, targetId)}
                />
              ) : (
                <div className={css.listStage}>
                  <div className={css.placeGrid}>
                    {pagedPlaces.items.map((pl) => (
                      <button
                        key={pl.id}
                        type="button"
                        className={css.placeCard}
                        data-selected={selection.kind === "node" && selection.id === pl.id || undefined}
                        onClick={() => setSelection({ kind: "node", id: pl.id })}
                      >
                        <div className={css.placeCardBody}>
                          <div className={css.placeCardMedia} data-empty={!pl.imageId || undefined}>
                            <Still id={pl.imageId} alt={pl.name} icon="mapPin" />
                          </div>
                          <div className={css.placeCardHead}>
                            <h3>{pl.name}</h3>
                            <span className={css.placeTypeLabel}>{placeTypeLabel(pl.placeProfile.placeType)}</span>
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
                  <StudioPagination
                    local
                    page={pagedPlaces.pagination.page}
                    totalPages={pagedPlaces.pagination.totalPages}
                    total={pagedPlaces.pagination.total}
                    pageSize={pagedPlaces.pagination.pageSize}
                    itemCount={pagedPlaces.items.length}
                  />
                </div>
              )}
            </div>
          }
          right={[
            {
              id: "inspector",
              tourId: "places-inspector",
              title: t("overviewHeading"),
              icon: "sliders",
              defaultWidth: 360,
              minWidth: 260,
              maxWidth: 540,
              defaultHeightRatio: 0.58,
              padded: false,
              content: (
                <div style={{ height: "100%" }}>
                  <PlacePanel
                    universeId={universeId}
                    provider={provider}
                    videoTestAllowed={aiCapabilities?.video ?? true}
                    path={path}
                    editable={effectiveEditable}
                    isOwner={isOwner}
                    creativeConfig={creativeConfig}
                    connectionsByPlace={connectionsByPlace}
                    places={places}
                    connections={effectiveConnections}
                    filteredConnections={filteredConnections}
                    characters={characters}
                    stories={stories}
                    images={images}
                    selection={selection}
                    locationPreview={locationPreview}
                    onExitLocationPreview={() => setLocationPreview(null)}
                    onSelectEdge={(id) => setSelection({ kind: "edge", id })}
                    onSelectNode={(id) => setSelection({ kind: "node", id })}
                    onPlaceUpdated={(updated) => handlePlaceSaved(updated, false)}
                    onApprovePlace={(place) => void handleApprovePlace(place)}
                    onDeletePlace={(place) => setDeletePlaceTarget(place)}
                    onEditConnection={(conn) => setConnSeed({
                      sourceLocationId: conn.sourceLocationId,
                      targetLocationId: conn.targetLocationId,
                      editing: conn,
                    })}
                    onDeleteConnection={(conn) => setDeleteTarget(conn)}
                  />
                </div>
              ),
            },
            {
              id: "history",
              tourId: "places-history",
              title: pt("historyPanel"),
              icon: "history",
              padded: true,
              content: (
                <div>
                  {selectedPlace ? (
                    <EntityHistoryPanel
                      key={`loc-${selectedPlace.id}`}
                      compact
                      contextLabel={selectedPlace.name}
                      entries={locationHistory}
                      loading={locationHistoryLoading}
                      editable={editable}
                      previewId={locationPreview?.id ?? null}
                      restorePath={(historyId) => `/api/v1/locations/${encodeURIComponent(selectedPlace.id)}/history/${encodeURIComponent(historyId)}/restore`}
                      onSelectPreview={(entry) => setLocationPreview(entry)}
                      onRestored={async () => {
                        setLocationPreview(null);
                        await loadLocationHistory(selectedPlace.id);
                        router.refresh();
                      }}
                    />
                  ) : (
                    <EntityHistoryPanel
                      key="place-map"
                      compact
                      contextLabel={pt("placesMapHistoryLabel")}
                      entries={mapHistory}
                      loading={mapHistoryLoading}
                      editable={editable}
                      previewId={mapPreview?.id ?? null}
                      restorePath={(historyId) => `/api/v1/universes/${encodeURIComponent(universeId)}/places/history/${encodeURIComponent(historyId)}/restore`}
                      onSelectPreview={(entry) => {
                        setMapPreview(entry);
                        setFitSignal((v) => v + 1);
                      }}
                      onRestored={async (json) => {
                        const payload = json as { data?: { connections?: LocationConnectionItem[]; positions?: GraphPositionRecord } } | null;
                        if (payload?.data?.connections) {
                          setConnections(payload.data.connections);
                        }
                        if (payload?.data?.positions) {
                          setPositions(applyMapPositions(payload.data.positions));
                          setFitSignal((v) => v + 1);
                        }
                        setMapPreview(null);
                        setSelection({ kind: "none" });
                        await loadMapHistory();
                        router.refresh();
                      }}
                    />
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      {placeDialog.open && (
        <PlaceDialog
          key={placeDialog.editing ? `${placeDialog.editing.id}-${placeDialog.editing.placeRevision}` : "new-place"}
          universeId={universeId}
          creativeConfig={creativeConfig}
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
          creativeConfig={creativeConfig}
          places={places}
          stories={stories}
          seed={connSeed}
          onClose={() => setConnSeed(null)}
          onSaved={handleConnectionSaved}
        />
      )}

      {deleteTarget && (
        <ConfirmationDialog
          title={t("deleteConnectionTitle")}
          message={t("deleteConnectionBody", {
            label: deleteTarget.label,
            source: placeNameMap.get(deleteTarget.sourceLocationId) ?? "",
            target: placeNameMap.get(deleteTarget.targetLocationId) ?? "",
          })}
          label={t("deleteConnection")}
          cancelLabel={t("cancel")}
          onClose={() => setDeleteTarget(null)}
          onConfirm={confirmDeleteConnection}
        />
      )}

      {deletePlaceTarget && (
        <ConfirmationDialog
          title={t("deletePlaceTitle")}
          message={t("deletePlaceBody", { name: deletePlaceTarget.name })}
          label={t("deletePlace")}
          cancelLabel={t("cancel")}
          onClose={() => setDeletePlaceTarget(null)}
          onConfirm={confirmDeletePlace}
        />
      )}

      {editable && isOwner && (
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
          promptExpandAvailable={aiCapabilities?.promptExpand ?? true}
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
            const nextRefs = [assetId, ...picked.referenceImageIds.filter((refId) => refId !== assetId)].slice(0, 6);
            const nextDetails = { ...picked.details, referenceImageIds: nextRefs };
            const res = await fetch(`/api/v1/locations/${picked.id}/versions`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ description: picked.description, imageId: assetId, details: nextDetails }),
            }).catch(() => null);
            if (!res || !res.ok) {
              notifyError(ai("jobFailed"));
              return;
            }
            setPlaces((prev) => prev.map((row) => (
              row.id === picked.id ? { ...row, imageId: assetId, referenceImageIds: nextRefs, details: nextDetails } : row
            )));
            notifySuccess(ai("drawer.appliedSuccess"));
            setAiOpen(false);
            router.refresh();
          }}
        />
      )}
    </section>
  );
}
