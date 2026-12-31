"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import type messages from "@/messages/en.json";
import type { EntityHistoryEntry } from "@/modules/history/entity-history";
import type { AssetHistorySnapshot } from "@/modules/history/graph-asset-history";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { EntityHistoryPanel } from "../entity-history-panel";
import { ResizableColumns } from "../resizable-panels";
import { HistoryPreviewBanner, StudioEmptyState } from "../studio-cards";
import {
  AssetGalleryStage,
  type ActiveAssetFilter,
  type AssetPaginationInfo,
  type AssetTypeTab,
} from "./asset-gallery-stage";
import { AssetMetadata } from "./asset-metadata";
import type { PreviewAssetItem } from "./asset-preview-dialog";
import css from "../production.module.css";
import assetsCss from "./assets.module.css";

type AssetInspectorData = {
  id: string;
  assetType: "image" | "video" | "audio";
  displayName: string;
  title: string;
  tags: string[];
  originPrompt: string;
  originProvider: string;
  archived: boolean;
  approved: boolean;
  folder: string;
  parentAssetId: string | null;
  metaLine: string;
};

export function AssetColumns({
  universeId,
  leftTitle,
  leftContent,
  galleryItems,
  currentPreviewItem,
  typeTabs,
  searchInitial,
  activeFilters,
  folders,
  archivedView,
  pagination,
  loadingLabel,
  generationMockLabel,
  approvedLabel,
  draftLabel,
  inspectorTitle,
  inspectorMediaSlot,
  inspectorActionsSlot,
  inspectorFooterSlot,
  currentAsset,
  parents,
  copy,
  editable,
  isOwner = false,
  canInpaint,
  provider = "mock",
}: {
  universeId: string;
  leftTitle: string;
  leftContent: ReactNode;
  galleryItems: PreviewAssetItem[];
  currentPreviewItem: PreviewAssetItem | null;
  typeTabs: AssetTypeTab[];
  searchInitial: string;
  activeFilters: ActiveAssetFilter[];
  folders: string[];
  archivedView: boolean;
  pagination: AssetPaginationInfo;
  loadingLabel: string;
  generationMockLabel: string;
  approvedLabel: string;
  draftLabel: string;
  inspectorTitle: string;
  inspectorMediaSlot: ReactNode;
  inspectorActionsSlot: ReactNode;
  inspectorFooterSlot: ReactNode;
  currentAsset: AssetInspectorData | null;
  parents: { id: string; name: string }[];
  copy: typeof messages.assets;
  editable: boolean;
  isOwner?: boolean;
  canInpaint?: boolean;
  provider?: "mock" | "live";
}) {
  const router = useRouter();
  const t = useTranslations("production");
  const [historyEntries, setHistoryEntries] = useState<EntityHistoryEntry<AssetHistorySnapshot>[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [previewEntry, setPreviewEntry] = useState<EntityHistoryEntry<AssetHistorySnapshot> | null>(null);
  const [previewAssetId, setPreviewAssetId] = useState<string | null>(null);
  const [prevAssetId, setPrevAssetId] = useState<string | null>(currentAsset?.id ?? null);

  const assetId = currentAsset?.id ?? null;
  if (assetId !== prevAssetId) {
    setPrevAssetId(assetId);
    setPreviewEntry(null);
  }

  const stamp = currentAsset
    ? `${currentAsset.id}:${currentAsset.title}:${currentAsset.folder}:${currentAsset.tags.join(",")}:${currentAsset.originProvider}:${currentAsset.originPrompt}:${currentAsset.parentAssetId ?? ""}:${currentAsset.archived ? 1 : 0}:${currentAsset.approved ? 1 : 0}`
    : "";

  const loadHistory = useCallback(async () => {
    if (!assetId) {
      setHistoryEntries([]);
      return;
    }
    setHistoryLoading(true);
    try {
      const res = await fetch(`/api/v1/assets/${encodeURIComponent(assetId)}/history`, { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as { data?: EntityHistoryEntry<AssetHistorySnapshot>[] };
        setHistoryEntries(Array.isArray(json.data) ? json.data : []);
      }
    } catch {
      // Ignore transient errors
    } finally {
      setHistoryLoading(false);
    }
  }, [assetId]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!assetId) {
        setHistoryEntries([]);
        return;
      }
      setHistoryLoading(true);
      try {
        const res = await fetch(`/api/v1/assets/${encodeURIComponent(assetId)}/history`, { cache: "no-store" });
        if (active && res.ok) {
          const json = (await res.json()) as { data?: EntityHistoryEntry<AssetHistorySnapshot>[] };
          setHistoryEntries(Array.isArray(json.data) ? json.data : []);
        }
      } catch {
        // Ignore transient errors
      } finally {
        if (active) setHistoryLoading(false);
      }
    };
    const timer = window.setTimeout(() => { void run(); }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [assetId, stamp]);

  const snap = previewEntry?.snapshot ?? null;
  const shownAsset = currentAsset
    ? snap
      ? {
          ...currentAsset,
          displayName: snap.title || currentAsset.displayName,
          title: snap.title,
          folder: snap.folder,
          tags: snap.tags,
          originPrompt: snap.originPrompt,
          originProvider: snap.originProvider,
          parentAssetId: snap.parentAssetId,
          archived: snap.archived,
          approved: snap.approved,
        }
      : currentAsset
    : null;

  return (
    <ResizableColumns
      storageKey="assets"
      left={{
        tourId: "assets-library",
        title: leftTitle,
        icon: "folder",
        defaultWidth: 252,
        minWidth: 185,
        maxWidth: 420,
        content: leftContent,
      }}
      center={
        <AssetGalleryStage
          universeId={universeId}
          items={galleryItems}
          currentAssetId={assetId}
          currentPreviewItem={currentPreviewItem}
          previewId={previewAssetId}
          onPreviewIdChange={setPreviewAssetId}
          typeTabs={typeTabs}
          searchInitial={searchInitial}
          activeFilters={activeFilters}
          folders={folders}
          archivedView={archivedView}
          editable={editable}
          isOwner={isOwner}
          canInpaint={canInpaint ?? (isOwner && editable)}
          provider={provider}
          pagination={pagination}
          copy={copy}
          loadingLabel={loadingLabel}
          generationMockLabel={generationMockLabel}
          approvedLabel={approvedLabel}
          draftLabel={draftLabel}
        />
      }
      rightStackTourId="assets-inspector"
      right={[
        {
          id: "inspector",
          title: inspectorTitle,
          icon: "sliders",
          defaultWidth: 356,
          minWidth: 250,
          maxWidth: 540,
          defaultHeightRatio: 0.6,
          content: (
            <div className={css.stack}>
              {shownAsset ? (
                <>
                  {previewEntry && (
                    <HistoryPreviewBanner
                      versionNumber={previewEntry.versionNumber}
                      subtitle={t("historyPreviewReadOnly")}
                      editable={editable}
                      onExit={() => setPreviewEntry(null)}
                    />
                  )}
                  <div className={assetsCss.inspectorMediaWrap}>
                    {inspectorMediaSlot}
                    {shownAsset.assetType === "image" && (
                      <Tooltip content={copy.previewLarge} side="top">
                        <button
                          type="button"
                          className={assetsCss.inspectorPreviewBtn}
                          aria-label={copy.previewLarge}
                          onClick={() => setPreviewAssetId(shownAsset.id)}
                        >
                          <Icon name="expand" size={13} />
                          <span>{copy.preview}</span>
                        </button>
                      </Tooltip>
                    )}
                  </div>
                  <div>
                    <h2>{shownAsset.displayName}</h2>
                    <p className={css.muted}>{shownAsset.metaLine}</p>
                    {shownAsset.tags.length > 0 && (
                      <p className={css.muted}>{shownAsset.tags.join(" · ")}</p>
                    )}
                  </div>
                  {!previewEntry && (
                    <div className={css.row}>
                      <button
                        type="button"
                        className={css.btn}
                        onClick={() => setPreviewAssetId(shownAsset.id)}
                      >
                        <Icon name="expand" size={14} />
                        {copy.previewLarge}
                      </button>
                      {inspectorActionsSlot}
                    </div>
                  )}
                  {(editable || previewEntry) && (
                    <AssetMetadata
                      key={`${shownAsset.id}-${previewEntry?.id ?? "live"}`}
                      asset={shownAsset}
                      copy={copy}
                      parents={parents}
                      editable={editable && !previewEntry}
                      onMutated={() => void loadHistory()}
                    />
                  )}
                  {inspectorFooterSlot}
                </>
              ) : (
                <StudioHubEmpty embedded headingLevel={3} icon="image" title={inspectorTitle} description={t("noAsset")} />
              )}
            </div>
          ),
        },
        {
          id: "history",
          title: t("historyPanel"),
          icon: "history",
          content: currentAsset ? (
            <EntityHistoryPanel
              key={currentAsset.id}
              compact
              contextLabel={currentAsset.displayName}
              entries={historyEntries}
              loading={historyLoading}
              editable={editable}
              previewId={previewEntry?.id ?? null}
              restorePath={(historyId) => `/api/v1/assets/${encodeURIComponent(currentAsset.id)}/history/${encodeURIComponent(historyId)}/restore`}
              onSelectPreview={(entry) => setPreviewEntry(entry)}
              onRestored={async () => {
                setPreviewEntry(null);
                await loadHistory();
                router.refresh();
              }}
            />
          ) : (
            <StudioEmptyState icon="history" title={t("historyEmptyTitle")} body={t("historyEmptyBody")} />
          ),
        },
      ]}
    />
  );
}
