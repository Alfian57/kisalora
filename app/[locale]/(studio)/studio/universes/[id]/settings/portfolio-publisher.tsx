"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { ConfirmationDialog } from "@/app/confirmation-button";
import dialogStyles from "@/app/dialog.module.css";
import workspace from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import styles from "../overview.module.css";

type MediaItem = {
  id: string;
  assetType: "image" | "video" | "audio";
  originalName: string | null;
};

type ExistingEntry = {
  slug: string;
  title: string;
  preview: string;
  published: boolean;
  coverAssetId: string | null;
  showcaseVideoAssetId: string | null;
  galleryAssetIds: string[];
  category: string;
  tags: string[];
};

export function PortfolioPublisher({
  universeId,
  universeName,
  universeDescription,
  profile,
  entry,
  media,
}: {
  universeId: string;
  universeName: string;
  universeDescription: string;
  profile: { slug: string; isPublic: boolean } | null;
  entry: ExistingEntry | null;
  media: MediaItem[];
}) {
  const locale = useLocale();
  const t = useTranslations("portfolio");
  const router = useRouter();
  const d = useTranslations("dialogs");
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState(false);
  const [error, setError] = useState("");

  const images = media.filter((m) => m.assetType === "image");
  const videos = media.filter((m) => m.assetType === "video");

  const [title, setTitle] = useState(entry?.title ?? universeName);
  const [preview, setPreview] = useState(entry?.preview ?? (universeDescription || universeName));
  const [published, setPublished] = useState(entry?.published ?? false);
  const [coverAssetId, setCoverAssetId] = useState(entry?.coverAssetId ?? "");
  const [showcaseVideoAssetId, setShowcaseVideoAssetId] = useState(entry?.showcaseVideoAssetId ?? "");
  const [galleryIds, setGalleryIds] = useState<string[]>(entry?.galleryAssetIds ?? []);
  const [category, setCategory] = useState(entry?.category ?? "general");
  const [tagsRaw, setTagsRaw] = useState((entry?.tags ?? []).join(", "));
  const [busy, setBusy] = useState(false);

  function toggleGallery(id: string) {
    setGalleryIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 6 ? [...prev, id] : prev,
    );
  }

  async function persist(): Promise<string | void> {
    if (busy || !profile) return t("failed");
    setBusy(true);
    setError("");
    try {
      const tags = tagsRaw.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 8);
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/portfolio`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          preview: preview.trim(),
          published,
          coverAssetId: coverAssetId || null,
          showcaseVideoAssetId: showcaseVideoAssetId || null,
          galleryAssetIds: galleryIds,
          category: category.trim() || "general",
          tags,
        }),
      });
      if (!res.ok) {
        notifyError(t("failed"));
        return t("failed");
      }
      notifySuccess(t("projectSaved"));
      setOpen(false);
      router.refresh();
    } catch {
      notifyError(t("failed"));
      return t("failed");
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !profile || confirmation) return;
    if (published !== Boolean(entry?.published)) setConfirmation(true);
    else setError((await persist()) ?? "");
  }

  const publicUrl = profile && entry?.slug ? `/${locale}/creators/${profile.slug}/${entry.slug}` : null;

  return (
    <section className={styles.panel} aria-labelledby="portfolio-publisher-heading">
      <div className={styles.panelHead}>
        <h2 id="portfolio-publisher-heading"><Icon name="globe" size={17} />{t("publishShowcaseTitle")}</h2>

      </div>

      {!profile ? (
        <StudioHubEmpty
          embedded
          headingLevel={3}
          icon="globe"
          title={t("publishShowcaseTitle")}
          description={t("profileRequired")}
          action={(
            <Link className={workspace.primary} href={`/${locale}/studio/portfolio`}>
              {t("setupProfileAction")}
            </Link>
          )}
        />
      ) : (
        <>
          <div className={styles.settingRow}>
            <div className={styles.settingRowInfo}>
              <strong>{entry?.title ?? universeName}</strong>
              <p>{entry?.published ? (profile.isPublic ? t("entryPublicStatus") : t("entryProfileHiddenStatus")) : entry ? t("entryDraftStatus") : t("entryNotPrepared")}</p>
            </div>
            <div className={workspace.actions}>
              {publicUrl && entry?.published && profile.isPublic && (
                <Link className={workspace.secondary} href={publicUrl} target="_blank"><Icon name="globe" size={14} />{t("openShowcase")}</Link>
              )}
              <button type="button" className={workspace.primary} aria-haspopup="dialog" onClick={() => {
                setTitle(entry?.title ?? universeName);
                setPreview(entry?.preview ?? (universeDescription || universeName));
                setPublished(entry?.published ?? false);
                setCoverAssetId(entry?.coverAssetId ?? "");
                setShowcaseVideoAssetId(entry?.showcaseVideoAssetId ?? "");
                setGalleryIds(entry?.galleryAssetIds ?? []);
                setCategory(entry?.category ?? "general");
                setTagsRaw((entry?.tags ?? []).join(", "));
                setError("");
                setOpen(true);
              }}>
                <Icon name={entry ? "edit" : "plus"} size={15} />{entry ? t("editEntry") : t("createEntry")}
              </button>
            </div>
          </div>
          <StudioActionDialog open={open} onClose={() => setOpen(false)} busy={busy} wide title={t("publishShowcaseTitle")} description={t("publishShowcaseSubtitle")}>
            <form onSubmit={save} className={`${workspace.form} ${workspace.section}`}>
              <div className={dialogStyles.cols2}>
                <label>
                  <FieldCaption required>{t("entryTitle")}</FieldCaption>
                  <input placeholder={t("entryTitlePlaceholder")} required maxLength={100} value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} />
                </label>
                <label>
                  <FieldCaption>{t("categoryLabel")}</FieldCaption>
                  <select value={category} disabled={busy} onChange={(e) => setCategory(e.target.value)}>
                    <option value="general">{t("categories.general")}</option>
                    <option value="short_film">{t("categories.short_film")}</option>
                    <option value="animation">{t("categories.animation")}</option>
                    <option value="trailer_ad">{t("categories.trailer_ad")}</option>
                    <option value="worldbuilding">{t("categories.worldbuilding")}</option>
                    <option value="music_video">{t("categories.music_video")}</option>
                  </select>
                </label>
              </div>

              <label>
                <FieldCaption required>{t("entryPreview")}</FieldCaption>
                <textarea placeholder={t("previewPlaceholder")} required rows={3} maxLength={2400} value={preview} disabled={busy} onChange={(e) => setPreview(e.target.value)} />
              </label>

              <div className={dialogStyles.cols2}>
                <label>
                  <FieldCaption>{t("coverMediaLabel")}</FieldCaption>
                  <select value={coverAssetId} disabled={busy} onChange={(e) => setCoverAssetId(e.target.value)}>
                    <option value="">{t("noMediaOption")}</option>
                    {images.map((img) => <option key={img.id} value={img.id}>{img.originalName}</option>)}
                  </select>
                </label>
                <label>
                  <FieldCaption>{t("showcaseVideoLabel")}</FieldCaption>
                  <select value={showcaseVideoAssetId} disabled={busy} onChange={(e) => setShowcaseVideoAssetId(e.target.value)}>
                    <option value="">{t("noMediaOption")}</option>
                    {videos.map((vid) => <option key={vid.id} value={vid.id}>{vid.originalName}</option>)}
                  </select>
                </label>
                <label>
                  <FieldCaption>{t("tagsLabel")}</FieldCaption>
                  <input maxLength={180} value={tagsRaw} disabled={busy} placeholder={locale === "id" ? "fantasi, trailer, 9:16" : "fantasy, trailer, 9:16"} onChange={(e) => setTagsRaw(e.target.value)} />
                </label>
              </div>

              {images.length > 0 && (
                <div style={{ display: "grid", gap: "0.4rem" }}>
                  <FieldCaption>{t("galleryPickerLabel")} ({galleryIds.length}/6)</FieldCaption>
                  <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
                    {images.slice(0, 12).map((img) => {
                      const selected = galleryIds.includes(img.id);
                      return (
                        <button
                          key={img.id}
                          type="button"
                          className={workspace.secondary}
                          aria-pressed={selected}
                          disabled={busy || (!selected && galleryIds.length >= 6)}
                          onClick={() => toggleGallery(img.id)}
                          style={{
                            fontSize: "0.78rem",
                            padding: "0.35rem 0.65rem",
                            ...(selected ? { background: "var(--studio-active)", borderColor: "#3a604b", color: "var(--studio-green)" } : {}),
                          }}
                        >
                          {selected && <Icon name="check" size={12} />}
                          {(img.originalName ?? "Image").slice(0, 26)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <label className={workspace.checkRow}>
                <input type="checkbox" checked={published} disabled={busy || !profile.isPublic} onChange={(e) => setPublished(e.target.checked)} />
                <span>{profile.isPublic ? t("publishToggle") : t("profilePrivate")}</span>
              </label>

              {error && <p className={dialogStyles.error} role="alert">{error}</p>}
              <div className={dialogStyles.actions}>
                <button type="button" className={workspace.secondary} disabled={busy} onClick={() => setOpen(false)}>{d("cancel")}</button>
                <button type="submit" className={workspace.primary} disabled={busy}>
                  <Icon name="save" size={14} />{busy ? t("working") : t("saveShowcase")}
                </button>
              </div>
            </form>
          </StudioActionDialog>
          {confirmation && <ConfirmationDialog
            title={published ? t("publishEntryTitle") : t("unpublish")}
            label={published ? t("publishEntryTitle") : t("unpublish")}
            message={published ? t("publishEntryConfirm") : t("hideEntryConfirm")}
            subject={title}
            destructive={!published}
            onConfirm={persist}
            onClose={() => setConfirmation(false)}
          />}
        </>
      )}
    </section>
  );
}
