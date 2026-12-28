"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { useBrowseUrl } from "@/app/browse-url";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import type messages from "@/messages/en.json";
import { MediaUpload } from "./media-upload";
import prodCss from "../production.module.css";
import css from "./assets.module.css";

type FilterValues = {
  source: string;
  tag: string;
  approved: string;
};

export function AssetHeaderDialogs({
  universeId,
  canUpload,
  filter,
  copy,
  generationMockLabel,
  approvedLabel,
  draftLabel,
}: {
  universeId: string;
  canUpload: boolean;
  filter: FilterValues;
  copy: typeof messages.assets;
  generationMockLabel: string;
  approvedLabel: string;
  draftLabel: string;
}) {
  const dCopy = useTranslations("dialogs");
  const { push } = useBrowseUrl();
  const [filterOpen, setFilterOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [source, setSource] = useState(filter.source);
  const [tag, setTag] = useState(filter.tag);
  const [approved, setApproved] = useState(filter.approved);
  const filterRef = useRef<HTMLDialogElement>(null);
  const uploadRef = useRef<HTMLDialogElement>(null);

  const activeFilterCount = [filter.source, filter.tag, filter.approved].filter(Boolean).length;

  useEffect(() => {
    const el = filterRef.current;
    if (!el) return;
    if (filterOpen) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [filterOpen]);

  useEffect(() => {
    const el = uploadRef.current;
    if (!el) return;
    if (uploadOpen) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [uploadOpen]);

  function openFilterDialog() {
    setSource(filter.source);
    setTag(filter.tag);
    setApproved(filter.approved);
    setFilterOpen(true);
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    push({
      source: source || null,
      tag: tag.trim() || null,
      approved: approved || null,
      asset: null,
    }, true);
    setFilterOpen(false);
  }

  function resetFilters() {
    setSource("");
    setTag("");
    setApproved("");
    push({
      source: null,
      tag: null,
      approved: null,
      asset: null,
    }, true);
    setFilterOpen(false);
  }

  return (
    <>
      <button
        type="button"
        className={css.headerBtn}
        aria-haspopup="dialog"
        data-active={activeFilterCount > 0 || undefined}
        onClick={openFilterDialog}
      >
        <Icon name="filter" size={14} />
        <span>{copy.filterButton}</span>
        {activeFilterCount > 0 && <span className={css.filterCount}>{activeFilterCount}</span>}
      </button>

      {canUpload && (
        <button
          type="button"
          className={css.headerBtn}
          aria-haspopup="dialog"
          onClick={() => setUploadOpen(true)}
        >
          <Icon name="upload" size={14} />
          <span>{copy.upload}</span>
        </button>
      )}

      <WorkspaceDialog
        ref={filterRef}
        size="wide"
        title={copy.filterDialogTitle}
        onClose={() => setFilterOpen(false)}
      >
        <form className={prodCss.stack} onSubmit={applyFilters}>
          <div className={dialogStyles.cols3}>
            <label>
              <FieldCaption>{copy.source}</FieldCaption>
              <select value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="">{copy.all}</option>
                <option value="upload">{copy.upload}</option>
                <option value="mock">{generationMockLabel}</option>
                <option value="elevenlabs">ElevenLabs</option>
                <option value="vertex">Vertex AI</option>
                <option value="alibaba">Alibaba Model Studio</option>
                <option value="render">MP4</option>
              </select>
            </label>
            <label>
              <FieldCaption>{copy.tag}</FieldCaption>
              <input
                value={tag}
                maxLength={32}
                placeholder={copy.tagPlaceholder}
                onChange={(e) => setTag(e.target.value)}
              />
            </label>
            <label>
              <FieldCaption>{copy.approval}</FieldCaption>
              <select value={approved} onChange={(e) => setApproved(e.target.value)}>
                <option value="">{copy.all}</option>
                <option value="yes">{approvedLabel}</option>
                <option value="no">{draftLabel}</option>
              </select>
            </label>
          </div>

          <div className={dialogStyles.actions}>
            {activeFilterCount > 0 && (
              <button type="button" className={prodCss.btn} onClick={resetFilters}>
                {copy.resetFilters}
              </button>
            )}
            <button type="button" className={prodCss.btn} onClick={() => setFilterOpen(false)}>
              {dCopy("cancel")}
            </button>
            <button type="submit" className={prodCss.primary}>
              <Icon name="filter" size={14} />
              {copy.filter}
            </button>
          </div>
        </form>
      </WorkspaceDialog>

      {canUpload && (
        <WorkspaceDialog
          ref={uploadRef}
          title={copy.uploadDialogTitle}
          description={copy.description}
          onClose={() => setUploadOpen(false)}
        >
          <MediaUpload
            copy={copy}
            universeId={universeId}
            cancelLabel={dCopy("cancel")}
            onCancel={() => setUploadOpen(false)}
            onUploaded={() => setUploadOpen(false)}
          />
        </WorkspaceDialog>
      )}
    </>
  );
}
