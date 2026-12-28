"use client";

import { BrowseSearchInput } from "@/app/browse-search-input";
import { useBrowseUrl } from "@/app/browse-url";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { Icon } from "@/app/studio-icon";
import { notifySuccess } from "@/lib/ui/toast";
import { StudioHubEmpty } from "../../hub/studio-hub-ui";
import type { EntityHistoryEntry } from "@/modules/history/entity-history";
import type { GraphPositionRecord, RelationshipMapHistorySnapshot } from "@/modules/history/graph-asset-history";
import {
  relationshipCategories,
  type GraphCharacterNode,
  type RelationshipItem,
} from "@/modules/story/relationship-contracts";
import type { EntityConnections } from "@/modules/universe/connections";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import type { Option } from "../creative-ui";
import { EntityHistoryPanel } from "../entity-history-panel";
import { ResizableColumns } from "../resizable-panels";
import { HistoryPreviewBanner } from "../studio-cards";
import { computeAutoLayout, computeInitialPositions, type NodePoint, type PositionMap } from "./graph-layout";
import { GraphCanvas } from "./graph-canvas";
import { RelationshipDialog, type RelationshipDraftSeed } from "./relationship-dialog";
import { RelationshipPanel } from "./relationship-panel";
import css from "./relationships.module.css";

type WorkspaceProps = {
  universeId: string;
  path: string;
  editable: boolean;
  creativeConfig: NormalizedCreativeConfig;
  connectionsByCharacter: Record<string, EntityConnections>;
  characters: GraphCharacterNode[];
  initialRelationships: RelationshipItem[];
  stories: Option[];
};

type Selection =
  | { kind: "none" }
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string };

