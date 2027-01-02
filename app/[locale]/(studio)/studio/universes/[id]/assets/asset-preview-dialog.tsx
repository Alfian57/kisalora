"use client";

import { BrowseLink } from "@/app/browse-link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import type messages from "@/messages/en.json";
import { CropAndFacePatchDialog } from "./crop-and-face-patch-dialog";
import { InpaintMaskDialog } from "./inpaint-mask-dialog";
import css from "./assets.module.css";

export type PreviewAssetItem = {
  id: string;
  name: string;
  assetType: "image" | "video" | "audio";
  mime: string;
  metaLine: string;
  durationLabel: string;
  approved: boolean;
  archived: boolean;
  mock: boolean;
  detailHref: string;
};

export function AssetPreviewDialog({
  universeId,
  items,
  activeId,
  currentInspectorId,
  selectedIds,
  copy,
  approvedLabel,
  draftLabel,
  canInpaint = false,
  provider = "mock",
  onClose,
  onNavigate,
  onToggleSelect,
}: {
  universeId?: string;
  items: PreviewAssetItem[];
  activeId: string | null;
  currentInspectorId: string | null;
  selectedIds: Set<string>;
  copy: typeof messages.assets;
  approvedLabel: string;
  draftLabel: string;
  canInpaint?: boolean;
  provider?: "mock" | "live";
  onClose: () => void;
  onNavigate: (nextId: string) => void;
  onToggleSelect: (id: string) => void;
}) {
  const isId = useLocale() === "id";
  const dCopy = useTranslations("dialogs");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [zoomed, setZoomed] = useState(false);
  const [inpaintOpen, setInpaintOpen] = useState(false);
  const [pixelToolMode, setPixelToolMode] = useState<"" | "crop" | "facePatch">("");
  const [prevActiveId, setPrevActiveId] = useState(activeId);

  if (activeId !== prevActiveId) {
    setPrevActiveId(activeId);
    setZoomed(false);
    setInpaintOpen(false);
    setPixelToolMode("");
  }

  const index = activeId ? items.findIndex((item) => item.id === activeId) : -1;
  const item = index >= 0 ? items[index] : null;
  const hasPrev = index > 0;
  const hasNext = index >= 0 && index < items.length - 1;

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (item) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [item]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" && hasPrev) {
        event.preventDefault();
        onNavigate(items[index - 1].id);
      } else if (event.key === "ArrowRight" && hasNext) {
        event.preventDefault();
        onNavigate(items[index + 1].id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [item, hasPrev, hasNext, index, items, onNavigate]);

  if (!item || typeof document === "undefined") return null;

  const src = `/api/v1/assets/${item.id}/content`;
  const isSelected = selectedIds.has(item.id);
  const statusLabel = item.approved ? approvedLabel : draftLabel;

  const isAudio = item.assetType === "audio";

  return createPortal(
    <dialog
      ref={dialogRef}
      className={isAudio ? `${css.previewModal} ${css.previewModalCompact}` : css.previewModal}
      aria-label={item.name}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
    >
      <header className={css.previewHead}>
        <div className={css.previewTitleGroup}>
          <h2 className={css.previewTitle}>{item.name}</h2>
          <span className={css.previewMeta}>
            {item.metaLine}
            {item.durationLabel ? ` · ${item.durationLabel}` : ""}
            {` · ${statusLabel}`}
          </span>
        </div>

        <div className={css.previewHeadActions}>
          {items.length > 1 && (
            <span className={css.previewIndex}>
              {index + 1} / {items.length}
            </span>
          )}
          {item.assetType === "image" && (
            <button
              type="button"
              className={css.bulkBtn}
              onClick={() => setZoomed((v) => !v)}
            >
              <Icon name={zoomed ? "zoomOut" : "zoomIn"} size={14} />
              <span>{zoomed ? copy.zoomFit : copy.zoomIn}</span>
            </button>
          )}
          <Tooltip content={dCopy("close")} side="bottom">
            <button
              type="button"
              className={css.previewCloseBtn}
              aria-label={dCopy("close")}
              onClick={onClose}
            >
              <Icon name="close" size={16} />
            </button>
          </Tooltip>
        </div>
      </header>

      <div className={css.previewStageFrame}>
        {items.length > 1 && (
          <Tooltip content={copy.previous} side="right">
            <button
              type="button"
              className={`${css.previewNavBtn} ${css.previewNavPrev}`}
              disabled={!hasPrev}
              aria-label={copy.previous}
              onClick={() => hasPrev && onNavigate(items[index - 1].id)}
            >
              <Icon name="chevronLeft" size={18} />
            </button>
          </Tooltip>
        )}

        <div className={isAudio ? css.previewAudioStage : zoomed ? css.previewStageScrollZoomed : css.previewStageScroll}>
          {item.assetType === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={item.id}
              src={src}
              alt={item.name}
              className={zoomed ? css.previewImageZoomed : css.previewImage}
              onClick={() => setZoomed((v) => !v)}
            />
          ) : item.assetType === "video" ? (
            <video
              key={item.id}
              className={css.previewVideo}
              src={src}
              controls
              autoPlay
              playsInline
              aria-label={item.name}
            />
          ) : (
            <audio
              key={item.id}
              className={css.previewAudioPlayer}
              src={src}
              controls
              autoPlay
              aria-label={item.name}
            />
          )}
        </div>

        {items.length > 1 && (
          <Tooltip content={copy.next} side="left">
            <button
              type="button"
              className={`${css.previewNavBtn} ${css.previewNavNext}`}
              disabled={!hasNext}
              aria-label={copy.next}
              onClick={() => hasNext && onNavigate(items[index + 1].id)}
            >
              <Icon name="chevronRight" size={18} />
            </button>
          </Tooltip>
        )}
      </div>

      <footer className={css.previewFoot}>
        <div className={css.previewFootGroup}>
          <button
            type="button"
            className={isSelected ? css.bulkBtnActive : css.bulkBtn}
            aria-pressed={isSelected}
            onClick={() => onToggleSelect(item.id)}
          >
            <Icon name="check" size={14} />
            <span>{isSelected ? copy.selected : copy.selectItem}</span>
          </button>
          {item.id !== currentInspectorId && (
            <BrowseLink
              changes={{ asset: item.id }}
              prefetch={false}
              className={css.bulkBtn}
              style={{ textDecoration: "none" }}
              onClick={onClose}
            >
              <Icon name="sliders" size={14} />
              <span>{copy.viewDetails}</span>
            </BrowseLink>
          )}
        </div>

        <div className={css.previewFootGroup}>
          {item.assetType === "image" && !item.archived && (
            <button
              type="button"
              className={css.bulkBtn}
              onClick={() => setPixelToolMode("crop")}
            >
              <Icon name="sliders" size={14} />
              <span>{isId ? "Telephoto Crop (0 cr)" : "Telephoto Crop (0 cr)"}</span>
            </button>
          )}
          {canInpaint && item.assetType === "image" && item.approved && !item.archived && (
            <>
              <button
                type="button"
                className={css.bulkBtn}
                onClick={() => setPixelToolMode("facePatch")}
              >
                <Icon name="user" size={14} />
                <span>{isId ? "Face-Detailer Patch" : "Face-Detailer Patch"}</span>
              </button>
              <button
                type="button"
                className={css.bulkBtn}
                onClick={() => setInpaintOpen(true)}
              >
                <Icon name="sparkles" size={14} />
                <span>{isId ? "Mask Inpaint" : "Mask Inpaint"}</span>
              </button>
            </>
          )}
          <a
            href={`${src}?download`}
            className={css.bulkBtn}
            style={{ textDecoration: "none" }}
          >
            <Icon name="download" size={14} />
            <span>{copy.download}</span>
          </a>
        </div>
      </footer>
      {pixelToolMode && item.assetType === "image" && !item.archived && (
        <CropAndFacePatchDialog
          open={Boolean(pixelToolMode)}
          mode={pixelToolMode}
          assetId={item.id}
          assetName={item.name}
          provider={provider}
          faceReferences={items.filter((i) => i.assetType === "image" && i.approved && !i.archived && i.id !== item.id).map((i) => ({ id: i.id, title: i.name }))}
          onClose={() => setPixelToolMode("")}
        />
      )}
      {inpaintOpen && canInpaint && item.assetType === "image" && item.approved && !item.archived && (
        <InpaintMaskDialog
          open={inpaintOpen}
          universeId={universeId}
          assetId={item.id}
          assetName={item.name}
          provider={provider}
          onClose={() => setInpaintOpen(false)}
        />
      )}
    </dialog>,
    document.body,
  );
}
