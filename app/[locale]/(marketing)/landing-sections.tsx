import { Cormorant_Garamond } from "next/font/google";
import Image from "next/image";
import { getFormatter, getLocale, getMessages, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { homePath } from "@/i18n/routing";
import { paymentAvailable } from "@/lib/config";
import { getModelRegistryEntry } from "@/modules/generation/model-registry";
import type { CatalogPlan } from "@/modules/plans/service";
import { localizedPrice } from "@/modules/plans/pricing-display";
import closeCard from "@/public/marketing/landing/shot-s03.webp";
import wideCard from "@/public/marketing/landing/shot-s01.webp";
import mediumCard from "@/public/marketing/landing/shot-s02.webp";
import openingFrame from "@/public/marketing/landing/v01.webp";
import closingFrame from "@/public/marketing/landing/v03.webp";
import styles from "./film-landing.module.css";
import landingStyles from "./landing.module.css";
import { SceneLoop } from "./scene-loop";

const italic = Cormorant_Garamond({ style: "italic", weight: "500", subsets: ["latin"] });

const comparison = [
  "aiImageGeneration", "aiCharacterStudio", "aiWorldStudio", "aiSceneGenerator",
  "standardVideo", "aiVoiceGeneration", "aiAutoCaption", "individualShotRegeneration",
  "renders", "renderWatermark", "advancedContinuity", "fullReferenceKit",
  "locations", "stories", "scenes", "shots", "versions", "jobs",
  "maxRenderSeconds", "maxRenderHeight", "premiumGeneration",
  "sequencer", "priorityQueue",
] as const;

const reel = [
  { id: "s01", image: wideCard },
  { id: "s02", image: mediumCard },
  { id: "s03", image: closeCard },
] as const;

export async function FilmOpening() {
  const [t, { landing }] = await Promise.all([getTranslations("landing.opening"), getMessages()]);
  const { film } = landing;

  return (
    <section aria-labelledby="opening-title" className={styles.opening} id="features">
      <div className={`${styles.container} ${styles.openingLayout}`}>
        <div className={styles.openingInner}>
          <div className={styles.openingCopy}>
            <p className={styles.label}>{t("label")}</p>
            <h2 className={styles.display} id="opening-title">
              {t.rich("title", { em: (text) => <em className={italic.className}>{text}</em> })}
            </h2>
            <div className={styles.openingAside}>
              <p>{t("description")}</p>
              <a className={styles.textAction} href="#example">
                {t("action")} <span aria-hidden="true">↓</span>
              </a>
            </div>
          </div>
          <figure className={styles.openingReel}>
            <div className={styles.openingScreen}>
              <SceneLoop
                src="/marketing/landing/v01.mp4"
                poster={openingFrame.src}
              />
            </div>
            <figcaption>
              <strong lang="en">The Verdant Archive</strong>
              <span>{t("sample")}</span>
            </figcaption>
          </figure>
        </div>
        <nav aria-label={film.indexLabel} className={styles.reelCuts}>
          {reel.map(({ id, image }, index) => (
            <a
              className={styles.reelCut}
              data-shot={id}
              href={`#film-${id}`}
              key={id}
            >
              <span className={styles.reelCrop}>
                <Image alt="" className={styles.reelStill} fill sizes="(max-width: 96rem) 30vw, 460px" src={image} />
              </span>
              <span className={styles.reelCaption}>
                <span className={styles.label}><span>0{index + 1} / </span>{film.shots[id].framing}</span>
                <strong>{film.shots[id].title}</strong>
              </span>
              <span aria-hidden="true" className={styles.reelArrow}>↗</span>
            </a>
          ))}
        </nav>
      </div>
    </section>
  );
}

export async function PricingSection({ catalog }: { catalog: CatalogPlan[] }) {
  const [locale, t, format, { landing, publicInfo }] = await Promise.all([
    getLocale(), getTranslations("pricing"), getFormatter(), getMessages(),
  ]);
  const { plans } = landing;
  const signUp = `${homePath(locale)}/sign-up`;
  const checkoutLive = paymentAvailable();
  const cards = catalog.map(({ code, priceCents, limits }) => {
    const { amount, prefix, numberOptions } = localizedPrice(priceCents, locale);
    const price = format.number(amount, numberOptions);
    const storage = limits.storageBytes;
    const size = format.number(storage < 1e9 ? storage / 1e6 : storage / 1e9, {
      style: "unit", unit: storage < 1e9 ? "megabyte" : "gigabyte",
    });
    const allowedEntries = (limits.allowedModelCodes ?? [])
      .map((m) => getModelRegistryEntry(m))
      .filter((e): e is NonNullable<typeof e> => Boolean(e));
    const countByKind = (kind: string) => allowedEntries.filter((e) => e.kind === kind).length;
    return {
      code,
      currency: priceCents ? prefix : null,
      price: priceCents ? price : t("free"),
      features: [
        [plans.worlds, format.number(limits.universes)],
        [plans.characters, format.number(limits.characters)],
        [plans.storage, size],
        [plans.aiCredits, limits.creditPeriod === "once"
          ? t("creditsOnce", { total: limits.credits })
          : t("creditsMonthly", { total: limits.credits })],
        [locale === "id" ? "Model AI" : "AI models", `${countByKind("image")} img · ${countByKind("video")} vid · ${countByKind("llm")} LLM`],
        [plans.maxExport, limits.renders
          ? (
            limits.maxRenderSeconds < 60
              ? `${limits.maxRenderHeight}p · ${format.number(limits.maxRenderSeconds)} ${locale === "id" ? "dtk" : "sec"}${limits.renderWatermark ? (locale === "id" ? " · Watermark" : " · Watermark") : ""}`
              : `${t("exportLimit", { resolution: limits.maxRenderHeight, duration: limits.maxRenderSeconds / 60 })}${limits.renderWatermark ? " · Watermark" : ""}`
          )
          : publicInfo.notAvailable],
      ] as const,
    };
  });

  return (
    <section aria-labelledby="pricing-title" className={styles.pricing} id="pricing">
      <div className={styles.container}>
        <div className={styles.sectionIntro}>
          <div>
            <p className={styles.label}>{plans.label}</p>
            <h2 className={styles.display} id="pricing-title">{plans.title}</h2>
          </div>
          <p className={styles.introCopy}>{plans.preview}</p>
        </div>
        <div className={styles.planGrid}>
          {cards.map(({ code, price, currency, features }) => (
            <article className={styles.planCard} data-recommended={code === "starter" || undefined} key={code}>
              <header>
                <div className={styles.planName}>
                  <h3>{t(code)}</h3>
                  {code === "starter" && <span className={styles.planBadge}>{plans.recommended}</span>}
                </div>
                <p className={styles.price}>
                  {currency && <span>{currency}</span>}
                  {price}
                  {currency && <span>{plans.perMonth}</span>}
                </p>
              </header>
              <p className={styles.planDescription}>{plans[code]}</p>
              <dl className={styles.planFeatures}>
                {features.map(([label, value]) => (
                  <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                ))}
              </dl>
              <div className={styles.planFooter}>
                {code === "explorer" ? (
                  <a className={styles.planAction} href={signUp}>
                    {t("openAccount")} <span aria-hidden="true">↗</span>
                  </a>
                ) : checkoutLive ? (
                  <a className={styles.planAction} href={`${homePath(locale)}/sign-in?${new URLSearchParams({ callbackURL: `${homePath(locale)}/studio/billing?plan=${code}` }).toString()}`}>
                    {locale === "id" ? `Pilih ${t(code)}` : `Choose ${t(code)}`} <span aria-hidden="true">↗</span>
                  </a>
                ) : (
                  <p>{plans.previewLabel}</p>
                )}
              </div>
            </article>
          ))}
        </div>

        <details className={styles.comparison} suppressHydrationWarning>
          <summary>{publicInfo.comparison}</summary>
          <div aria-label={publicInfo.comparison} className={styles.comparisonScroll} role="region" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{publicInfo.feature}</th>
                  {catalog.map(({ code }) => <th key={code} scope="col">{t(code)}</th>)}
                </tr>
              </thead>
              <tbody>
                {comparison.map((key) => (
                  <tr key={key}>
                    <th scope="row">{publicInfo.features[key]}</th>
                    {catalog.map(({ code, limits }) => {
                      const value = limits[key];
                      if (key === "advancedContinuity") {
                        return <td key={code}>{value ? plans.advanced : plans.basic}</td>;
                      }
                      if (key === "renderWatermark") {
                        return (
                          <td key={code}>
                            {value
                              ? (locale === "id" ? "Dengan watermark Kisalora" : "Kisalora watermark")
                              : (locale === "id" ? "Tanpa watermark" : "Watermark-free")}
                          </td>
                        );
                      }
                      if (key === "standardVideo") {
                        return <td key={code}>{value ? publicInfo.yes : plans.notIncluded}</td>;
                      }
                      return (
                        <td key={code}>
                          {typeof value === "number" ? format.number(value) : value ? publicInfo.yes : publicInfo.notAvailable}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    </section>
  );
}

export async function LandingFaq() {
  const { landing } = await getMessages();
  const { faq } = landing;

  const highlights = [
    {
      icon: "book" as const,
      title: faq.cards.explorerTitle,
      body: faq.cards.explorerBody,
    },
    {
      icon: "chat" as const,
      title: faq.cards.supportTitle,
      body: faq.cards.supportBody,
    },
  ];

  return (
    <section aria-labelledby="faq-title" className={styles.faq} id="faq">
      <div className={`${styles.container} ${styles.faqLayout}`}>
        <div className={styles.faqAside}>
          <p className={styles.label}>{faq.label}</p>
          <h2 className={styles.display} id="faq-title">{faq.title}</h2>
          <p className={styles.faqDescription}>{faq.description}</p>
          <ul className={styles.faqCards}>
            {highlights.map((item) => (
              <li className={styles.faqCard} key={item.title}>
                <div className={styles.faqCardHeader}>
                  <span className={styles.faqCardIcon} aria-hidden="true">
                    <Icon name={item.icon} size={17} />
                  </span>
                  <strong>{item.title}</strong>
                </div>
                <p className={styles.faqCardBody}>{item.body}</p>
              </li>
            ))}
          </ul>
        </div>
        <div className={styles.questions}>
          {faq.items.map(({ question, answer }) => (
            <details key={question} suppressHydrationWarning>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export async function FilmOutro() {
  const [locale, t] = await Promise.all([getLocale(), getTranslations()]);

  return (
    <section aria-labelledby="start-title" className={styles.outro}>
      <div className={`${styles.container} ${styles.outroPanel}`}>
        <div className={styles.outroCopy}>
          <h2 className={styles.display} id="start-title">{t("landing.start.title")}</h2>
          <p>{t("landing.start.description")}</p>
          <a className={landingStyles.heroAction} href={`${homePath(locale)}/sign-up`}>
            {t("hero.start")} <span className={landingStyles.arrow} aria-hidden="true">→</span>
          </a>
        </div>
        <SceneLoop
          className={styles.outroArt}
          src="/marketing/landing/v03.mp4"
          poster={closingFrame.src}
        />
      </div>
    </section>
  );
}
