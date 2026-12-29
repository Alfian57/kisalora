"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useBrowseUrl } from "@/app/browse-url";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { Tooltip } from "@/app/studio-tooltip";
import { useClientPagination } from "@/app/use-client-pagination";
import ui from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { DEFAULT_PROJECT_THUMBNAIL_URL } from "@/modules/asset/defaults";
import { requestError } from "../../../studio-actions";
import { mediaPath } from "../creative-ui";
import overviewStyles from "../overview.module.css";
import { MAX_UPLOAD_BYTES } from "./thumbnail-canvas";
import { ThumbnailEditorDialog } from "./thumbnail-editor-dialog";
import css from "./thumbnail-editor.module.css";

type CoverCandidate = {
  id: string;
  label: string;
};

type ThumbnailCardProps = {
  universeId: string;
  universeName: string;
  revision: number;
  currentCoverId: string | null;
  covers: CoverCandidate[];
};

const acceptedMimes = new Set(["image/jpeg", "image/png", "image/webp"]);

export function ProjectThumbnailCard({
  universeId,
  universeName,
  revision,
  currentCoverId,
  covers,
}: ThumbnailCardProps) {
  const t = useTranslations("analytics.thumbnail");
  const router = useRouter();
  const { params, replaceLocal } = useBrowseUrl();
  const coverQuery = (params.get("coverQ") ?? "").trim().slice(0, 120);
  const updateCoverSearch = useCallback(
    (value: string) => replaceLocal({ coverQ: value || null, coverPage: null }, false),
    [replaceLocal],
  );
  const filteredCovers = useMemo(() => {
    if (!coverQuery) return covers;
    const needle = coverQuery.toLocaleLowerCase();
    return covers.filter((item) => item.label.toLocaleLowerCase().includes(needle));
  }, [covers, coverQuery]);
  const { items: pagedCovers, pagination: coverPagination } = useClientPagination(filteredCovers, 12, "coverPage");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editorSource, setEditorSource] = useState<{ url: string; name: string; revoke: boolean } | null>(null);

  useEffect(() => {
    return () => {
      if (editorSource?.revoke) URL.revokeObjectURL(editorSource.url);
    };
  }, [editorSource]);

  function openFileForEditing(file: File | undefined) {
    if (!file) return;
    if (!acceptedMimes.has(file.type)) {
      notifyError(t("invalidFile"));
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      notifyError(t("fileTooLarge"));
      return;
    }
    const url = URL.createObjectURL(file);
    setEditorSource({ url, name: file.name, revoke: true });
  }

  function onFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    openFileForEditing(event.target.files?.[0]);
    event.target.value = "";
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    openFileForEditing(event.dataTransfer.files?.[0]);
  }

  function openAssetInEditor(assetId: string, label: string) {
    setEditorSource({ url: mediaPath(assetId), name: label || universeName, revoke: false });
  }

  function closeEditor() {
    setEditorSource((prev) => {
      if (prev?.revoke) URL.revokeObjectURL(prev.url);
      return null;
    });
  }

  async function applyExistingCover(coverAssetId: string | null) {
    if (busyId !== null) return;
    setBusyId(coverAssetId ?? "__reset__");
    try {
      const response = await fetch(`/api/v1/universes/${universeId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision, coverAssetId }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        notifyError(code === "REVISION_CONFLICT" ? t("conflictError") : t("saveError"));
        return;
      }
      notifySuccess(coverAssetId ? t("savedToast") : t("resetToast"));
      router.refresh();
    } catch {
      notifyError(t("saveError"));
    } finally {
      setBusyId(null);
    }
  }

  const activeCover = covers.find((item) => item.id === currentCoverId);

  return (
    <section className={overviewStyles.panel} aria-labelledby="project-thumbnail-section">
      <div className={overviewStyles.panelHead}>
        <h2 id="project-thumbnail-section"><Icon name="image" size={17} />{t("sectionTitle")}</h2>
        <p>{t("sectionSubtitle")}</p>
      </div>

      <div className={css.cardLayout}>
        <div className={css.previewBox}>
          {currentCoverId ? (
            <Image src={mediaPath(currentCoverId)} alt={universeName} fill unoptimized sizes="(max-width: 720px) 100vw, 420px" />
          ) : (
            <Image src={DEFAULT_PROJECT_THUMBNAIL_URL} alt={universeName} fill sizes="(max-width: 720px) 100vw, 420px" />
          )}
        </div>

        <div className={css.cardActionsColumn}>
          <span className={css.coverStatus}>{currentCoverId ? t("currentBadge") : t("autoBadge")}</span>
          <div
            className={css.dropzone}
            data-dragging={dragging || undefined}
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
          >
            <Icon name="upload" size={20} />
            <span>{t("dropHint")}</span>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className={css.hiddenInput}
            onChange={onFileInputChange}
          />

          <div className={css.actionButtons}>
            <button type="button" className={ui.primary} onClick={() => fileInputRef.current?.click()}>
              <Icon name="upload" size={15} />{t("uploadButton")}
            </button>
            {currentCoverId && (
              <button
                type="button"
                className={ui.secondary}
                onClick={() => openAssetInEditor(currentCoverId, activeCover?.label ?? universeName)}
              >
                <Icon name="crop" size={15} />{t("editCurrent")}
              </button>
            )}
            {currentCoverId && (
              <button
                type="button"
                className={ui.secondary}
                disabled={busyId !== null}
                onClick={() => void applyExistingCover(null)}
              >
                <Icon name="refresh" size={15} />{t("resetAuto")}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className={css.gallerySection}>
        <div className={css.galleryHead}>
          <span className={overviewStyles.subSectionTitle}>
            {t("galleryTitle", { count: covers.length })}
          </span>
          {covers.length > 0 && (
            <div className={css.gallerySearch}>
              <BrowseSearchInput
                query={coverQuery}
                onSearch={updateCoverSearch}
                placeholder={t("searchPlaceholder")}
                label={t("searchPlaceholder")}
              />
            </div>
          )}
        </div>
        {covers.length > 0 ? (
          filteredCovers.length > 0 ? (
            <>
              <div className={css.galleryGrid}>
                {pagedCovers.map((item) => {
                  const isCurrent = item.id === currentCoverId;
                  return (
                    <div key={item.id} className={css.galleryItem} data-active={isCurrent || undefined}>
                      <div className={css.galleryThumb}>
                        <Image src={mediaPath(item.id)} alt={item.label} fill unoptimized sizes="180px" />
                      </div>
                      <div className={css.galleryMeta}>
                        <Tooltip content={item.label} side="top">
                          <span className={css.galleryName}>{item.label}</span>
                        </Tooltip>
                        <div className={css.galleryBtns}>
                          {isCurrent ? (
                            <button type="button" className={css.galleryBtnActive} disabled>
                              {t("activeLabel")}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className={css.galleryBtn}
                              disabled={busyId !== null}
                              onClick={() => void applyExistingCover(item.id)}
                            >
                              {t("useDirectly")}
                            </button>
                          )}
                          <button
                            type="button"
                            className={css.galleryBtnAccent}
                            onClick={() => openAssetInEditor(item.id, item.label)}
                          >
                            <Icon name="crop" size={12} />{t("editCrop")}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              <StudioPagination
                local
                compact
                paramName="coverPage"
                page={coverPagination.page}
                totalPages={coverPagination.totalPages}
                total={coverPagination.total}
                pageSize={coverPagination.pageSize}
                itemCount={pagedCovers.length}
              />
            </>
          ) : (
            <StudioHubEmpty
              embedded
              headingLevel={3}
              icon="search"
              title={t("searchEmpty")}
              action={(
                <button type="button" className={ui.secondary} onClick={() => updateCoverSearch("")}>
                  {t("clearSearch")}
                </button>
              )}
            />
          )
        ) : (
          <StudioHubEmpty
            embedded
            headingLevel={3}
            icon="image"
            title={t("galleryTitle", { count: 0 })}
            description={t("galleryEmpty")}
            action={(
              <button type="button" className={ui.secondary} onClick={() => fileInputRef.current?.click()}>
                <Icon name="upload" size={14} />{t("uploadButton")}
              </button>
            )}
          />
        )}
      </div>

      {editorSource && (
        <ThumbnailEditorDialog
          key={editorSource.url}
          universeId={universeId}
          revision={revision}
          sourceUrl={editorSource.url}
          sourceName={editorSource.name}
          onClose={closeEditor}
        />
      )}
    </section>
  );
}
