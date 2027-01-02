"use client";

import { useRouter } from "next/navigation";
import { Suspense, useMemo, useState, type FormEvent, type MouseEvent } from "react";
import { useTranslations } from "next-intl";
import { BrowseGallery } from "@/app/browse-gallery";
import { BrowseLink } from "@/app/browse-link";
import { BrowseLayoutToggle } from "@/app/browse-layout-toggle";
import { useBrowseUrl } from "@/app/browse-url";
import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { StudioPagination } from "@/app/studio-pagination";
import { Tooltip } from "@/app/studio-tooltip";
import dialogStyles from "@/app/dialog.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import { Still } from "../creative-ui";
import { AssetPreviewDialog, type PreviewAssetItem } from "./asset-preview-dialog";
import { AssetSearch } from "./asset-search";
import prodCss from "../production.module.css";
import css from "./assets.module.css";

export type AssetTypeTab = {
  key: string;
  label: string;
  active: boolean;
};

export type ActiveAssetFilter = {
  key: "source" | "tag" | "approved";
  label: string;
};

export type AssetPaginationInfo = {
  page: number;
  totalPages: number;
  total: number;
  limit: number;
};

export function AssetGalleryStage({
  universeId,
  items,
  currentAssetId,
  currentPreviewItem,
  previewId,
  onPreviewIdChange,
  typeTabs,
  searchInitial,
  activeFilters,
  folders,
  archivedView,
  editable,
  isOwner = false,
  canInpaint,
  provider = "mock",
  pagination,
  copy,
  loadingLabel,
  generationMockLabel,
  approvedLabel,
  draftLabel,
}: {
  universeId: string;
  items: PreviewAssetItem[];
  currentAssetId: string | null;
  currentPreviewItem: PreviewAssetItem | null;
  previewId: string | null;
  onPreviewIdChange: (id: string | null) => void;
  typeTabs: AssetTypeTab[];
  searchInitial: string;
  activeFilters: ActiveAssetFilter[];
  folders: string[];
  archivedView: boolean;
  editable: boolean;
  isOwner?: boolean;
  canInpaint?: boolean;
  provider?: "mock" | "live";
  pagination: AssetPaginationInfo;
  copy: typeof messages.assets;
  loadingLabel: string;
  generationMockLabel: string;
  approvedLabel: string;
  draftLabel: string;
}) {
  const router = useRouter();
  const tAssets = useTranslations("assets");
  const tProd = useTranslations("production");
  const dCopy = useTranslations("dialogs");
  const { params, push } = useBrowseUrl();
  const list = params.get("layout") === "list";

  const itemIdsKey = items.map((item) => item.id).join(",");
  const [prevItemIdsKey, setPrevItemIdsKey] = useState(itemIdsKey);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"" | "zip" | "approve" | "archive" | "restore" | "move" | "delete" | "collage">("");
  const [moveOpen, setMoveOpen] = useState(false);
  const [folderDraft, setFolderDraft] = useState("");
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  if (itemIdsKey !== prevItemIdsKey) {
    setPrevItemIdsKey(itemIdsKey);
    const valid = new Set(items.map((item) => item.id));
    setSelectedIds((prev) => prev.filter((id) => valid.has(id)));
  }

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedItems = useMemo(() => items.filter((item) => selectedSet.has(item.id)), [items, selectedSet]);
  const allSelected = items.length > 0 && selectedIds.length === items.length;
  const hasDraftSelected = selectedItems.some((item) => !item.approved && !item.archived);
  const collageCandidateIds = useMemo(
    () =>
      selectedItems
        .filter((item) => item.assetType === "image" && item.approved && !item.archived)
        .map((item) => item.id),
    [selectedItems],
  );
  const canBuildCollage =
    isOwner && editable && !archivedView && collageCandidateIds.length >= 2 && collageCandidateIds.length <= 4
    && collageCandidateIds.length === selectedItems.length;

  const previewItems = useMemo(() => {
    if (currentPreviewItem && !items.some((item) => item.id === currentPreviewItem.id)) {
      return [currentPreviewItem, ...items];
    }
    return items;
  }, [items, currentPreviewItem]);

  function toggleOne(id: string, shiftKey = false) {
    if (shiftKey && lastSelectedId && lastSelectedId !== id) {
      const start = items.findIndex((item) => item.id === lastSelectedId);
      const end = items.findIndex((item) => item.id === id);
      if (start >= 0 && end >= 0) {
        const [from, to] = start < end ? [start, end] : [end, start];
        const rangeIds = items.slice(from, to + 1).map((item) => item.id);
        setSelectedIds((prev) => Array.from(new Set([...prev, ...rangeIds])).slice(0, 50));
        setLastSelectedId(id);
        return;
      }
    }
    setSelectedIds((prev) => (
      prev.includes(id)
        ? prev.filter((item) => item !== id)
        : prev.length >= 50
          ? prev
          : [...prev, id]
    ));
    setLastSelectedId(id);
  }

  function toggleSelectAll() {
    if (allSelected) {
      setSelectedIds([]);
      setLastSelectedId(null);
    } else {
      setSelectedIds(items.slice(0, 50).map((item) => item.id));
    }
  }

  async function downloadSelectedZip() {
    if (!selectedIds.length || busyAction) return;
    setBusyAction("zip");
    try {
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/assets/zip`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds }),
      });
      if (!res.ok) {
        notifyError(copy.downloadZipFailed);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `kisalora-assets-${selectedIds.length}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      notifyError(copy.downloadZipFailed);
    } finally {
      setBusyAction("");
    }
  }

  async function buildCollage() {
    if (!canBuildCollage || busyAction) return;
    setBusyAction("collage");
    try {
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/collage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assetIds: collageCandidateIds }),
      });
      if (!res.ok) {
        notifyError(copy.collageFailed);
        return;
      }
      notifySuccess(copy.collageCreated);
      setSelectedIds([]);
      setLastSelectedId(null);
      router.refresh();
    } catch {
      notifyError(copy.collageFailed);
    } finally {
      setBusyAction("");
    }
  }

  async function runBulk(
    action: "approve" | "archive" | "restore" | "move" | "delete",
    folder?: string,
  ) {
    if (!selectedIds.length || busyAction) return;
    setBusyAction(action);
    try {
      const payload = action === "move"
        ? { action, ids: selectedIds, folder: (folder ?? "").trim() }
        : { action, ids: selectedIds };
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/assets/bulk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        notifyError(action === "delete" ? copy.deletePermanentFailed : copy.bulkFailed);
        return;
      }
      const json = (await res.json()) as {
        data?: { updated: number; skipped: number; blockedIds: string[] };
      };
      const updated = json.data?.updated ?? 0;
      const blocked = json.data?.blockedIds?.length ?? 0;

      if ((action === "archive" || action === "delete") && blocked > 0 && updated === 0) {
        notifyError(action === "delete" ? copy.deletePermanentInUse : copy.bulkAllBlocked);
      } else if ((action === "archive" || action === "delete") && blocked > 0) {
        notifySuccess(tAssets("bulkPartialBlocked", { updated, blocked }));
      } else if (updated === 0) {
        notifySuccess(copy.bulkNoneChanged);
      } else {
        notifySuccess(tAssets("bulkDone", { count: updated }));
      }

      setArchiveConfirmOpen(false);
      setDeleteConfirmOpen(false);
      setMoveOpen(false);
      setSelectedIds([]);
      setLastSelectedId(null);
      router.refresh();
    } catch {
      notifyError(copy.bulkFailed);
    } finally {
      setBusyAction("");
    }
  }

  function handleMoveSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runBulk("move", folderDraft);
  }

  function handleSelectClick(event: MouseEvent<HTMLButtonElement>, id: string) {
    event.preventDefault();
    event.stopPropagation();
    toggleOne(id, event.shiftKey);
  }

  return (
    <div className={prodCss.stage} data-tour="assets-gallery">
      <div className={prodCss.stack}>
        <div className={css.centerToolbar}>
          <nav className={prodCss.tabs} aria-label={copy.mediaType}>
            {typeTabs.map((tab) => (
              <BrowseLink
                key={tab.key}
                className={prodCss.tab}
                changes={{ type: tab.key === "all" ? null : tab.key, audioCategory: null, asset: null }}
                resetCursor
                aria-current={tab.active || undefined}
              >
                {tab.label}
              </BrowseLink>
            ))}
          </nav>

          <Suspense
            fallback={(
              <ContentSkeleton className={prodCss.searchLoading} label={loadingLabel}>
                <SkeletonBlock className={prodCss.searchLoadingBlock} />
              </ContentSkeleton>
            )}
          >
            <AssetSearch initial={searchInitial} label={copy.search} placeholder={copy.searchPlaceholder} />
          </Suspense>
          <BrowseLayoutToggle />
        </div>

        {activeFilters.length > 0 && (
          <div className={css.activeFiltersRow}>
            {activeFilters.map((chip) => (
              <span key={chip.key} className={css.filterChip}>
                <span>{chip.label}</span>
                <Tooltip content={copy.resetFilters} side="top">
                  <button
                    type="button"
                    className={css.filterChipBtn}
                    aria-label={copy.resetFilters}
                    onClick={() => push({ [chip.key]: null, asset: null }, true)}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </Tooltip>
              </span>
            ))}
            <button
              type="button"
              className={css.resetFiltersBtn}
              onClick={() => push({ source: null, tag: null, approved: null, asset: null }, true)}
            >
              {copy.resetFilters}
            </button>
          </div>
        )}

        {selectedIds.length > 0 && (
          <div className={css.bulkBar} role="region" aria-label={tAssets("selectedCount", { count: selectedIds.length })}>
            <div className={css.bulkLeft}>
              <span className={css.bulkCount}>
                <Icon name="check" size={13} />
                {tAssets("selectedCount", { count: selectedIds.length })}
              </span>
              <button
                type="button"
                className={css.bulkBtn}
                disabled={Boolean(busyAction)}
                onClick={toggleSelectAll}
              >
                {allSelected ? copy.clearSelection : copy.selectAll}
              </button>
            </div>

            <div className={css.bulkActions}>
              <button
                type="button"
                className={css.bulkBtnPrimary}
                disabled={Boolean(busyAction)}
                onClick={() => void downloadSelectedZip()}
              >
                <Icon name="download" size={14} />
                <span>{busyAction === "zip" ? copy.downloadingZip : copy.downloadZip}</span>
              </button>

              {editable && !archivedView && hasDraftSelected && (
                <button
                  type="button"
                  className={css.bulkBtn}
                  disabled={Boolean(busyAction)}
                  onClick={() => void runBulk("approve")}
                >
                  <Icon name="check" size={14} />
                  <span>{copy.approveAll}</span>
                </button>
              )}

              {editable && (
                <button
                  type="button"
                  className={css.bulkBtn}
                  disabled={Boolean(busyAction)}
                  onClick={() => {
                    setFolderDraft("");
                    setMoveOpen(true);
                  }}
                >
                  <Icon name="folder" size={14} />
                  <span>{copy.moveFolder}</span>
                </button>
              )}

              {canBuildCollage && (
                <button
                  type="button"
                  className={css.bulkBtn}
                  disabled={Boolean(busyAction)}
                  onClick={() => void buildCollage()}
                >
                  <Icon name="grid" size={14} />
                  <span>{busyAction === "collage" ? copy.buildingCollage : copy.buildCollage}</span>
                </button>
              )}

              {editable && (archivedView ? (
                <>
                  <button
                    type="button"
                    className={css.bulkBtn}
                    disabled={Boolean(busyAction)}
                    onClick={() => void runBulk("restore")}
                  >
                    <Icon name="history" size={14} />
                    <span>{copy.restoreAll}</span>
                  </button>
                  <button
                    type="button"
                    className={css.bulkBtnDanger}
                    disabled={Boolean(busyAction)}
                    onClick={() => setDeleteConfirmOpen(true)}
                  >
                    <Icon name="trash" size={14} />
                    <span>{copy.deletePermanentAll}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className={css.bulkBtnDanger}
                  disabled={Boolean(busyAction)}
                  onClick={() => setArchiveConfirmOpen(true)}
                >
                  <Icon name="archive" size={14} />
                  <span>{copy.archiveAll}</span>
                </button>
              ))}

              <Tooltip content={copy.clearSelection} side="top">
                <button
                  type="button"
                  className={css.bulkBtn}
                  disabled={Boolean(busyAction)}
                  aria-label={copy.clearSelection}
                  onClick={() => {
                    setSelectedIds([]);
                    setLastSelectedId(null);
                  }}
                >
                  <Icon name="close" size={14} />
                </button>
              </Tooltip>
            </div>
          </div>
        )}

        <BrowseGallery
          list={list}
          className={`${css.assetGallery} ${selectedIds.length > 0 ? css.gallerySelecting : ""}`}
        >
          {items.map((row) => {
            const isSelected = selectedSet.has(row.id);
            return (
              <div
                key={row.id}
                className={css.cardShell}
                data-selected={isSelected || undefined}
              >
                <Tooltip content={tAssets("selectAsset", { name: row.name })} side="top">
                  <button
                    type="button"
                    className={css.selectToggle}
                    aria-pressed={isSelected}
                    aria-label={tAssets("selectAsset", { name: row.name })}
                    onClick={(e) => handleSelectClick(e, row.id)}
                  >
                    {isSelected && <Icon name="check" size={14} />}
                  </button>
                </Tooltip>

                <Tooltip content={copy.previewLarge} side="top">
                  <button
                    type="button"
                    className={css.previewTrigger}
                    aria-label={copy.preview}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onPreviewIdChange(row.id);
                    }}
                  >
                    <Icon name="expand" size={13} />
                  </button>
                </Tooltip>

                <BrowseLink
                  className={prodCss.tile}
                  changes={{ asset: row.id }}
                  aria-current={currentAssetId === row.id || undefined}
                  prefetch={false}
                >
                  <span className={prodCss.frame}>
                    {row.assetType === "image" ? (
                      <Still id={row.id} alt="" />
                    ) : row.assetType === "video" ? (
                      <video muted preload="metadata" src={`/api/v1/assets/${row.id}/content`} />
                    ) : (
                      <Icon name="audio" size={34} />
                    )}

                  </span>
                  <strong className={prodCss.ellipsis}>{row.name}</strong>
                  <small className={css.assetMeta}>
                    {copy[row.assetType]}{row.durationLabel ? ` · ${row.durationLabel}` : ""} ·
                    {row.mock ? ` ${generationMockLabel} · ` : " "}
                    {row.approved ? approvedLabel : draftLabel}
                  </small>
                </BrowseLink>
              </div>
            );
          })}
        </BrowseGallery>

        {!items.length && (
          <StudioHubEmpty
            icon="search"
            title={copy.title}
            description={copy.noResults}
            action={activeFilters.length > 0 || Boolean(params.get("q")) ? (
              <button
                type="button"
                className={prodCss.btn}
                onClick={() => push({ q: null, source: null, tag: null, approved: null, asset: null }, true)}
              >
                {copy.resetFilters}
              </button>
            ) : undefined}
          />
        )}

        <StudioPagination
          page={pagination.page}
          totalPages={pagination.totalPages}
          total={pagination.total}
          pageSize={pagination.limit}
          itemCount={items.length}
          clearParams={["asset"]}
        />
      </div>

      <AssetPreviewDialog
        universeId={universeId}
        items={previewItems}
        activeId={previewId}
        currentInspectorId={currentAssetId}
        selectedIds={selectedSet}
        copy={copy}
        approvedLabel={approvedLabel}
        draftLabel={draftLabel}
        canInpaint={canInpaint ?? (isOwner && editable)}
        provider={provider}
        onClose={() => onPreviewIdChange(null)}
        onNavigate={(nextId) => onPreviewIdChange(nextId)}
        onToggleSelect={(id) => toggleOne(id)}
      />

      <StudioActionDialog
        open={moveOpen}
        busy={busyAction === "move"}
        title={tAssets("moveFolderTitle", { count: selectedIds.length })}
        description={copy.moveFolderHint}
        onClose={() => setMoveOpen(false)}
      >
        <form className={prodCss.stack} onSubmit={handleMoveSubmit}>
          <label>
            <FieldCaption>{tProd("folder")}</FieldCaption>
            <input
              value={folderDraft}
              maxLength={80}
              disabled={busyAction === "move"}
              placeholder={copy.folderPlaceholder}
              onChange={(e) => setFolderDraft(e.target.value)}
            />
          </label>
          {folders.length > 0 && (
            <div className={css.folderQuickList}>
              {folders.map((folder) => (
                <button
                  key={folder}
                  type="button"
                  className={css.folderQuickChip}
                  disabled={busyAction === "move"}
                  onClick={() => setFolderDraft(folder)}
                >
                  {folder}
                </button>
              ))}
            </div>
          )}
          <div className={dialogStyles.actions}>
            <button
              type="button"
              className={prodCss.btn}
              disabled={busyAction === "move"}
              onClick={() => setMoveOpen(false)}
            >
              {dCopy("cancel")}
            </button>
            <button
              type="submit"
              className={prodCss.primary}
              disabled={busyAction === "move"}
            >
              <Icon name="folder" size={14} />
              {copy.moveFolderConfirm}
            </button>
          </div>
        </form>
      </StudioActionDialog>

      <StudioActionDialog
        open={archiveConfirmOpen}
        busy={busyAction === "archive"}
        title={tAssets("archiveConfirmTitle", { count: selectedIds.length })}
        description={copy.archiveConfirmBody}
        onClose={() => setArchiveConfirmOpen(false)}
      >
        <div className={dialogStyles.actions}>
          <button
            type="button"
            className={prodCss.btn}
            disabled={busyAction === "archive"}
            onClick={() => setArchiveConfirmOpen(false)}
          >
            {dCopy("cancel")}
          </button>
          <button
            type="button"
            className={dialogStyles.destructive}
            disabled={busyAction === "archive"}
            onClick={() => void runBulk("archive")}
          >
            <Icon name="archive" size={14} />
            {copy.archiveAll}
          </button>
        </div>
      </StudioActionDialog>

      <StudioActionDialog
        open={deleteConfirmOpen}
        busy={busyAction === "delete"}
        title={tAssets("deletePermanentTitle", { count: selectedIds.length })}
        description={copy.deletePermanentBody}
        onClose={() => setDeleteConfirmOpen(false)}
      >
        <div className={dialogStyles.actions}>
          <button
            type="button"
            className={prodCss.btn}
            disabled={busyAction === "delete"}
            onClick={() => setDeleteConfirmOpen(false)}
          >
            {dCopy("cancel")}
          </button>
          <button
            type="button"
            className={dialogStyles.destructive}
            disabled={busyAction === "delete"}
            onClick={() => void runBulk("delete")}
          >
            <Icon name="trash" size={14} />
            {copy.deletePermanentAll}
          </button>
        </div>
      </StudioActionDialog>
    </div>
  );
}
