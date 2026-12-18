import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import styles from "@/app/workspace.module.css";
import { requireAccount } from "@/lib/auth/session";
import { adminOverview } from "@/modules/admin/overview";
import { portfolioModerationQueue } from "@/modules/portfolio/service";
import { PortfolioModeration } from "./portfolio-moderation";

export const metadata: Metadata = { robots: { index: false } };

async function Overview() {
  const [locale, t, format, portfolioCopy] = await Promise.all([
    getLocale(), getTranslations("admin"), getFormatter(), getTranslations("portfolio"),
  ]);
  const account = await requireAccount(locale);
  if (account.role !== "admin") notFound();
  const totals = await adminOverview(account.role);
  const moderation = await portfolioModerationQueue(account.role);
  const metrics = [
    { label: t("accounts"), value: format.number(totals.accounts) },
    { label: t("universes"), value: format.number(totals.universes) },
    { label: t("images"), value: format.number(totals.images) },
    { label: t("space"), value: format.number(totals.imageBytes / 1e6, { style: "unit", unit: "megabyte" }) },
  ];
  return (
    <>
      <a className={styles.breadcrumb} href={`/${locale}/studio`}>{t("studio")}</a>
      <h1 className={styles.title}>{t("title")}</h1>
      <dl className={styles.grid}>
        {metrics.map(({ label, value }) => (
          <div className={styles.panel} key={label}>
            <dt>{label}</dt>
            <dd className={styles.cardTitle}>{value}</dd>
          </div>
        ))}
      </dl>
      <PortfolioModeration comments={moderation.comments.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }))}
        reports={moderation.reports.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }))}
        copy={{ title: portfolioCopy("moderationTitle"), empty: portfolioCopy("moderationEmpty"),
          commentFor: portfolioCopy("commentFor"), reportFor: portfolioCopy("reportFor"), approve: portfolioCopy("approve"),
          reject: portfolioCopy("reject"), reviewed: portfolioCopy("markReviewed"), dismiss: portfolioCopy("dismiss"),
          failed: portfolioCopy("moderationFailed") }} />
    </>
  );
}

export default async function AdminPage() {
  const t = await getTranslations("studio");
  return (
    <main className={styles.content}>
      <Suspense fallback={<p role="status">{t("loading")}</p>}><Overview /></Suspense>
    </main>
  );
}
