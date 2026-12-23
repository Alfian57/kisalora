"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import { notifySuccess } from "@/lib/ui/toast";
import {
  relationshipCategories,
  type GraphCharacterNode,
  type RelationshipCategory,
  type RelationshipItem,
} from "@/modules/story/relationship-contracts";
import type { Option } from "../creative-ui";
import { ResizableColumns } from "../resizable-panels";
import { computeAutoLayout, computeInitialPositions, type NodePoint, type PositionMap } from "./graph-layout";
import { GraphCanvas } from "./graph-canvas";
import { RelationshipDialog, type RelationshipDraftSeed } from "./relationship-dialog";
import { RelationshipPanel } from "./relationship-panel";
import css from "./relationships.module.css";

type WorkspaceProps = {
  universeId: string;
  path: string;
  editable: boolean;
  characters: GraphCharacterNode[];
  initialRelationships: RelationshipItem[];
  stories: Option[];
};

type Selection =
  | { kind: "none" }
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string };

export function RelationshipWorkspace({
  universeId, path, editable, characters, initialRelationships, stories,
}: WorkspaceProps) {
  const t = useTranslations("relationships");
  const router = useRouter();
  const [relationships, setRelationships] = useState<RelationshipItem[]>(initialRelationships);
  const [positions, setPositions] = useState<PositionMap>(() => computeInitialPositions(characters));
  const [selection, setSelection] = useState<Selection>({ kind: "none" });
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<RelationshipCategory | "all">("all");
  const [storyFilter, setStoryFilter] = useState<string>("all");
  const [dialogSeed, setDialogSeed] = useState<RelationshipDraftSeed | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RelationshipItem | null>(null);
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

  const charName = useMemo(
    () => new Map(characters.map((ch) => [ch.id, ch.name])),
    [characters],
  );

  const filteredRelationships = useMemo(() => {
    const q = search.trim().toLowerCase();
    return relationships.filter((rel) => {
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
  }, [relationships, categoryFilter, storyFilter, search, charName]);

  const visibleNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q && categoryFilter === "all" && storyFilter === "all") return characters;
    const connectedIds = new Set(filteredRelationships.flatMap((rel) => [rel.sourceCharacterId, rel.targetCharacterId]));
    return characters.filter((ch) => connectedIds.has(ch.id) || (q && ch.name.toLowerCase().includes(q)));
  }, [characters, filteredRelationships, search, categoryFilter, storyFilter]);

  async function persistPositions(entries: Array<{ characterId: string; x: number; y: number }>) {
    if (!editable || !entries.length) return;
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
      } else {
        setLayoutStatus("");
      }
    } catch {
      setLayoutStatus("");
    }
  }

  function handleNodeDragEnd(characterId: string, point: NodePoint) {
    void persistPositions([{ characterId, x: point.x, y: point.y }]);
  }

  function handleAutoArrange() {
    const next = computeAutoLayout(characters, relationships);
    setPositions(next);
    setFitSignal((v) => v + 1);
    const entries = Object.entries(next).map(([characterId, pt]) => ({ characterId, x: pt.x, y: pt.y }));
    void persistPositions(entries);
  }

  function openNewDialog(sourceId?: string, targetId?: string) {
    if (characters.length < 2) return;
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
        <header className={css.toolbar}>
          <div className={css.toolbarTitle}>
            <Icon name="network" size={18} />
            <h1>{t("title")}</h1>
          </div>
        </header>
        <div className={css.emptyState}>
          <Icon name="network" size={44} />
          <h2>{t("emptyTitle")}</h2>
          <p>{t("emptyBody")}</p>
          <Link className={css.primaryBtn} href={`${path}/characters`}>
            <Icon name="users" size={15} />{t("goToCharacters")}
          </Link>
        </div>
      </section>
    );
  }

  const hasFilters = Boolean(search.trim()) || categoryFilter !== "all" || storyFilter !== "all";

  return (
    <section className={css.workspace}>
      <header className={css.toolbar}>
        <div className={css.toolbarTitle}>
          <Icon name="network" size={18} />
          <h1>{t("title")}</h1>
        </div>

        <div className={css.toolbarFilters}>
          <div className={css.searchWrap}>
            <Icon name="search" size={14} />
            <input
              className={css.searchInput}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchPlaceholder")}
            />
          </div>

          <select
            className={css.filterSelect}
            aria-label={t("category")}
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as RelationshipCategory | "all")}
          >
            <option value="all">{t("allCategories")}</option>
            {relationshipCategories.map((cat) => (
              <option key={cat} value={cat}>{t(`categories.${cat}`)}</option>
            ))}
          </select>

          {stories.length > 0 && (
            <select
              className={css.filterSelect}
              aria-label={t("episode")}
              value={storyFilter}
              onChange={(e) => setStoryFilter(e.target.value)}
            >
              <option value="all">{t("allEpisodes")}</option>
              {stories.map((st) => <option key={st.value} value={st.value}>{st.label}</option>)}
            </select>
          )}

          {hasFilters && (
            <button
              type="button"
              className={css.btn}
              onClick={() => { setSearch(""); setCategoryFilter("all"); setStoryFilter("all"); }}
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
          <button type="button" className={css.btn} onClick={handleAutoArrange}>
            <Icon name="sparkles" size={14} />{t("autoLayout")}
          </button>
          {editable && (
            <button type="button" className={css.primaryBtn} onClick={() => openNewDialog()}>
              <Icon name="plus" size={15} />{t("add")}
            </button>
          )}
        </div>
      </header>

      <ResizableColumns
        storageKey="relationships"
        center={
          <GraphCanvas
            nodes={visibleNodes}
            edges={filteredRelationships}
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
            onConnectCharacters={(sourceId, targetId) => openNewDialog(sourceId, targetId)}
          />
        }
        right={{
          title: t("overviewHeading"),
          icon: "sliders",
          defaultWidth: 360,
          minWidth: 260,
          maxWidth: 540,
          padded: false,
          content: (
            <RelationshipPanel
              path={path}
              editable={editable}
              characters={characters}
              relationships={relationships}
              filteredRelationships={filteredRelationships}
              stories={stories}
              selection={selection}
              onSelectEdge={(id) => setSelection({ kind: "edge", id })}
              onSelectNode={(id) => setSelection({ kind: "node", id })}
              onEditEdge={(edge) => setDialogSeed({
                sourceCharacterId: edge.sourceCharacterId,
                targetCharacterId: edge.targetCharacterId,
                editing: edge,
              })}
              onDeleteEdge={(edge) => { setDeleteError(""); setDeleteTarget(edge); }}
              onAddFromNode={(characterId) => openNewDialog(characterId)}
            />
          ),
        }}
      />

      {dialogSeed && (
        <RelationshipDialog
          key={dialogSeed.editing?.id ?? `${dialogSeed.sourceCharacterId}-${dialogSeed.targetCharacterId}`}
          universeId={universeId}
          characters={characters}
          stories={stories}
          seed={dialogSeed}
          onClose={() => setDialogSeed(null)}
          onSaved={handleSaved}
        />
      )}

      <WorkspaceDialog
        ref={deleteDialogRef}
        busy={deleting}
        title={t("deleteTitle")}
        description={deleteTarget ? t("deleteBody", {
          label: deleteTarget.label,
          source: charName.get(deleteTarget.sourceCharacterId) ?? "",
          target: charName.get(deleteTarget.targetCharacterId) ?? "",
        }) : undefined}
        onClose={() => setDeleteTarget(null)}
      >
        {deleteError && <p className={dialogStyles.error} role="alert">{deleteError}</p>}
        <div className={dialogStyles.actions}>
          <button type="button" className={css.btn} onClick={() => setDeleteTarget(null)} disabled={deleting}>
            {t("cancel")}
          </button>
          <button type="button" className={dialogStyles.destructive} onClick={confirmDelete} disabled={deleting}>
            {t("delete")}
          </button>
        </div>
      </WorkspaceDialog>
    </section>
  );
}
