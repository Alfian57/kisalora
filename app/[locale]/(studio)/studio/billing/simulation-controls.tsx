import Link from "next/link";
import { getFormatter, getLocale, getMessages, getTranslations } from "next-intl/server";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import { getDatabase } from "@/db/client";
import { activePlanCatalog } from "@/modules/plans/service";
import { localizedPrice } from "@/modules/plans/pricing-display";
import { getModelRegistryEntry } from "@/modules/generation/model-registry";
import { billingActivity } from "@/modules/billing/service";
import type { ActivePromoOffer } from "@/modules/billing/vouchers";
import { checkoutStates, paidPlans, topUpCodes, topUps } from "@/modules/billing/contracts";
import css from "./billing.module.css";
import { BillingAction, CheckoutButton } from "./billing-actions";
import { PromoFab } from "./promo-fab";

export async function BillingControls({ ownerId, currentPlan, underReview, mode, promo = null, selectedPlan = null }: {
  ownerId: string;
  currentPlan: string;
  underReview: boolean;
  mode: "mock" | "test" | "live";
  promo?: ActivePromoOffer | null;
  selectedPlan?: string | null;
}) {
  const [locale, { billing: copy, publicInfo, landing }, t, pricing, format, activity, catalog] = await Promise.all([
    getLocale(),
    getMessages(),
    getTranslations("billing"),
    getTranslations("pricing"),
    getFormatter(),
    billingActivity(getDatabase(), ownerId),
    activePlanCatalog(),
  ]);
  const isId = locale === "id";
  const { purchases, subscription, scheduledPlan } = activity;
  const simulation = mode === "mock";
  const paid = currentPlan !== "explorer";
  const canRenew = Boolean(
    simulation && !underReview && subscription && !subscription.endedAt && !subscription.cancelAtPeriodEnd
    && subscription.periodEnd <= new Date(),
  );

  const catalogMoney = (priceCents: number) => {
    const { amount, options } = localizedPrice(priceCents, locale);
    return format.number(amount, options);
  };
  const usdDollar = (priceCents: number) => `$${Math.round(priceCents / 100)}`;
  const money = (priceCents: number, currency = "USD") =>
    format.number(priceCents / 100, { style: "currency", currency, currencyDisplay: "code" });
  const formatStorage = (bytes: number) =>
    bytes >= 1e9
      ? format.number(bytes / 1e9, { style: "unit", unit: "gigabyte", maximumFractionDigits: 1 })
      : format.number(bytes / 1e6, { style: "unit", unit: "megabyte", maximumFractionDigits: 0 });

  return (
    <section className={css.sectionBlock} aria-labelledby="simulation-title">
      <div className={css.sectionTop}>
        <div className={css.sectionHeader}>
          <h2 className={css.sectionTitle} id="simulation-title">
            {simulation ? copy.simulateBilling : copy.purchaseOptions}
          </h2>
          <p className={css.sectionSubtitle}>
            {simulation ? copy.mockDescription : mode === "test" ? copy.dodoTestDescription : copy.dodoLiveDescription}
          </p>
          {isId && <p className={css.promoEstimate}>{copy.currencyEstimate}</p>}
        </div>
      </div>

      {(paid || canRenew) && subscription && (
        <div className={css.cycleStrip}>
          <span>
            {t("cycleEnds", { date: format.dateTime(subscription.periodEnd, { dateStyle: "medium" }) })}
            {" · "}
            {subscription.cancelAtPeriodEnd
              ? copy.cancelsAtEnd
              : scheduledPlan
                ? t("scheduled", { plan: pricing(scheduledPlan) })
                : copy.noChange}
          </span>
          <div className={css.manageActions}>
            {paid && !subscription.cancelAtPeriodEnd && (!scheduledPlan || simulation) && (
              <BillingAction
                copy={copy}
                path="/api/v1/billing/cancel"
                label={copy.cancelSubscription}
                variant="danger"
                confirmation={{ message: copy.cancelSubscriptionConfirm, destructive: true }}
              />
            )}
            {paid && !simulation && (
              <BillingAction
                copy={copy}
                path="/api/v1/billing/portal"
                label={copy.portal}
                portalLocale={isId ? "id" : "en"}
              />
            )}
            {simulation && !underReview && canRenew && (
              <BillingAction
                copy={copy}
                path="/api/v1/billing/simulate-renewal"
                body={{ periodEnd: subscription.periodEnd.toISOString() }}
                label={copy.renew}
                variant="primary"
              />
            )}
          </div>
        </div>
      )}

      {!underReview && (
        <>
          <div className={css.planGrid}>
            {paidPlans.map((code) => {
              const plan = catalog.find((item) => item.code === code);
              if (!plan) return null;
              const isCurrent = code === currentPlan;
              const isScheduled = code === scheduledPlan;
              const isRecommended = code === "starter" && !isCurrent;
              const allowedEntries = (plan.limits.allowedModelCodes ?? [])
                .map((m) => getModelRegistryEntry(m))
                .filter((e): e is NonNullable<typeof e> => Boolean(e));
              const imgCount = allowedEntries.filter((e) => e.kind === "image").length;
              const vidCount = allowedEntries.filter((e) => e.kind === "video").length;
              const llmCount = allowedEntries.filter((e) => e.kind === "llm").length;

              const kickerText = isCurrent
                ? (isId ? "Paket aktif" : "Current plan")
                : isScheduled
                  ? (isId ? "Terjadwal berikutnya" : "Scheduled next")
                  : isRecommended
                    ? landing.plans.recommended
                    : code === "creator"
                      ? (isId ? "Produksi serial" : "Series production")
                      : (isId ? "Kapasitas penuh" : "Full capacity");

              const specs = [
                { label: landing.plans.worlds, value: format.number(plan.limits.universes) },
                { label: landing.plans.characters, value: `${format.number(plan.limits.characters)} ${isId ? "/ dunia" : "/ world"}` },
                { label: landing.plans.storage, value: formatStorage(plan.limits.storageBytes) },
                { label: isId ? "Model AI" : "AI models", value: `${imgCount} img · ${vidCount} vid · ${llmCount} LLM` },
                {
                  label: landing.plans.maxExport,
                  value: plan.limits.renders > 0
                    ? `${plan.limits.maxRenderSeconds < 60
                        ? `${plan.limits.maxRenderHeight}p · ${format.number(plan.limits.maxRenderSeconds)} ${isId ? "dtk" : "sec"}`
                        : pricing("exportLimit", {
                            resolution: plan.limits.maxRenderHeight,
                            duration: Math.round(plan.limits.maxRenderSeconds / 60),
                          })} (${plan.limits.renders}/${isId ? "bln" : "mo"})`
                    : publicInfo.notAvailable,
                },
                {
                  label: isId ? "Antrian paralel" : "Parallel jobs",
                  value: `${format.number(plan.limits.jobs)} ${isId ? "proses" : "jobs"}`,
                },
              ];

              const perks: string[] = [];
              if (!plan.limits.renderWatermark && plan.limits.renders > 0) {
                perks.push(isId ? "Ekspor MP4 tanpa watermark" : "Watermark-free MP4 exports");
              }
              if (plan.limits.aiAutoCaption) {
                perks.push(isId ? "AI Auto Caption di editor video" : "AI Auto Caption in video editor");
              }
              if (plan.limits.fullReferenceKit) perks.push(publicInfo.features.fullReferenceKit);
              if (plan.limits.aiSceneGenerator) perks.push(publicInfo.features.aiSceneGenerator);
              if (plan.limits.standardVideo && plan.limits.aiVoiceGeneration) {
                perks.push(isId ? "Video, gambar, & suara AI (TTS)" : "AI image, video & voice (TTS)");
              }
              if (plan.limits.advancedContinuity) perks.push(publicInfo.features.advancedContinuity);
              if (plan.limits.premiumGeneration) perks.push(publicInfo.features.premiumGeneration);
              if (plan.limits.priorityQueue) perks.push(publicInfo.features.priorityQueue);

              return (
                <article
                  className={css.planCard}
                  data-current={isCurrent || undefined}
                  data-recommended={isRecommended || undefined}
                  data-selected={code === selectedPlan || undefined}
                  key={code}
                >
                  <header className={css.planHeader}>
                    <span
                      className={`${css.planKicker} ${
                        isCurrent
                          ? css.planKickerActive
                          : !isRecommended && !isScheduled
                            ? css.planKickerMuted
                            : ""
                      }`}
                    >
                      {kickerText}
                    </span>
                    <h3>{pricing(code)}</h3>
                    <p className={css.planDesc}>{landing.plans[code]}</p>

                    <div className={css.planPriceBlock}>
                      <div className={css.planPriceLine}>
                        <span className={css.planPrice}>{catalogMoney(plan.priceCents)}</span>
                        <span className={css.planPeriod}>{landing.plans.perMonth}</span>
                      </div>
                      <div className={css.planSubLine}>
                        <span>{t("creditsCount", { count: plan.limits.credits })}{landing.plans.perMonth}</span>
                        {isId && (
                          <>
                            <span className={css.planSubDot} aria-hidden="true">·</span>
                            <span className={css.planUsdQuiet}>{usdDollar(plan.priceCents)} USD</span>
                          </>
                        )}
                      </div>
                    </div>
                  </header>

                  <dl className={css.planSpecs}>
                    {specs.map((spec) => (
                      <div className={css.planSpecRow} key={spec.label}>
                        <dt>{spec.label}</dt>
                        <dd>{spec.value}</dd>
                      </div>
                    ))}
                  </dl>

                  <ul className={css.planPerks}>
                    {perks.map((perk) => (
                      <li key={perk}>
                        <Icon name="check" size={13} className={css.perkIcon} />
                        <span>{perk}</span>
                      </li>
                    ))}
                  </ul>

                  <div className={css.planFooter}>
                    {isCurrent ? (
                      <div className={css.currentPlanNote}>
                        <Icon name="check" size={14} />
                        <span>{isId ? "Paket aktif saat ini" : "Your active plan"}</span>
                      </div>
                    ) : paid ? (
                      (!scheduledPlan || simulation) && !subscription?.cancelAtPeriodEnd ? (
                        <BillingAction
                          copy={copy}
                          path="/api/v1/billing/change-plan"
                          body={{ code }}
                          label={copy.schedule}
                          variant="primary"
                          fullWidth
                          confirmation={{ message: copy.scheduleConfirm, subject: pricing(code) }}
                        />
                      ) : (
                        <div className={css.currentPlanNote}>
                          <span>{isScheduled ? (isId ? "Dijadwalkan periode berikutnya" : "Scheduled next period") : copy.cancelsAtEnd}</span>
                        </div>
                      )
                    ) : (
                      <CheckoutButton
                        copy={copy}
                        locale={locale}
                        input={{ kind: "subscription", code }}
                        label={simulation ? copy.startCheckout : copy.providerCheckout}
                      />
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {paid && (
            <>
              <h3 className={css.subSectionTitle}>
                {isId ? "Top-up kredit tambahan" : "Extra credit top-ups"}
              </h3>
              <div className={css.packGrid}>
                {topUpCodes.map((code) => (
                  <article className={css.packCard} key={code}>
                    <header className={css.planHeader}>
                      <h3>{t(`packs.${code}`)}</h3>
                      <div className={css.planPriceBlock}>
                        <div className={css.planPriceLine}>
                          <span className={css.planPrice}>{catalogMoney(topUps[code].priceCents)}</span>
                        </div>
                        <div className={css.planSubLine}>
                          <span>{t("creditsCount", { count: topUps[code].credits })}</span>
                          {isId && (
                            <>
                              <span className={css.planSubDot} aria-hidden="true">·</span>
                              <span className={css.planUsdQuiet}>{usdDollar(topUps[code].priceCents)} USD</span>
                            </>
                          )}
                        </div>
                      </div>
                    </header>
                    <div className={css.planFooter}>
                      <CheckoutButton
                        copy={copy}
                        locale={locale}
                        input={{ kind: "topup", code }}
                        label={simulation ? copy.startCheckout : copy.providerCheckout}
                      />
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {purchases.length > 0 && (
        <section className={css.sectionBlock} aria-labelledby="checkout-history-title">
          <h3 className={css.subSectionTitle} id="checkout-history-title">
            {simulation ? copy.purchases : copy.providerPurchases}
          </h3>
          <ul className={css.purchaseList} role="list">
            {purchases.map((item) => {
              const state = z.enum(checkoutStates).parse(item.status);
              const name = item.kind === "topup"
                ? t(`packs.${z.enum(topUpCodes).parse(item.code)}`)
                : pricing(z.enum(paidPlans).parse(item.code));
              return (
                <li className={css.purchaseRow} key={item.id}>
                  <div className={css.purchaseMeta}>
                    <span className={css.purchaseName}>{name}</span>
                    <span className={css.purchaseAmount}>{money(item.priceCents, item.currency)}</span>
                    <span className={css.statusIndicator} data-status={state}>
                      <span className={css.statusDot} aria-hidden="true" />
                      <span>{t(`status.${state}`)}</span>
                    </span>
                  </div>
                  <Link className={css.purchaseLink} href={`/${locale}/studio/billing/checkout/${item.id}`}>
                    <span>{copy.details}</span>
                    <Icon name="chevronRight" size={14} />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {promo && <PromoFab locale={locale} promo={promo} />}
    </section>
  );
}
