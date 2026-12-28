import Link from "next/link";
import { getFormatter, getLocale, getMessages, getTranslations } from "next-intl/server";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import { getDatabase } from "@/db/client";
import { activePlanCatalog } from "@/modules/plans/service";
import { effectiveMonthlyPriceCents, resolvePlanPriceCents } from "@/modules/plans/catalog";
import { formatExportDuration, localizedPrice } from "@/modules/plans/pricing-display";
import { getModelRegistryEntry } from "@/modules/generation/model-registry";
import { billingActivity } from "@/modules/billing/service";
import { listTopUpPacks } from "@/modules/billing/topups";
import type { ActivePromoOffer } from "@/modules/billing/vouchers";
import { checkoutStates, paidPlans } from "@/modules/billing/contracts";
import css from "./billing.module.css";
import { checkoutName } from "./checkout-name";
import { BillingAction, CheckoutButton } from "./billing-actions";
import { BillingPlansClient, type StudioBillingPlanCard } from "./billing-plans-client";
import { PromoFab } from "./promo-fab";

export async function BillingControls({ ownerId, currentPlan, underReview, mode, promo = null, selectedPlan = null, selectedInterval = null }: {
  ownerId: string;
  currentPlan: string;
  underReview: boolean;
  mode: "mock" | "test" | "live";
  promo?: ActivePromoOffer | null;
  selectedPlan?: string | null;
  selectedInterval?: "month" | "year" | null;
}) {
  const [locale, { billing: copy, publicInfo, landing, projectPass }, t, pricing, format, activity, catalog, activeTopUpPacks] = await Promise.all([
    getLocale(),
    getMessages(),
    getTranslations("billing"),
    getTranslations("pricing"),
    getFormatter(),
    billingActivity(getDatabase(), ownerId),
    activePlanCatalog(),
    listTopUpPacks(getDatabase()),
  ]);
  const isId = locale === "id";
  const { purchases, subscription, scheduledPlan, scheduledBillingInterval } = activity;
  const simulation = mode === "mock";
  const paid = currentPlan !== "explorer";
  const currentInterval = paid && subscription ? subscription.billingInterval : null;
  const canRenew = Boolean(
    simulation && !underReview && subscription && !subscription.endedAt && !subscription.cancelAtPeriodEnd
    && subscription.periodEnd <= new Date(),
  );
  const providerWarning = !simulation && subscription?.providerStatus === "past_due"
    ? copy.subscriptionPastDueNotice
    : !simulation && (subscription?.providerStatus === "paused" || subscription?.providerStatus === "on_hold")
      ? copy.subscriptionPausedNotice
      : null;

  const catalogMoney = (priceCents: number) => {
    const { amount, options } = localizedPrice(priceCents, locale);
    return format.number(amount, options);
  };
  const usdDollar = (priceCents: number) => `$${(priceCents / 100).toFixed(2)}`;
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

      {providerWarning && (
        <p className={css.reviewBanner} role="status">
          <Icon name="warning" size={16} />
          <span>{providerWarning}</span>
        </p>
      )}

      {(paid || canRenew) && subscription && (
        <div className={css.cycleStrip}>
          <span>
            {t("cycleEnds", { date: format.dateTime(subscription.periodEnd, { dateStyle: "medium" }) })}
            {" · "}
            {subscription.cancelAtPeriodEnd
              ? copy.cancelsAtEnd
              : scheduledPlan
                ? `${t("scheduled", { plan: pricing(scheduledPlan) })}${scheduledBillingInterval ? ` (${scheduledBillingInterval === "year" ? copy.intervalAnnual : copy.intervalMonthly})` : ""}`
                : copy.noChange}
          </span>
          <div className={css.manageActions}>
            {paid && subscription.cancelAtPeriodEnd && !underReview && (
              <BillingAction
                copy={copy}
                path="/api/v1/billing/reactivate"
                label={copy.reactivateSubscription}
                variant="primary"
                confirmation={{ message: copy.reactivateSubscriptionConfirm }}
              />
            )}
            {paid && scheduledPlan && !subscription.cancelAtPeriodEnd && (
              <BillingAction
                copy={copy}
                path="/api/v1/billing/cancel-change"
                label={copy.cancelScheduledChange}
                variant="secondary"
                confirmation={{ message: copy.cancelScheduledChangeConfirm }}
              />
            )}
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
          <BillingPlansClient
            cards={paidPlans
              .map((code): StudioBillingPlanCard | null => {
                const plan = catalog.find((item) => item.code === code);
                if (!plan) return null;
                const isCurrent = code === currentPlan;
                const isScheduled = code === scheduledPlan;
                const isRecommended = code === "creator" && !isCurrent;
                const allowedEntries = (plan.limits.allowedModelCodes ?? [])
                  .map((m) => getModelRegistryEntry(m))
                  .filter((e): e is NonNullable<typeof e> => Boolean(e));
                const imgCount = allowedEntries.filter((e) => e.kind === "image").length;
                const vidCount = allowedEntries.filter((e) => e.kind === "video").length;
                const audioCount = allowedEntries.filter((e) => e.kind === "audio").length;
                const llmCount = allowedEntries.filter((e) => e.kind === "llm").length;

                const kickerText = isCurrent
                  ? (isId ? "Paket aktif" : "Current plan")
                  : isScheduled
                    ? (isId ? "Terjadwal berikutnya" : "Scheduled next")
                    : isRecommended
                      ? landing.plans.recommended
                      : code === "starter"
                        ? (isId ? "Kreator solo" : "Solo creator")
                        : (isId ? "Untuk Tim & Agensi" : "Pro Studio & Teams");

                const specs = [
                  { label: landing.plans.worlds, value: format.number(plan.limits.universes) },
                  { label: landing.plans.characters, value: `${format.number(plan.limits.characters)} ${isId ? "/ dunia" : "/ world"}` },
                  { label: landing.plans.storage, value: formatStorage(plan.limits.storageBytes) },
                  {
                    label: isId ? "Kolaborator" : "Collaborators",
                    value: plan.limits.collaborators > 0
                      ? `${format.number(plan.limits.collaborators)} ${isId ? "/ dunia" : "/ world"}`
                      : (isId ? "Solo" : "Solo"),
                  },
                  { label: isId ? "Model AI" : "AI models", value: `${imgCount} img · ${vidCount} vid · ${audioCount} audio · ${llmCount} LLM` },
                  {
                    label: landing.plans.maxExport,
                    value: plan.limits.renders !== 0
                      ? `${plan.limits.maxRenderHeight}p · ${formatExportDuration(plan.limits.maxRenderSeconds, locale)} (${plan.limits.renders === null ? (isId ? "Tanpa batas" : "Unlimited") : `${plan.limits.renders}/${isId ? "bln" : "mo"}`})`
                      : publicInfo.notAvailable,
                  },
                  {
                    label: isId ? "Antrian paralel" : "Parallel jobs",
                    value: `${format.number(plan.limits.jobs)} ${isId ? "proses" : "jobs"}`,
                  },
                ];

                const perks: string[] = [];
                if (!plan.limits.renderWatermark && plan.limits.renders !== 0) {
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

                const annualCents = resolvePlanPriceCents(plan, "year");
                const annualMonthlyCents = effectiveMonthlyPriceCents(plan, "year");

                return {
                  code,
                  name: pricing(code),
                  description: landing.plans[code],
                  kickerText,
                  isCurrent,
                  isScheduled,
                  isRecommended,
                  isSelected: code === selectedPlan,
                  monthlyPriceLabel: catalogMoney(plan.priceCents),
                  annualMonthlyPriceLabel: catalogMoney(annualMonthlyCents),
                  annualTotalPriceLabel: catalogMoney(annualCents),
                  monthlyUsdLabel: `${usdDollar(plan.priceCents)} USD`,
                  annualUsdLabel: `${usdDollar(annualCents)} USD/yr`,
                  perMonthLabel: landing.plans.perMonth,
                  creditsPerMonthLabel: `${t("creditsCount", { count: plan.limits.credits })}${landing.plans.perMonth}`,
                  specs,
                  perks,
                  canChangePlan: (!scheduledPlan || simulation) && !subscription?.cancelAtPeriodEnd,
                  statusNote: subscription?.cancelAtPeriodEnd
                    ? copy.cancelsAtEnd
                    : copy.planChangeAlreadyScheduled,
                };
              })
              .filter((card): card is StudioBillingPlanCard => card !== null)}
            copy={copy}
            currentInterval={currentInterval}
            initialInterval={selectedInterval ?? currentInterval ?? "year"}
            locale={locale}
            paid={paid}
            scheduledBillingInterval={scheduledBillingInterval}
            simulation={simulation}
          />

          {activeTopUpPacks.length > 0 && (
            <>
              <h3 className={css.subSectionTitle}>
                {isId ? "Top-up kredit tambahan (Tersedia untuk semua paket)" : "Extra credit top-ups (Available on all plans)"}
              </h3>
              <div className={css.packGrid}>
                {activeTopUpPacks.map((pack) => (
                  <article className={css.packCard} key={pack.code}>
                    <header className={css.planHeader}>
                      <h3>{t(`packs.${pack.code}`)}</h3>
                      <div className={css.planPriceBlock}>
                        <div className={css.planPriceLine}>
                          <span className={css.planPrice}>{catalogMoney(pack.priceCents)}</span>
                        </div>
                        <div className={css.planSubLine}>
                          <span>{t("creditsCount", { count: pack.credits })}</span>
                          {isId && (
                            <>
                              <span className={css.planSubDot} aria-hidden="true">·</span>
                              <span className={css.planUsdQuiet}>{usdDollar(pack.priceCents)} USD</span>
                            </>
                          )}
                        </div>
                      </div>
                    </header>
                    <div className={css.planFooter}>
                      <CheckoutButton
                        copy={copy}
                        locale={locale}
                        input={{ kind: "topup", code: pack.code }}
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
              const name = checkoutName(item, { projectPass: projectPass.title, plan: pricing, pack: (code) => t(`packs.${code}`) });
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
