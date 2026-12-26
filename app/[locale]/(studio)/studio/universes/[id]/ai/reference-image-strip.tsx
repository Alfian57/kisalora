"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import type { GalleryImageOption } from "./reference-gallery-picker";
import css from "./reference-gallery-picker.module.css";

export function resolveReferenceImageIds(
  primaryId?: string | null,
  referenceImageIds?: string[] | null,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of [...(referenceImageIds ?? []), ...(primaryId ? [primaryId] : [])]) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= 6) break;
  }
  return out;
}

export function toGalleryOptions(options: Array<{ value: string; label: string }>): GalleryImageOption[] {
  return options.map((item) => ({ id: item.value, title: item.label }));
}

export function ReferenceImageStrip({
  ids,
  images,
  label,
  compact = false,
}: {
  ids: string[];
  images?: GalleryImageOption[];
  label?: string;
  compact?: boolean;
}) {
  const locale = useLocale();
  const isId = locale === "id";
  const [previewId, setPreviewId] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const imageMap = useMemo(
    () => new Map((images ?? []).map((img) => [img.id, img.title])),
    [images],
  );

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (previewId) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [previewId]);

  if (ids.length === 0) return null;

  const previewTitle = previewId ? (imageMap.get(previewId) ?? (isId ? "Gambar referensi" : "Reference image")) : "";

  const lightboxNode = previewId && typeof document !== "undefined"
    ? createPortal(
        <dialog
          ref={dialogRef}
          className={css.lightbox}
          aria-label={previewTitle}
          onCancel={(event) => {
            event.preventDefault();
            setPreviewId(null);
          }}
          onClick={(event) => {
            if (event.target === dialogRef.current) setPreviewId(null);
          }}
        >
          <div className={css.modalHead}>
            <div className={css.modalTitleWrap}>
              <h3 className={css.modalTitle}>{previewTitle}</h3>
            </div>
            <Tooltip content={isId ? "Tutup" : "Close"} side="bottom">
              <button
                type="button"
                className={css.closeBtn}
                aria-label={isId ? "Tutup" : "Close"}
                onClick={() => setPreviewId(null)}
              >
                <Icon name="close" size={16} />
              </button>
            </Tooltip>
          </div>
          <div className={css.lightboxBody}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/v1/assets/${previewId}/content`} alt={previewTitle} />
          </div>
        </dialog>,
        document.body,
      )
    : null;

  return (
    <div className={compact ? css.stripCompact : css.stripBlock}>
      {label && (
        <div className={css.header}>
          <span className={css.label}>{label}</span>
          <span className={css.count}>{ids.length}</span>
        </div>
      )}
      <div className={css.selectedStrip}>
        {ids.map((id, idx) => {
          const title = imageMap.get(id) ?? `${isId ? "Referensi" : "Reference"} #${idx + 1}`;
          return (
            <Tooltip key={id} content={title} side="top">
              <button
                type="button"
                className={compact ? css.stripCardCompact : css.stripCard}
                aria-label={title}
                onClick={() => setPreviewId(id)}
              >
                <span className={compact ? css.stripThumbCompact : css.selectedThumb}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/v1/assets/${id}/content`} alt={title} width={94} height={86} loading="lazy" />
                  {ids.length > 1 && (
                    <span className={css.selectedOrder} aria-hidden="true">{idx + 1}</span>
                  )}
                </span>
                <span className={css.selectedCaption}>{title}</span>
              </button>
            </Tooltip>
          );
        })}
      </div>
      {lightboxNode}
    </div>
  );
}
