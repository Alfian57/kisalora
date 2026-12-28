"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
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

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !profile) return;
    setBusy(true);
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
        return;
      }
      notifySuccess(t("projectSaved"));
      router.refresh();
    } catch {
      notifyError(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  const publicUrl = profile && entry?.slug ? `/${locale}/creators/${profile.slug}/${entry.slug}` : null;

  return (
    <section className={styles.panel} aria-labelledby="portfolio-publisher-heading">
      <div className={styles.panelHead}>
        <h2 id="portfolio-publisher-heading"><Icon name="globe" size={17} />{t("publishShowcaseTitle")}</h2>
        <p>{t("publishShowcaseSubtitle")}</p>
      </div>

      {!profile ? (
        <div style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
          <p style={{ margin: 0 }}>{t("profileRequired")}</p>
          <Link className={workspace.primary} href={`/${locale}/studio/portfolio`}>
            {t("setupProfileAction")}
          </Link>
        </div>
      ) : (
        <form onSubmit={save} style={{ display: "grid", gap: "0.85rem" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.75rem" }}>
            <label>
              <FieldCaption required>{t("entryTitle")}</FieldCaption>
              <input required maxLength={100} value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} />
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
            <textarea required rows={3} maxLength={2400} value={preview} disabled={busy} onChange={(e) => setPreview(e.target.value)} />
          </label>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.75rem" }}>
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
              <input maxLength={180} value={tagsRaw} disabled={busy} placeholder="fantasy, trailer, 9:16" onChange={(e) => setTagsRaw(e.target.value)} />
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
                      className={selected ? workspace.primary : workspace.secondary}
                      onClick={() => toggleGallery(img.id)}
                      style={{ fontSize: "0.78rem", padding: "0.35rem 0.65rem" }}
                    >
                      {selected ? "✓ " : ""}{(img.originalName ?? "Image").slice(0, 26)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <input type="checkbox" checked={published} disabled={busy || !profile.isPublic} onChange={(e) => setPublished(e.target.checked)} />
            <span>{profile.isPublic ? t("publishToggle") : t("profilePrivate")}</span>
          </label>

          <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "center" }}>
            <button type="submit" className={workspace.primary} disabled={busy}>
              <Icon name="save" size={14} />{busy ? t("working") : t("saveShowcase")}
            </button>
            {publicUrl && published && profile.isPublic && (
              <Link className={workspace.secondary} href={publicUrl} target="_blank">
                <Icon name="globe" size={14} />{t("openShowcase")}
              </Link>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
