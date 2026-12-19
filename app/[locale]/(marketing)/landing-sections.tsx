import Image from "next/image";
import { getFormatter, getLocale, getMessages, getTranslations } from "next-intl/server";
import { homePath } from "@/i18n/routing";
import { plansCatalog } from "@/modules/plans/catalog";
import character from "@/public/demo/elara-character-sheet.webp";
import forestPortal from "@/public/marketing/hero-forest-portal.webp";
import closeCard from "@/public/marketing/landing/card-close-up.webp";
import wideCard from "@/public/marketing/landing/card-wide.webp";
import mediumCard from "@/public/marketing/landing/card-medium.webp";
import editTable from "@/public/marketing/landing/post.webp";
import openingFrame from "@/public/marketing/landing/v01.webp";
import productionFrame from "@/public/marketing/landing/v02.webp";
import closingFrame from "@/public/marketing/landing/v03.webp";
import styles from "./film-landing.module.css";
import { ProductionRail } from "./production-rail";
import { SceneLoop } from "./scene-loop";

const comparison = [
  "locations", "stories", "scenes", "shots", "versions", "jobs", "renders",
  "maxRenderSeconds", "maxRenderHeight", "standardVideo", "premiumGeneration",
  "advancedContinuity", "sequencer", "priorityQueue",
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
      <div aria-hidden="true" className={styles.openingBackdrop}>
        <Image alt="" fill sizes="100vw" src={forestPortal} />
      </div>
      <div className={`${styles.container} ${styles.openingLayout}`}>
        <div className={styles.openingInner}>
          <div className={styles.openingCopy}>
            <p className={styles.label}>{t("label")}</p>
            <h2 className={styles.display} id="opening-title">
              {t.rich("title", { em: (text) => <em>{text}</em> })}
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
                playLabel={film.play}
                pauseLabel={film.pause}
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
            <a className={styles.reelCut} data-shot={id} href={`#film-${id}`} key={id}>
              <Image alt="" className={styles.reelStill} fill sizes="(max-width: 96rem) 30vw, 460px" src={image} />
              <span className={styles.reelCaption}>
                <span className={styles.label}>0{index + 1} / {film.shots[id].framing}</span>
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

export async function ProductionWorkflow() {
  const { hero, landing } = await getMessages();
  const { production } = landing;

  return (
    <section aria-labelledby="workflow-title" className={styles.production} id="workflow">
      <ProductionRail
        heading={
          <header className={styles.productionLead}>
            <p className={styles.label}>{production.label}</p>
            <h2 id="workflow-title">{production.title}</h2>
            <p className={styles.introCopy}>{production.description}</p>
          </header>
        }
        phaseCount={production.steps.length}
      >
        <ol className={styles.productionSteps} role="list">
          {production.steps.map(({ phase, title, description }, index) => (
            <li key={phase}>
              <div className={styles.productionFrame}>
                {index === 1 ? (
                  <SceneLoop
                    src="/marketing/landing/v02.mp4"
                    poster={productionFrame.src}
                    playLabel={hero.playVideo}
                    pauseLabel={hero.pauseVideo}
                  />
                ) : (
                  <Image alt="" fill sizes="(max-width: 48rem) 100vw, 73vw" src={index === 0 ? character : editTable} />
                )}
              </div>
              <div className={styles.productionStepCopy}>
                <p className={styles.label}>{phase}</p>
                <h3>{title}</h3>
                <p>{description}</p>
              </div>
            </li>
          ))}
        </ol>
      </ProductionRail>
    </section>
  );
}

export async function PricingSection() {
  const [locale, t, format, { landing, publicInfo }] = await Promise.all([
    getLocale(), getTranslations("pricing"), getFormatter(), getMessages(),
  ]);
  const { plans } = landing;
  const signUp = `${homePath(locale)}/sign-up`;
  const cards = plansCatalog.map(({ code, priceCents, currency, limits }) => {
    const price = format.number(priceCents / 100, {
      style: "currency", currency, currencyDisplay: "code", minimumFractionDigits: 0,
    });
    const storage = limits.storageBytes;
    const size = format.number(storage < 1e9 ? storage / 1e6 : storage / 1e9, {
      style: "unit", unit: storage < 1e9 ? "megabyte" : "gigabyte",
    });
    return {
      code,
      price: priceCents === 0 ? t("free") : price,
      features: [
        [plans.worlds, format.number(limits.universes)],
        [plans.characters, format.number(limits.characters)],
        [plans.storage, size],
        [plans.aiCredits, limits.creditPeriod === "once"
          ? t("creditsOnce", { total: limits.credits })
          : t("creditsMonthly", { total: limits.credits })],
        [publicInfo.features.standardVideo, limits.standardVideo ? publicInfo.yes : plans.notIncluded],
        [publicInfo.features.renders, format.number(limits.renders)],
        [plans.maxExport, limits.renders
          ? t("exportLimit", { resolution: limits.maxRenderHeight, duration: limits.maxRenderSeconds / 60 })
          : publicInfo.notAvailable],
        [publicInfo.features.advancedContinuity, limits.advancedContinuity ? plans.advanced : plans.basic],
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
          {cards.map(({ code, price, features }) => (
            <article className={styles.planCard} data-recommended={code === "starter" || undefined} key={code}>
              <header>
                <div className={styles.planName}>
                  <h3>{t(code)}</h3>
                  {code === "starter" && <span className={styles.planBadge}>{plans.recommended}</span>}
                </div>
                <p className={styles.price}>
                  {price}
                  {code !== "explorer" && <span>{plans.perMonth}</span>}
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
                  {plansCatalog.map(({ code }) => <th key={code} scope="col">{t(code)}</th>)}
                </tr>
              </thead>
              <tbody>
                {comparison.map((key) => (
                  <tr key={key}>
                    <th scope="row">{publicInfo.features[key]}</th>
                    {plansCatalog.map(({ code, limits }) => (
                      <td key={code}>
                        {typeof limits[key] === "boolean"
                          ? limits[key] ? publicInfo.yes : publicInfo.notAvailable
                          : format.number(limits[key])}
                      </td>
                    ))}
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

  return (
    <section aria-labelledby="faq-title" className={styles.faq} id="faq">
      <div className={`${styles.container} ${styles.faqLayout}`}>
        <h2 className={styles.display} id="faq-title">{faq.title}</h2>
        <div className={styles.questions}>
          {faq.items.map(({ question, answer }) => (
            <details key={question} suppressHydrationWarning>
              <summary>{question}</summary>
              <div className={styles.faqAnswer}><p>{answer}</p></div>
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
          <a className={styles.action} href={`${homePath(locale)}/sign-up`}>
            {t("hero.start")} <span aria-hidden="true">↗</span>
          </a>
        </div>
        <SceneLoop
          className={styles.outroArt}
          src="/marketing/landing/v03.mp4"
          poster={closingFrame.src}
          playLabel={t("hero.playVideo")}
          pauseLabel={t("hero.pauseVideo")}
        />
      </div>
    </section>
  );
}
