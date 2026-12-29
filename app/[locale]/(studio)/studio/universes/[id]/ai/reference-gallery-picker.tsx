"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale } from "next-intl";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useLocalBrowseSearch } from "@/app/browse-url";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import css from "./reference-gallery-picker.module.css";

export { ReferenceImageStrip, resolveReferenceImageIds, toGalleryOptions } from "./reference-image-strip";

export type GalleryImageOption = {
  id: string;
  title: string;
};

export function ReferenceGalleryPicker({
  label,
  images,
  selectedIds,
  onChange,
  max = 6,
  required = false,
  disabled = false,
  hint,
  name,
}: {
  label: string;
  images: GalleryImageOption[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  max?: number;
  required?: boolean;
  disabled?: boolean;
  compact?: boolean;
  hint?: string;
  name?: string;
}) {
  const locale = useLocale();
  const isId = locale === "id";
  const [open, setOpen] = useState(false);
  const [draftIds, setDraftIds] = useState<string[]>(selectedIds);
  const { query, onSearch } = useLocalBrowseSearch("referenceQ");
  const dialogRef = useRef<HTMLDialogElement>(null);

  const effectiveMax = Math.max(1, max);
  const imageMap = useMemo(() => new Map(images.map((img) => [img.id, img])), [images]);
  const selectedItems = useMemo(
    () => selectedIds.map((id) => imageMap.get(id)).filter((img): img is GalleryImageOption => Boolean(img)),
    [selectedIds, imageMap],
  );

  const filtered = useMemo(() => {
    const clean = query.trim().toLowerCase();
    if (!clean) return images;
    return images.filter((img) => img.title.toLowerCase().includes(clean));
  }, [images, query]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    return () => onSearch("");
  }, [open, onSearch]);

  function openPicker() {
    if (disabled || images.length === 0) return;
    setDraftIds(selectedIds);
    setOpen(true);
  }

  function closePicker() {
    onSearch("");
    setOpen(false);
  }

  function toggleDraft(id: string) {
    if (draftIds.includes(id)) {
      setDraftIds(draftIds.filter((item) => item !== id));
      return;
    }
    if (effectiveMax === 1) {
      setDraftIds([id]);
      return;
    }
    if (draftIds.length >= effectiveMax) return;
    setDraftIds([...draftIds, id]);
  }

  function applySelection() {
    onChange(draftIds);
    closePicker();
  }

  function removeSelected(id: string) {
    if (disabled) return;
    onChange(selectedIds.filter((item) => item !== id));
  }

  const draftSet = new Set(draftIds);
  const atLimit = draftIds.length >= effectiveMax && effectiveMax > 1;

  const modalNode = open && typeof document !== "undefined"
    ? createPortal(
        <dialog
          ref={dialogRef}
          className={css.modal}
          aria-label={label}
          onCancel={(event) => {
            event.preventDefault();
            closePicker();
          }}
          onClick={(event) => {
            if (event.target === dialogRef.current) closePicker();
          }}
        >
          <div className={css.modalHead}>
            <div className={css.modalTitleWrap}>
              <h3 className={css.modalTitle}>
                {isId ? "Pilih Gambar Referensi" : "Select Reference Images"}
              </h3>
              <span className={css.modalSub}>
                {effectiveMax > 1
                  ? isId
                    ? `Pilih hingga ${effectiveMax} gambar dari galeri Media.`
                    : `Pick up to ${effectiveMax} images from your Media library.`
                  : isId
                    ? "Pilih 1 gambar dari galeri Media."
                    : "Pick 1 image from your Media library."}
              </span>
            </div>
            <Tooltip content={isId ? "Tutup" : "Close"} side="bottom">
              <button
                type="button"
                className={css.closeBtn}
                aria-label={isId ? "Tutup" : "Close"}
                onClick={closePicker}
              >
                <Icon name="close" size={16} />
              </button>
            </Tooltip>
          </div>

          <div className={css.modalToolbar}>
            <div className={css.searchRow}>
              <Icon name="search" size={14} />
              <BrowseSearchInput query={query} onSearch={onSearch}
                placeholder={isId ? "Cari nama gambar..." : "Search image title..."}
                label={isId ? "Cari nama gambar" : "Search image title"} />
            </div>
            <div className={css.headerRight}>
              <span className={css.count}>
                {draftIds.length} / {effectiveMax} {isId ? "dipilih" : "selected"}
              </span>
              {draftIds.length > 0 && (
                <button type="button" className={css.clearBtn} onClick={() => setDraftIds([])}>
                  {isId ? "Kosongkan" : "Clear"}
                </button>
              )}
            </div>
          </div>

          <div className={css.modalBody}>
            {filtered.length === 0 ? (
              <StudioHubEmpty embedded headingLevel={3} icon="search" title={isId ? "Tidak ada gambar yang cocok." : "No matching images."} />
            ) : (
              <div className={css.modalGrid} role="group" aria-label={label}>
                {filtered.map((img) => {
                  const idx = draftIds.indexOf(img.id);
                  const isSelected = draftSet.has(img.id);
                  const capped = atLimit && !isSelected;

                  return (
                    <Tooltip key={img.id} content={img.title} side="top">
                      <button
                        type="button"
                        className={css.tile}
                        disabled={capped}
                        aria-pressed={isSelected}
                        data-capped={capped || undefined}
                        onClick={() => toggleDraft(img.id)}
                      >
                        <span className={css.thumb}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={`/api/v1/assets/${img.id}/content`} alt={img.title} loading="lazy" />
                          {isSelected && (
                            <span className={css.orderBadge} aria-hidden="true">
                              {effectiveMax > 1 ? idx + 1 : "✓"}
                            </span>
                          )}
                        </span>
                        <span className={css.caption}>{img.title}</span>
                      </button>
                    </Tooltip>
                  );
                })}
              </div>
            )}
          </div>

          <div className={css.modalFoot}>
            <button type="button" className={css.btnSecondary} onClick={closePicker}>
              {isId ? "Batal" : "Cancel"}
            </button>
            <button type="button" className={css.btnPrimary} disabled={draftIds.length > effectiveMax} onClick={applySelection}>
              <Icon name="check" size={14} />
              {draftIds.length > 0
                ? isId
                  ? `Gunakan ${draftIds.length} gambar`
                  : `Use ${draftIds.length} image${draftIds.length > 1 ? "s" : ""}`
                : isId
                  ? "Simpan pilihan"
                  : "Apply selection"}
            </button>
          </div>
        </dialog>,
        document.body,
      )
    : null;

  return (
    <div className={css.wrapper}>
      <div className={css.header}>
        <span className={css.label}>
          <FieldCaption required={required}>{label}</FieldCaption>
        </span>
        <span className={css.headerRight}>
          <span className={css.count}>
            {selectedItems.length} / {effectiveMax} {isId ? "dipilih" : "selected"}
          </span>
          {selectedItems.length > 0 && !disabled && (
            <button type="button" className={css.clearBtn} onClick={() => onChange([])}>
              {isId ? "Kosongkan" : "Clear"}
            </button>
          )}
        </span>
      </div>

      {images.length === 0 ? (
        <StudioHubEmpty embedded headingLevel={3} icon="image" title={isId ? "Belum ada gambar yang disetujui di Media." : "No approved images in Media yet."} />
      ) : selectedItems.length === 0 ? (
        <button
          type="button"
          name={name}
          className={css.openGalleryBtn}
          disabled={disabled}
          onClick={openPicker}
        >
          <span className={css.openGalleryLeft}>
            <Icon name="image" size={16} />
            <span>{isId ? "Pilih gambar dari Galeri" : "Choose images from Gallery"}</span>
          </span>
          <span className={css.openGalleryCount}>
            {images.length} {isId ? "tersedia" : "available"}
          </span>
        </button>
      ) : (
        <div className={css.selectedStrip}>
          {selectedItems.map((img, idx) => (
            <div key={img.id} className={css.selectedCard}>
              <div className={css.selectedThumb}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/v1/assets/${img.id}/content`} alt={img.title} width={94} height={86} />
                {effectiveMax > 1 && (
                  <span className={css.selectedOrder} aria-hidden="true">{idx + 1}</span>
                )}
                {!disabled && (
                  <Tooltip content={isId ? `Hapus ${img.title}` : `Remove ${img.title}`} side="top">
                    <button
                      type="button"
                      className={css.removeThumbBtn}
                      aria-label={isId ? `Hapus ${img.title}` : `Remove ${img.title}`}
                      onClick={() => removeSelected(img.id)}
                    >
                      <Icon name="close" size={11} />
                    </button>
                  </Tooltip>
                )}
              </div>
              <Tooltip content={img.title} side="bottom">
                <span className={css.selectedCaption}>{img.title}</span>
              </Tooltip>
            </div>
          ))}
          {!disabled && (
            <button
              type="button"
              name={name}
              className={css.addTileBtn}
              onClick={openPicker}
            >
              <Icon name={selectedItems.length < effectiveMax ? "plus" : "edit"} size={16} />
              <span>
                {selectedItems.length < effectiveMax
                  ? isId ? "Tambah" : "Add more"
                  : isId ? "Ubah" : "Change"}
              </span>
            </button>
          )}
        </div>
      )}

      {hint && <p className={css.hint}>{hint}</p>}
      {modalNode}
    </div>
  );
}
