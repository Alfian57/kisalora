import Image from "next/image";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import type { CatalogPlan } from "@/modules/plans/service";
import { localizedPrice } from "@/modules/plans/pricing-display";
import layout from "./film-landing.module.css";
import styles from "./subscription-comparison.module.css";

const pricingCheckedOn = "2026-12-19";
const separateSubscriptions = [
  {
    id: "midjourney",
    plan: "Midjourney Basic",
    logo: "/marketing/brands/midjourney.svg",
    priceCents: 1000,
    source: "https://docs.midjourney.com/hc/en-us/articles/27870484040333-Comparing-Midjourney-Plans",
  },
  {
    id: "runway",
    plan: "Runway Standard",
    logo: "/marketing/brands/runway.svg",
    priceCents: 1500,
    source: "https://runway.com/pricing",
  },
  {
    id: "elevenlabs",
    plan: "ElevenLabs Starter",
    logo: "/marketing/brands/elevenlabs.svg",
    priceCents: 600,
    source: "https://elevenlabs.io/pricing",
  },
] as const;

export async function SubscriptionComparison({ catalog }: { catalog: CatalogPlan[] }) {
  const starter = catalog.find(({ code }) => code === "starter");
  if (!starter) return null;

  const [locale, t, plans, pricing, format] = await Promise.all([
    getLocale(),
    getTranslations("landing.subscriptionComparison"),
    getTranslations("landing.plans"),
    getTranslations("pricing"),
    getFormatter(),
  ]);
  const total = separateSubscriptions.reduce((sum, { priceCents }) => sum + priceCents, 0);
  const difference = total - starter.priceCents;
  const price = (cents: number) => {
    const { amount, options } = localizedPrice(cents, locale);
    return format.number(amount, options);
  };
  const checkedDate = format.dateTime(new Date(pricingCheckedOn), { dateStyle: "long", timeZone: "Asia/Jakarta" });

  return (
    <section
      aria-labelledby="subscription-comparison-title"
      className={`${styles.section} ${layout.pattern}`}
      id="subscription-comparison"
    >
      <div className={layout.container}>
        <header className={styles.intro}>
          <h2 className={layout.display} id="subscription-comparison-title">{t("title")}</h2>
          <p className={layout.introCopy}>{t("description")}</p>
        </header>

        <div className={styles.panels}>
          <div className={`${styles.panel} ${styles.kisalora}`}>
            <div>
              <h3 className={styles.plan}>Kisalora {pricing("starter")}</h3>
              <p className={styles.caption}>{plans("previewLabel")}</p>
            </div>
            <p className={styles.monthly}>
              <strong>{price(starter.priceCents)}</strong> {plans("perMonth")}
            </p>
            {difference > 0 && <p className={styles.difference}>{t("difference", { price: price(difference) })}</p>}
            <ul className={styles.benefits}>
              <li>{t("workspace")}</li>
              <li>{t("sharedCredits", { total: starter.limits.credits })}</li>
            </ul>
            <a className={layout.textAction} href="#pricing">
              {t("viewPlans")} <span aria-hidden="true">↓</span>
            </a>
          </div>

          <div className={styles.panel}>
            <div>
              <h3 className={styles.plan}>{t("separatePlans")}</h3>
              <p className={styles.caption}>{t("example")}</p>
            </div>
            <p className={styles.monthly}>
              <strong>{price(total)}</strong> {plans("perMonth")}
            </p>
            <dl className={styles.breakdown}>
              {separateSubscriptions.map(({ id, plan, logo, priceCents, source }) => (
                <div key={id}>
                  <dt className={styles.service}>
                    <span aria-hidden="true" className={styles.logoBadge}>
                      <Image alt="" height={20} src={logo} unoptimized width={20} />
                    </span>
                    <div className={styles.serviceInfo}>
                      <a href={source}>{plan} <span aria-hidden="true">↗</span></a>
                      <span className={styles.caption}>{t(id)}</span>
                    </div>
                  </dt>
                  <dd>{price(priceCents)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>

        <p className={styles.method}>
          {t("method")} {t("checkedOn", { date: checkedDate })}
        </p>
      </div>
    </section>
  );
}