export function RelationshipWorkspace({
  universeId, path, editable, creativeConfig, connectionsByCharacter,
  characters, initialRelationships, stories,
}: WorkspaceProps) {
  const t = useTranslations("relationships");
  const pt = useTranslations("production");
  const router = useRouter();
  const { params, pushLocal, replaceLocal } = useBrowseUrl();
  const [relationships, setRelationships] = useState<RelationshipItem[]>(initialRelationships);
  const [positions, setPositions] = useState<PositionMap>(() => computeInitialPositions(characters));


  const builtinCatSet = useMemo(() => new Set<string>(relationshipCategories), []);
  const allCategories = useMemo(() => Array.from(new Set<string>([
    ...relationshipCategories,
    ...creativeConfig.relationshipCategories.map((c) => c.slug),
    ...relationships.map((r) => r.category),
  ])), [creativeConfig.relationshipCategories, relationships]);
  const catLabel = useCallback((cat: string) => {
    const custom = creativeConfig.relationshipCategories.find((item) => item.slug === cat);
    if (custom) return custom.label;
    if (builtinCatSet.has(cat)) return t(`categories.${cat as (typeof relationshipCategories)[number]}`);
    return cat;
  }, [builtinCatSet, creativeConfig.relationshipCategories, t]);
  const search = (params.get("q") ?? "").trim().slice(0, 120);
  const categoryFilter = allCategories.find((kind) => kind === params.get("category")) ?? "all";
  const storyFilter = stories.find((story) => story.value === params.get("story"))?.value ?? "all";
  const [searchReset, setSearchReset] = useState(0);
  const updateSearch = useCallback((value: string) => replaceLocal({ q: value || null }, true), [replaceLocal]);
  const [dialogSeed, setDialogSeed] = useState<RelationshipDraftSeed | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RelationshipItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [layoutStatus, setLayoutStatus] = useState<"" | "saving" | "saved">("");
  const [fitSignal, setFitSignal] = useState(0);
  const [historyEntries, setHistoryEntries] = useState<EntityHistoryEntry<RelationshipMapHistorySnapshot>[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [previewEntry, setPreviewEntry] = useState<EntityHistoryEntry<RelationshipMapHistorySnapshot> | null>(null);
  const [prevInitialRels, setPrevInitialRels] = useState(initialRelationships);

  if (initialRelationships !== prevInitialRels) {
    setPrevInitialRels(initialRelationships);
    setRelationships(initialRelationships);
  }

  const selectedNode = params.get("character");
  const selectedEdge = params.get("relationship");
  const selection: Selection = selectedEdge && (previewEntry?.snapshot.relationships ?? relationships).some((item) => item.id === selectedEdge)
    ? { kind: "edge", id: selectedEdge }
    : selectedNode && characters.some((item) => item.id === selectedNode)
      ? { kind: "node", id: selectedNode }
      : { kind: "none" };
  const setSelection = useCallback((next: Selection) => pushLocal({
    character: next.kind === "node" ? next.id : null,
    relationship: next.kind === "edge" ? next.id : null,
  }), [pushLocal]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/relationships/history`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = (await res.json()) as { data?: EntityHistoryEntry<RelationshipMapHistorySnapshot>[] };
        setHistoryEntries(Array.isArray(json.data) ? json.data : []);
      }
    } catch {
      // Ignore transient history fetch errors
    } finally {
      setHistoryLoading(false);
    }
  }, [universeId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadHistory(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadHistory]);

  const applySnapshotPositions = useCallback(
    (snapPositions: GraphPositionRecord | undefined): PositionMap => {
      const mergedChars = characters.map((ch) => {
        const ptVal = snapPositions?.[ch.id];
        return ptVal ? { ...ch, graphX: ptVal.x, graphY: ptVal.y } : ch;
      });
      return computeInitialPositions(mergedChars);
    },
    [characters],
  );

  const effectiveRelationships = previewEntry ? previewEntry.snapshot.relationships : relationships;
  const effectivePositions = useMemo(
    () => (previewEntry ? applySnapshotPositions(previewEntry.snapshot.positions) : positions),
    [previewEntry, applySnapshotPositions, positions],
  );
  const effectiveEditable = editable && !previewEntry;

  const charName = useMemo(
    () => new Map(characters.map((ch) => [ch.id, ch.name])),
    [characters],
  );

  const filteredRelationships = useMemo(() => {
    const q = search.trim().toLowerCase();
    return effectiveRelationships.filter((rel) => {
      if (categoryFilter !== "all" && rel.category !== categoryFilter) return false;
      if (storyFilter !== "all" && !rel.storyLinks.some((link) => link.storyId === storyFilter)) return false;
      if (!q) return true;
      const source = (charName.get(rel.sourceCharacterId) ?? "").toLowerCase();
      const target = (charName.get(rel.targetCharacterId) ?? "").toLowerCase();
      return rel.label.toLowerCase().includes(q)
        || rel.reverseLabel.toLowerCase().includes(q)
        || rel.description.toLowerCase().includes(q)
        || source.includes(q)
        || target.includes(q);
    });
  }, [effectiveRelationships, categoryFilter, storyFilter, search, charName]);

  const visibleNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q && categoryFilter === "all" && storyFilter === "all") return characters;
    const connectedIds = new Set(filteredRelationships.flatMap((rel) => [rel.sourceCharacterId, rel.targetCharacterId]));
    return characters.filter((ch) => connectedIds.has(ch.id) || (q && ch.name.toLowerCase().includes(q)));
  }, [characters, filteredRelationships, search, categoryFilter, storyFilter]);

  async function persistPositions(entries: Array<{ characterId: string; x: number; y: number }>) {
    if (!effectiveEditable || !entries.length) return;
    setLayoutStatus("saving");
    try {
      const response = await fetch(`/api/v1/universes/${universeId}/relationships/layout`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ positions: entries }),
      });
      if (response.ok) {
        setLayoutStatus("saved");
        window.setTimeout(() => setLayoutStatus(""), 1800);
        void loadHistory();
      } else {
        setLayoutStatus("");
      }
    } catch {
      setLayoutStatus("");
    }
  }

  function handleNodeDragEnd(characterId: string, point: NodePoint) {
    if (!effectiveEditable) return;
    void persistPositions([{ characterId, x: point.x, y: point.y }]);
  }

  function handleAutoArrange() {
    if (previewEntry) return;
    const next = computeAutoLayout(characters, relationships);
    setPositions(next);
    setFitSignal((v) => v + 1);
    const entries = Object.entries(next).map(([characterId, ptVal]) => ({ characterId, x: ptVal.x, y: ptVal.y }));
    void persistPositions(entries);
  }

  function openNewDialog(sourceId?: string, targetId?: string) {
    if (!effectiveEditable || characters.length < 2) return;
    const first = sourceId ?? characters[0].id;
    const second = targetId && targetId !== first
      ? targetId
      : (characters.find((c) => c.id !== first)?.id ?? characters[1].id);
    setDialogSeed({ sourceCharacterId: first, targetCharacterId: second });
  }

  function handleSaved(item: RelationshipItem, isNew: boolean) {
    setRelationships((prev) => (isNew ? [...prev, item] : prev.map((row) => (row.id === item.id ? item : row))));
    setSelection({ kind: "edge", id: item.id });
    setDialogSeed(null);
    notifySuccess(isNew ? t("create") : t("save"));
    void loadHistory();
    router.refresh();
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const response = await fetch(`/api/v1/universes/${universeId}/relationships/${deleteTarget.id}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        setDeleteError(t("saveFailed"));
        return;
      }
      setRelationships((prev) => prev.filter((row) => row.id !== deleteTarget.id));
      if (selection.kind === "edge" && selection.id === deleteTarget.id) {
        setSelection({ kind: "none" });
      }
      setDeleteTarget(null);
      notifySuccess(t("delete"));
      void loadHistory();
      router.refresh();
    } catch {
      setDeleteError(t("saveFailed"));
    } finally {
      setDeleting(false);
    }
  }

  if (characters.length < 2) {
    return (
      <section className={css.workspace}>
        <header className={css.toolbar} data-tour="relationships-toolbar">
          <div className={css.toolbarTitle}>
            <Icon name="network" size={18} />
            <h1>{t("title")}</h1>
          </div>
        </header>
        <div className={css.emptyWrap}>
          <StudioHubEmpty
            icon="network"
            title={t("emptyTitle")}
            description={t("emptyBody")}
            action={
              <Link href={`${path}/characters`} className={css.primaryBtn}>
                {t("goToCharacters")}
              </Link>
            }
          />
        </div>
      </section>
    );
  }

  const hasFilters = Boolean(search.trim()) || categoryFilter !== "all" || storyFilter !== "all";

  return (
    <section className={css.workspace}>
      <header className={css.toolbar} data-tour="relationships-toolbar">
        <div className={css.toolbarTitle}>
          <Icon name="network" size={18} />
          <h1>{t("title")}</h1>
        </div>

        <div className={css.toolbarFilters}>
          <div className={css.searchWrap}>
            <Icon name="search" size={14} />
            <BrowseSearchInput key={searchReset} className={css.searchInput} query={search} onSearch={updateSearch}
              placeholder={t("searchPlaceholder")} label={t("searchPlaceholder")} />
          </div>

          <select
            className={css.filterSelect}
            aria-label={t("category")}
            value={categoryFilter}
            onChange={(e) => pushLocal({ category: e.target.value === "all" ? null : e.target.value }, true)}
          >
            <option value="all">{t("allCategories")}</option>
            {allCategories.map((cat) => (
              <option key={cat} value={cat}>{catLabel(cat)}</option>
            ))}
          </select>

          {stories.length > 0 && (
            <select
              className={css.filterSelect}
              aria-label={t("episode")}
              value={storyFilter}
              onChange={(e) => pushLocal({ story: e.target.value === "all" ? null : e.target.value }, true)}
            >
              <option value="all">{t("allEpisodes")}</option>
              {stories.map((st) => <option key={st.value} value={st.value}>{st.label}</option>)}
            </select>
          )}

          {hasFilters && (
            <button
              type="button"
              className={css.btn}
              onClick={() => { setSearchReset((value) => value + 1); pushLocal({ q: null, category: null, story: null }, true); }}
            >
              {t("clearFilters")}
            </button>
          )}
        </div>

        <div className={css.toolbarActions}>
          {layoutStatus && (
            <small style={{ color: "var(--studio-green)", marginInlineEnd: 4 }} role="status">
              {layoutStatus === "saving" ? t("savingLayout") : t("layoutSaved")}
            </small>
          )}
          <button type="button" className={css.btn} onClick={handleAutoArrange} disabled={Boolean(previewEntry)}>
            <Icon name="sparkles" size={14} />{t("autoLayout")}
          </button>
          {effectiveEditable && (
            <button type="button" className={css.primaryBtn} onClick={() => openNewDialog()}>
              <Icon name="plus" size={15} />{t("add")}
            </button>
          )}
        </div>
      </header>

      <ResizableColumns
        storageKey="relationships"
        center={
          <div data-tour="relationships-canvas" style={{ display: "grid", gridTemplateRows: previewEntry ? "auto minmax(0, 1fr)" : "minmax(0, 1fr)", height: "100%", minHeight: 0 }}>
            {previewEntry && (
              <div style={{ padding: "10px 14px", background: "var(--studio-bg)", borderBottom: "1px solid var(--studio-border)" }}>
                <HistoryPreviewBanner
                  versionNumber={previewEntry.versionNumber}
                  subtitle={pt("historyPreviewMapHint")}
                  editable={editable}
                  onExit={() => setPreviewEntry(null)}
                />
              </div>
            )}
            <GraphCanvas
              nodes={visibleNodes}
              edges={filteredRelationships}
              positions={effectivePositions}
              editable={effectiveEditable}
              selectedNodeId={selection.kind === "node" ? selection.id : null}
              selectedEdgeId={selection.kind === "edge" ? selection.id : null}
              fitSignal={fitSignal}
              onPositionsChange={(next) => {
                if (!previewEntry) setPositions(next);
              }}
              onNodeDragEnd={handleNodeDragEnd}
              onSelectNode={(id) => setSelection({ kind: "node", id })}
              onSelectEdge={(id) => setSelection({ kind: "edge", id })}
              onClearSelection={() => setSelection({ kind: "none" })}
              onConnectCharacters={(sourceId, targetId) => openNewDialog(sourceId, targetId)}
            />
          </div>
        }
        right={[
          {
            id: "inspector",
            title: t("overviewHeading"),
            icon: "sliders",
            defaultWidth: 360,
            minWidth: 260,
            maxWidth: 540,
            defaultHeightRatio: 0.58,
            padded: false,
            content: (
              <div data-tour="relationships-inspector" style={{ height: "100%" }}>
                <RelationshipPanel
                  universeId={universeId}
                  path={path}
                  editable={effectiveEditable}
                  creativeConfig={creativeConfig}
                  connectionsByCharacter={connectionsByCharacter}
                  characters={characters}
                  relationships={effectiveRelationships}
                  filteredRelationships={filteredRelationships}
                  stories={stories}
                  selection={selection}
                  onSelectEdge={(id) => setSelection({ kind: "edge", id })}
                  onSelectNode={(id) => setSelection({ kind: "node", id })}
                  onEdgeUpdated={(updated) => handleSaved(updated, false)}
                  onDeleteEdge={(edge) => { setDeleteError(""); setDeleteTarget(edge); }}
                />
              </div>
            ),
          },
          {
            id: "history",
            title: pt("historyPanel"),
            icon: "history",
            padded: true,
            content: (
              <div data-tour="relationships-history">
                <EntityHistoryPanel
                  compact
                  contextLabel={pt("relationshipsMapHistoryLabel")}
                  entries={historyEntries}
                  loading={historyLoading}
                  editable={editable}
                  previewId={previewEntry?.id ?? null}
                  restorePath={(historyId) => `/api/v1/universes/${encodeURIComponent(universeId)}/relationships/history/${encodeURIComponent(historyId)}/restore`}
                  onSelectPreview={(entry) => {
                    setPreviewEntry(entry);
                    setFitSignal((v) => v + 1);
                  }}
                  onRestored={async (json) => {
                    const payload = json as { data?: { relationships?: RelationshipItem[]; positions?: GraphPositionRecord } } | null;
                    if (payload?.data?.relationships) {
                      setRelationships(payload.data.relationships);
                    }
                    if (payload?.data?.positions) {
                      setPositions(applySnapshotPositions(payload.data.positions));
                      setFitSignal((v) => v + 1);
                    }
                    setPreviewEntry(null);
                    setSelection({ kind: "none" });
                    await loadHistory();
                    router.refresh();
                  }}
                />
              </div>
            ),
          },
        ]}
      />

      {dialogSeed && (
        <RelationshipDialog
          key={dialogSeed.editing?.id ?? `${dialogSeed.sourceCharacterId}-${dialogSeed.targetCharacterId}`}
          universeId={universeId}
          creativeConfig={creativeConfig}
          characters={characters}
          stories={stories}
          seed={dialogSeed}
          onClose={() => setDialogSeed(null)}
          onSaved={handleSaved}
        />
      )}

      {deleteTarget && (
        <ConfirmationDialog
          title={t("deleteTitle")}
          message={t("deleteBody", {
            label: deleteTarget.label,
            source: charName.get(deleteTarget.sourceCharacterId) ?? "",
            target: charName.get(deleteTarget.targetCharacterId) ?? "",
          })}
          label={t("delete")}
          cancelLabel={t("cancel")}
          error={deleteError || undefined}
          onClose={() => setDeleteTarget(null)}
          onConfirm={confirmDelete}
        />
      )}
    </section>
  );
}
