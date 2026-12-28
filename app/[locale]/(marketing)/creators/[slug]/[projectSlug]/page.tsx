import { cache } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { UserAvatar } from "@/app/user-avatar";
import { routing } from "@/i18n/routing";
import { getAccount } from "@/lib/auth/session";
import { formatAppDate } from "@/lib/time/jakarta";
import { buildAlternates, buildPublicRobots, buildSocialMetadata, getSiteOrigin } from "@/lib/seo";
import { publicPortfolioEntry } from "@/modules/portfolio/service";
import chrome from "../../../../(studio)/studio/chrome/studio.module.css";
import { LandingHeader } from "../../../landing-header";
import { PublicFooter } from "../../../site-information";
import { ShareToolkit } from "../share-toolkit";
import css from "../creator-portfolio.module.css";

export const instant = false;

const loadEntry = cache(async (slug: string, projectSlug: string, viewerId?: string) =>
  publicPortfolioEntry(slug, projectSlug, viewerId),
);

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/creators/[slug]/[projectSlug]">): Promise<Metadata> {
  const { locale, slug, projectSlug } = await params;
  const safeLocale = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  const data = await loadEntry(slug, projectSlug, undefined);
  if (!data) return { title: "Kisalora", robots: { index: false, follow: false } };

  const path = `/creators/${data.profile.slug}/${data.entry.slug}`;
  const title = `${data.entry.title} — ${data.profile.displayName}`;
  const description = data.entry.preview.slice(0, 180);

  return {
    title,
    description,
    alternates: buildAlternates(safeLocale, path),
    robots: buildPublicRobots(),
    ...buildSocialMetadata({
      locale: safeLocale,
      path,
      title: `${title} · Kisalora`,
      description,
      variant: "creator",
      type: "website",
      ogTitle: data.entry.title,
      ogSubtitle: description,
      username: data.profile.slug,
    }),
  };
}

export default async function PublicPortfolioProjectPage({
  params,
}: PageProps<"/[locale]/creators/[slug]/[projectSlug]">) {
  const [{ slug, projectSlug }, t, locale, account] = await Promise.all([
    params,
    getTranslations("portfolio"),
    getLocale(),
    getAccount(),
  ]);
  const data = await loadEntry(slug, projectSlug, account?.id);
  if (!data) notFound();

  const origin = getSiteOrigin();
  const shareUrl = `${origin}/${locale}/creators/${data.profile.slug}/${data.entry.slug}`;

  return (
    <>
      <LandingHeader path={`/creators/${slug}/${projectSlug}`} />
      <div className={`${chrome.studio} ${css.shell}`} data-studio="">
        <main className={css.page} id="main-content" tabIndex={-1}>
          <div className={css.topBar}>
            <Link className={css.backLink} href={`/${locale}/creators/${data.profile.slug}`}>
              <Icon name="chevronLeft" size={16} />
              {data.profile.displayName}
            </Link>
          </div>

          <header className={css.profileBanner}>
            <div className={css.profileIdentity}>
              <UserAvatar name={data.profile.displayName} avatarUrl={data.profile.avatarUrl} size={48} className={css.avatar} />
              <div className={css.profileCopy}>
                <div className={css.profileMetaRow}>
                  <span className={css.eyebrow}>{data.entry.category}</span>
                  <span aria-hidden="true" className={css.metaSep}>·</span>
                  <span className={css.statText}>{t("viewsCount", { count: data.entry.viewCount })}</span>
                  <span aria-hidden="true" className={css.metaSep}>·</span>
                  <span className={css.statText}>{formatAppDate(data.entry.updatedAt, locale === "id" ? "id" : "en")}</span>
                </div>
                <h1 className={css.displayName}>{data.entry.title}</h1>
                <p className={css.bio}>{data.entry.preview}</p>
              </div>
            </div>
            <ShareToolkit
              url={shareUrl}
              title={`${data.entry.title} · ${data.profile.displayName} on Kisalora`}
              copyLabel={t("copyShareLink")}
              copiedLabel={t("shareLinkCopied")}
              shareLabel={t("shareProject")}
            />
          </header>

          {data.entry.showcaseVideoUrl && (
            <section className={css.section}>
              <video
                controls
                preload="metadata"
                poster={data.entry.coverUrl ?? undefined}
                src={data.entry.showcaseVideoUrl}
                style={{ width: "100%", maxHeight: "72vh", borderRadius: "14px", background: "#101214", border: "1px solid rgba(223,190,120,0.22)" }}
              />
            </section>
          )}

          {!data.entry.showcaseVideoUrl && data.entry.coverUrl && (
            <section className={css.section}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={data.entry.coverUrl}
                alt={data.entry.title}
                style={{ width: "100%", maxHeight: "68vh", objectFit: "cover", borderRadius: "14px", border: "1px solid rgba(223,190,120,0.22)" }}
              />
            </section>
          )}

          {data.entry.galleryUrls.length > 0 && (
            <section className={css.section}>
              <div className={css.sectionHeader}>
                <h2>{t("galleryTitle")}</h2>
                <span className={css.sectionCount}>{data.entry.galleryUrls.length}</span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: "0.85rem" }}>
                {data.entry.galleryUrls.map((imgUrl, idx) => (
                  <a key={imgUrl} href={imgUrl} target="_blank" rel="noopener noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imgUrl}
                      alt={`${data.entry.title} #${idx + 1}`}
                      style={{ width: "100%", aspectRatio: "16 / 10", objectFit: "cover", borderRadius: "10px", border: "1px solid rgba(223,190,120,0.18)" }}
                    />
                  </a>
                ))}
              </div>
            </section>
          )}

          {data.entry.tags.length > 0 && (
            <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
              {data.entry.tags.map((tag) => (
                <span
                  key={tag}
                  style={{ padding: "0.25rem 0.65rem", borderRadius: "999px", background: "rgba(16,37,31,0.7)", border: "1px solid rgba(142,196,160,0.3)", fontSize: "0.8rem", color: "#8EC4A0" }}
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </main>
      </div>
      <PublicFooter />
    </>
  );
}
