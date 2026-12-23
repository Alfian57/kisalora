import { notFound } from "next/navigation";
import { getFormatter, getLocale, getMessages, getTranslations } from "next-intl/server";
import { z } from "zod";
import styles from "@/app/workspace.module.css";
import { getDatabase } from "@/db/client";
import { requireAccount } from "@/lib/auth/session";
import { ApiError } from "@/lib/api-error";
import { checkoutStates, paidPlans, topUpCodes } from "@/modules/billing/contracts";
import { readCheckout } from "@/modules/billing/service";
import { BillingAction } from "../../billing-actions";

export const instant = false;

export default async function CheckoutPage({ params }: PageProps<"/[locale]/studio/billing/checkout/[id]">) {
  const [locale, { billing: copy }, t, pricing, format, { id }] = await Promise.all([
    getLocale(), getMessages(), getTranslations("billing"), getTranslations("pricing"), getFormatter(), params,
  ]);
  const account = await requireAccount(locale);
  const key = z.uuid().safeParse(id);
  if (!key.success) notFound();
  const intent = await readCheckout(getDatabase(), account.id, key.data).catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  const state = z.enum(checkoutStates).parse(intent.status);
  const name = intent.kind === "topup"
    ? t(`packs.${z.enum(topUpCodes).parse(intent.code)}`)
    : pricing(z.enum(paidPlans).parse(intent.code));
  const expired = state === "PENDING" && intent.expiresAt <= new Date();
  const path = `/api/v1/billing/checkout/${intent.id}/simulate`;
  const dodoCheckoutUrl = intent.provider === "dodo" && intent.checkoutUrl && (() => {
    try {
      const checkout = new URL(intent.checkoutUrl);
      return checkout.protocol === "https:" && checkout.hostname.endsWith(".dodopayments.com") ? checkout.href : null;
    } catch {
      return null;
    }
  })();
  return (
    <div style={{ maxWidth: "44rem" }}>
      <a className={styles.breadcrumb} href={`/${locale}/studio/billing`}>{copy.title}</a>
      <div className={styles.panel}>
        <h1 className={styles.title}>{intent.provider === "mock" ? copy.checkout : copy.providerCheckout}</h1>
        <p className={styles.intro}>{intent.providerMode === "mock"
          ? copy.mockDescription
          : intent.providerMode === "test" ? copy.dodoTestDescription : copy.dodoLiveDescription}</p>
        <dl>
          <dt>{copy.product}</dt><dd>{name}</dd>
          <dt>{copy.amount}</dt><dd>{format.number(intent.priceCents / 100, { style: "currency", currency: intent.currency, currencyDisplay: "code" })}</dd>
          <dt>{copy.purchaseCredits}</dt><dd>{format.number(intent.credits)}</dd>
          <dt>{copy.state}</dt><dd role="status">{expired ? copy.expired : t(`status.${state}`)}</dd>
        </dl>
        <div className={`${styles.actions} ${styles.section}`}>
          {intent.provider === "mock" && state === "PENDING" && !expired && <BillingAction copy={copy} path={path} body={{ action: "confirm" }} label={copy.pay} />}
          {intent.provider === "mock" && state === "PENDING" && <BillingAction copy={copy} path={path} body={{ action: "cancel" }} label={copy.cancelCheckout} />}
          {intent.provider === "mock" && state === "PAID" && <BillingAction copy={copy} path={path} body={{ action: "refund" }} label={copy.refund}
            confirmation={{ message: copy.refundConfirm, subject: name, destructive: true }} />}
          {intent.provider === "dodo" && state === "PENDING" && !expired && dodoCheckoutUrl && (
            <a className={styles.primary} href={dodoCheckoutUrl} rel="noreferrer" target="_blank">{copy.continueToDodo}</a>
          )}
        </div>
        {intent.provider === "dodo" && state === "PENDING" && <p className={styles.cardText}>{copy.paymentWebhookPending}</p>}
      </div>
    </div>
  );
}
