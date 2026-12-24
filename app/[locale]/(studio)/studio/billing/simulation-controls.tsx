import { getFormatter, getLocale, getMessages, getTranslations } from "next-intl/server";
import { z } from "zod";
import styles from "@/app/workspace.module.css";
import { getDatabase } from "@/db/client";
import { activePlanCatalog } from "@/modules/plans/service";
import { localizedPrice } from "@/modules/plans/pricing-display";
import { billingActivity } from "@/modules/billing/service";
import { checkoutStates, paidPlans, topUpCodes, topUps } from "@/modules/billing/contracts";
import { BillingAction, CheckoutButton } from "./billing-actions";

export async function BillingControls({ ownerId, currentPlan, underReview, mode }: {
  ownerId: string;
  currentPlan: string;
  underReview: boolean;
  mode: "mock" | "test" | "live";
}) {
  const [locale, { billing: copy, publicInfo }, t, pricing, format, activity, catalog] = await Promise.all([
    getLocale(), getMessages(), getTranslations("billing"), getTranslations("pricing"),
    getFormatter(), billingActivity(getDatabase(), ownerId), activePlanCatalog(),
  ]);
  const { purchases, subscription, scheduledPlan } = activity;
  const simulation = mode === "mock";
  const paid = currentPlan !== "explorer";
  const canRenew = subscription && !subscription.endedAt && !subscription.cancelAtPeriodEnd
    && subscription.periodEnd <= new Date();
  const catalogMoney = (priceCents: number) => {
    const { amount, options } = localizedPrice(priceCents, locale);
    return format.number(amount, options);
  };
  const money = (priceCents: number, currency = "USD") =>
    format.number(priceCents / 100, { style: "currency", currency, currencyDisplay: "code" });

  return (
    <section className={styles.section} aria-labelledby="simulation-title">
      <h2 className={styles.cardTitle} id="simulation-title">{simulation ? copy.simulateBilling : copy.purchaseOptions}</h2>
      <p className={styles.cardText}>{simulation ? copy.mockDescription : mode === "test" ? copy.dodoTestDescription : copy.dodoLiveDescription}</p>
      <p className={styles.cardText}>
        {locale === "id"
          ? "Promo aktif: gunakan kode voucher KISALORA10 untuk diskon 10% (maks $3.00) pada langganan maupun top-up kredit."
          : "Active promo: apply voucher code KISALORA10 for 10% off (up to $3.00) on plans and credit top-ups."}
      </p>
      {locale === "id" && <p className={styles.cardText}>{copy.currencyEstimate}</p>}
      {paid && subscription && (
        <p className={styles.cardText}>
          {t("cycleEnds", { date: format.dateTime(subscription.periodEnd, { dateStyle: "medium" }) })}
          {" · "}{subscription.cancelAtPeriodEnd ? copy.cancelsAtEnd : scheduledPlan ? t("scheduled", { plan: pricing(scheduledPlan) }) : copy.noChange}
        </p>
      )}
      {!underReview && (
        <div className={styles.grid}>
          {paidPlans.map((code) => {
            const plan = catalog.find((item) => item.code === code);
            if (!plan) return null;
            return (
              <article className={styles.panel} key={code}>
                <h3 className={styles.cardTitle}>{pricing(code)}</h3>
                <p className={styles.cardText}>{catalogMoney(plan.priceCents)} · {t("creditsCount", { count: plan.limits.credits })}</p>
                <ul className={styles.cardText} style={{ paddingInlineStart: "1.1rem", marginBlock: ".35rem .65rem", fontSize: ".82rem", display: "grid", gap: ".2rem" }}>
                  {plan.limits.aiImageGeneration && <li>{publicInfo.features.aiImageGeneration}</li>}
                  {plan.limits.aiSceneGenerator && <li>{publicInfo.features.aiSceneGenerator}</li>}
                  {plan.limits.standardVideo && <li>{publicInfo.features.standardVideo}</li>}
                  {plan.limits.aiVoiceGeneration && <li>{publicInfo.features.aiVoiceGeneration}</li>}
                  {plan.limits.premiumGeneration && <li>{publicInfo.features.premiumGeneration}</li>}
                </ul>
                {paid
                  ? code !== currentPlan && (!scheduledPlan || simulation) && !subscription?.cancelAtPeriodEnd && (
                    <BillingAction copy={copy} path="/api/v1/billing/change-plan" body={{ code }} label={copy.schedule}
                      confirmation={{ message: copy.scheduleConfirm, subject: pricing(code) }} />
                  )
                  : <CheckoutButton copy={copy} locale={locale} input={{ kind: "subscription", code }}
                    label={simulation ? copy.startCheckout : copy.providerCheckout} />}
              </article>
            );
          })}
          {paid && topUpCodes.map((code) => (
            <article className={styles.panel} key={code}>
              <h3 className={styles.cardTitle}>{t(`packs.${code}`)}</h3>
              <p className={styles.cardText}>{catalogMoney(topUps[code].priceCents)} · {t("creditsCount", { count: topUps[code].credits })}</p>
                <CheckoutButton copy={copy} locale={locale} input={{ kind: "topup", code }}
                  label={simulation ? copy.startCheckout : copy.providerCheckout} />
            </article>
          ))}
        </div>
      )}
      <div className={`${styles.actions} ${styles.section}`}>
        {paid && !subscription?.cancelAtPeriodEnd && (!scheduledPlan || simulation) && (
          <BillingAction copy={copy} path="/api/v1/billing/cancel" label={copy.cancelSubscription}
            confirmation={{ message: copy.cancelSubscriptionConfirm, destructive: true }} />
        )}
        {!simulation && subscription && <BillingAction copy={copy} path="/api/v1/billing/portal" label={copy.portal} portalLocale={locale === "id" ? "id" : "en"} />}
        {simulation && !underReview && canRenew && (
          <BillingAction copy={copy} path="/api/v1/billing/simulate-renewal"
            body={{ periodEnd: subscription.periodEnd.toISOString() }} label={copy.renew} />
        )}
      </div>
      {purchases.length > 0 && (
        <section className={styles.section} aria-labelledby="checkout-history-title">
          <h3 className={styles.cardTitle} id="checkout-history-title">{simulation ? copy.purchases : copy.providerPurchases}</h3>
          <ul className={styles.stack} role="list">
            {purchases.map((item) => {
              const state = z.enum(checkoutStates).parse(item.status);
              const name = item.kind === "topup"
                ? t(`packs.${z.enum(topUpCodes).parse(item.code)}`)
                : pricing(z.enum(paidPlans).parse(item.code));
              return (
                <li className={styles.actions} key={item.id}>
                  <span>{name} · {money(item.priceCents, item.currency)} · {t(`status.${state}`)}</span>
                  <a className={styles.secondary} href={`/${locale}/studio/billing/checkout/${item.id}`}>{copy.details}</a>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </section>
  );
}
