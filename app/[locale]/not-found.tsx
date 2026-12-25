import Image from "next/image";
import Link from "next/link";
import { hasLocale } from "next-intl";
import { getLocale } from "next-intl/server";
import { homePath, routing, type Locale } from "@/i18n/routing";
import { SEO_COPY } from "@/lib/seo";
import emblem from "@/public/brand/kisalora-emblem-transparent.png";
import styles from "./not-found.module.css";

async function resolveLocale(): Promise<Locale> {
  try {
    const candidate = await getLocale();
    return hasLocale(routing.locales, candidate) ? candidate : routing.defaultLocale;
  } catch {
    return routing.defaultLocale;
  }
}

export default async function LocaleNotFound() {
  const locale = await resolveLocale();
  const home = homePath(locale);
  const copy = SEO_COPY[locale].notFound;

  return (
    <main className={styles.shell}>
      <section aria-labelledby="not-found-title" className={styles.card}>
        <div className={styles.brandRow}>
          <Image alt="" className={styles.emblem} height={40} src={emblem} width={40} />
          <span className={styles.brandName}>Kisalora</span>
        </div>

        <p className={styles.kicker}>
          <span aria-hidden="true" className={styles.kickerDot} />
          <span>{copy.kicker}</span>
        </p>

        <h1 className={styles.title} id="not-found-title">
          {copy.title}
        </h1>
        <p className={styles.description}>{copy.description}</p>

        <div className={styles.actions}>
          <Link className={styles.primaryAction} href={home}>
            <span>{copy.homeAction}</span>
            <span aria-hidden="true">→</span>
          </Link>
          <Link className={styles.secondaryAction} href={`${home}/support`}>
            {copy.supportAction}
          </Link>
        </div>
      </section>
    </main>
  );
}
