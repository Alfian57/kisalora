import { getDatabase } from "@/db/client";
import { modelPermittedByContentPolicy } from "@/modules/generation/content-policy";
import {
  applyProviderFallbacksToPlanLimits,
  getProviderAvailabilityMap,
  listEffectiveAvailableModels,
  type ProviderAvailabilityMap,
} from "@/modules/generation/provider-availability";
import { paymentAvailable } from "@/lib/config";
import { estimatePlanOutputSummary, formatExportDuration, localizedPrice } from "@/modules/plans/pricing-display";
import { Cormorant_Garamond } from "next/font/google";
import Image from "next/image";
import { getFormatter, getLocale, getMessages, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { homePath } from "@/i18n/routing";
import { topUpCodes, topUps } from "@/modules/billing/contracts";
import { getModelRegistryEntry } from "@/modules/generation/model-registry";
import { effectiveMonthlyPriceCents, resolvePlanPriceCents } from "@/modules/plans/catalog";
import type { CatalogPlan } from "@/modules/plans/service";
import closeCard from "@/public/marketing/landing/shot-s03.webp";
import wideCard from "@/public/marketing/landing/shot-s01.webp";
import mediumCard from "@/public/marketing/landing/shot-s02.webp";
import openingFrame from "@/public/marketing/landing/v01.webp";
import closingFrame from "@/public/marketing/landing/v03.webp";
import styles from "./film-landing.module.css";
import landingStyles from "./landing.module.css";
import { PricingCardsClient, type PricingCardData } from "./pricing-cards-client";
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
                posterImage={openingFrame}
                posterSizes="(max-width: 48rem) 94vw, (max-width: 96rem) 46vw, 640px"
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
  let activeModelCodes: Set<string> | null = null;
  let providerAvailability: ProviderAvailabilityMap | null = null;
  try {
    const db = getDatabase();
    const [effectiveModels, availability] = await Promise.all([
      listEffectiveAvailableModels(db, { ignoreGenerationOff: true }),
      getProviderAvailabilityMap(db),
    ]);
    activeModelCodes = new Set(effectiveModels.map((m) => m.code));
    providerAvailability = availability;
  } catch {
    // Fallback to static registry during isolated/build-time render when DB is unavailable
  }
  const { plans } = landing;
  const signUp = `${homePath(locale)}/sign-up`;
  const isId = locale === "id";
  const cards: PricingCardData[] = catalog.map((plan) => {
    const { code, priceCents } = plan;
    const limits = providerAvailability
      ? applyProviderFallbacksToPlanLimits(plan.limits, providerAvailability)
      : plan.limits;
    const annualCents = resolvePlanPriceCents(plan, "year");
    const annualMonthlyCents = effectiveMonthlyPriceCents(plan, "year");
    const monthlyDisplay = localizedPrice(priceCents, locale);
    const annualMonthlyDisplay = localizedPrice(annualMonthlyCents, locale);
    const annualTotalDisplay = localizedPrice(annualCents, locale);
    const storage = limits.storageBytes;
    const size = format.number(storage < 1e9 ? storage / 1e6 : storage / 1e9, {
      style: "unit", unit: storage < 1e9 ? "megabyte" : "gigabyte",
    });
    const allowedEntries = (limits.allowedModelCodes ?? [])
      .filter((m) => !activeModelCodes || activeModelCodes.has(m))
      .map((m) => getModelRegistryEntry(m))
      .filter((e): e is NonNullable<typeof e> => e !== undefined && modelPermittedByContentPolicy(e.code, true));
    const countByKind = (kind: string) => allowedEntries.filter((e) => e.kind === kind).length;
    const ctaHref = code === "explorer"
      ? signUp
      : `${homePath(locale)}/sign-in?${new URLSearchParams({ callbackURL: `${homePath(locale)}/studio/billing?plan=${code}&interval=month` }).toString()}`;
    const ctaAnnualHref = code === "explorer"
      ? signUp
      : `${homePath(locale)}/sign-in?${new URLSearchParams({ callbackURL: `${homePath(locale)}/studio/billing?plan=${code}&interval=year` }).toString()}`;
    return {
      code,
      name: t(code),
      description: plans[code],
      monthlyCurrency: priceCents ? monthlyDisplay.prefix : null,
      monthlyPrice: priceCents ? format.number(monthlyDisplay.amount, monthlyDisplay.numberOptions) : t("free"),
      annualMonthlyPrice: priceCents ? format.number(annualMonthlyDisplay.amount, annualMonthlyDisplay.numberOptions) : t("free"),
      annualTotalLabel: format.number(annualTotalDisplay.amount, annualTotalDisplay.options),
      monthlyUsdRef: isId && priceCents ? `$${(priceCents / 100).toFixed(2)} USD / bulan` : null,
      annualUsdRef: isId && annualCents ? `$${(annualCents / 100).toFixed(2)} USD / tahun` : null,
      perMonth: plans.perMonth,
      billedAnnuallyLabel: isId ? "Ditagih tahunan" : "Billed annually",
      recommendedLabel: plans.recommended,
      anchorLabel: isId ? "Untuk Tim & Agensi" : "Pro Studio & Teams",
      ctaHref,
      ctaAnnualHref,
      ctaLabel: code === "explorer" ? t("openAccount") : isId ? `Pilih ${t(code)}` : `Choose ${t(code)}`,
      previewLabel: plans.previewLabel,
      features: [
        [plans.worlds, format.number(limits.universes)],
        [plans.characters, format.number(limits.characters)],
        [
          isId ? "Lokasi & cerita" : "Places & stories",
          isId
            ? `${format.number(limits.locations)} lokasi · ${format.number(limits.stories)} cerita`
            : `${format.number(limits.locations)} places · ${format.number(limits.stories)} stories`,
        ],
        [plans.storage, size],
        [plans.aiCredits, limits.creditPeriod === "once"
          ? t("creditsOnce", { total: limits.credits })
          : t("creditsMonthly", { total: limits.credits })],
        [isId ? "Estimasi output" : "Est. output", estimatePlanOutputSummary(limits.credits, limits.creditPeriod, locale)],
        [isId ? "Kolaborator" : "Collaborators", limits.collaborators > 0
          ? `${format.number(limits.collaborators)} ${isId ? "/ dunia" : "/ world"}`
          : (isId ? "Solo" : "Solo")],
        [isId ? "Model AI" : "AI models", `${countByKind("image")} img · ${countByKind("video")} vid · ${countByKind("audio")} audio · ${countByKind("llm")} LLM`],
        [plans.maxExport, limits.renders !== 0
          ? `${limits.maxRenderHeight}p · ${formatExportDuration(limits.maxRenderSeconds, locale)}${limits.renderWatermark ? " · Watermark" : ""}`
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
          <p className={styles.introCopy}>{plans.preview} {!paymentAvailable() && plans.checkoutPending}</p>
        </div>
        <PricingCardsClient
          annualLabel={isId ? "Tahunan" : "Annual"}
          cards={cards}
          monthlyLabel={isId ? "Bulanan" : "Monthly"}
          saveBadge={isId ? "Hemat hingga 23%" : "Save up to 23%"}
        />

        <div className={styles.topUpsBlock} id="top-ups">
          <div className={styles.topUpsHeader}>
            <div>
              <p className={styles.label}>{plans.topUpsLabel}</p>
              <h3 className={styles.topUpsTitle}>{plans.topUpsTitle}</h3>
            </div>
            <p className={styles.topUpsSubtitle}>{plans.topUpsSubtitle}</p>
          </div>
          <div className={styles.topUpsGrid}>
            {topUpCodes.map((code) => {
              const pack = topUps[code];
              const display = localizedPrice(pack.priceCents, locale);
              const usdPrice = `$${(pack.priceCents / 100).toFixed(2)} USD`;
              const topUpHref = `${homePath(locale)}/sign-in?${new URLSearchParams({ callbackURL: `${homePath(locale)}/studio/billing` }).toString()}`;
              return (
                <article className={styles.topUpCard} key={code}>
                  <div className={styles.topUpMeta}>
                    <h4>{pack.name}</h4>
                    <span className={styles.topUpCredits}>
                      {format.number(pack.credits)} {isId ? "kredit AI" : "AI credits"}
                    </span>
                  </div>
                  <p className={styles.topUpPrice}>
                    <span>{display.prefix}</span>
                    {format.number(display.amount, display.numberOptions)}
                  </p>
                  {isId && <p className={styles.topUpUsd}>{usdPrice}</p>}
                  <a className={styles.topUpAction} href={topUpHref}>
                    {plans.topUpsCta} <span aria-hidden="true">↗</span>
                  </a>
                </article>
              );
            })}
          </div>
          <p className={styles.topUpsNote}>{plans.topUpsNote}</p>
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
                      if (key === "renders" || key === "maxRenderSeconds") {
                        return (
                          <td key={code}>
                            {value === null
                              ? (locale === "id" ? "Tanpa batas" : "Unlimited")
                              : key === "maxRenderSeconds"
                                ? formatExportDuration(value as number, locale)
                                : format.number(value as number)}
                          </td>
                        );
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
          posterImage={closingFrame}
          posterSizes="(max-width: 48rem) 94vw, 88rem"
        />
      </div>
    </section>
  );
}
