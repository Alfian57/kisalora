import type { Metadata } from "next";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import styles from "@/app/workspace.module.css";
import { plansCatalog } from "@/modules/plans/catalog";
import { LandingHeader } from "../landing-header";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pricing");
  return { title: `${t("title")} · Kisalora`, description: t("description") };
}

export default async function PricingPage() {
  const [locale, t, format] = await Promise.all([getLocale(), getTranslations("pricing"), getFormatter()]);

  return (
    <>
      <LandingHeader path="/pricing" />
      <main className={styles.content}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.intro}>{t("description")} {t("preview")}</p>
        <div className={styles.grid}>
          {plansCatalog.map((plan) => {
            const price = format.number(plan.priceCents / 100, {
              style: "currency", currency: plan.currency, currencyDisplay: "code",
            });
            const isFree = plan.priceCents === 0;
            const storage = plan.limits.storageBytes;
            const size = format.number(storage < 1e9 ? storage / 1e6 : storage / 1e9, {
              style: "unit", unit: storage < 1e9 ? "megabyte" : "gigabyte",
            });
            return (
              <article className={styles.panel} key={plan.code}>
                <h2 className={styles.cardTitle}>{t(plan.code)}</h2>
                <p className={styles.price}>{isFree ? t("free") : t("monthly", { price })}</p>
                <ul className={styles.cardText} role="list">
                  <li>{t("universes", { total: plan.limits.universes })}</li>
                  <li>{t("characters", { total: plan.limits.characters })}</li>
                  <li>{t("storage", { size })}</li>
                  {!isFree && <li>{t("credits", { total: plan.limits.credits })}</li>}
                </ul>
                {isFree && <a className={styles.primary} href={`/${locale}/sign-up`}>{t("openAccount")}</a>}
              </article>
            );
          })}
        </div>
      </main>
    </>
  );
}
