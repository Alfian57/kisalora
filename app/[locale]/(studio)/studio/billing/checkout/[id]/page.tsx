import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getMessages, getTranslations } from "next-intl/server";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import styles from "@/app/workspace.module.css";
import { getDatabase } from "@/db/client";
import { requireAccount } from "@/lib/auth/session";
import { ApiError } from "@/lib/api-error";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { checkoutStates } from "@/modules/billing/contracts";
import { evaluateCheckoutRefundEligibility } from "@/modules/billing/refund-requests";
import { readCheckout } from "@/modules/billing/service";
import { localizedPrice } from "@/modules/plans/pricing-display";
import css from "../../billing.module.css";
import { checkoutName } from "../../checkout-name";
import { BillingAction } from "../../billing-actions";
import { RefundRequestFlow } from "../../refund-request-flow";
import { RefundStatusCard } from "../../refund-status-card";

export const instant = false;

export default async function CheckoutPage({ params }: PageProps<"/[locale]/studio/billing/checkout/[id]">) {
  const [locale, { billing: copy }, t, pricing, format, { id }] = await Promise.all([
    getLocale(),
    getMessages(),
    getTranslations("billing"),
    getTranslations("pricing"),
    getFormatter(),
    params,
  ]);
  const isId = locale === "id";
  const account = await requireAccount(locale);
  const key = z.uuid().safeParse(id);
  if (!key.success) notFound();
  const db = getDatabase();
  const intent = await readCheckout(db, account.id, key.data).catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  const refundEligibility = await evaluateCheckoutRefundEligibility(db, account.id, intent.id);
  const state = z.enum(checkoutStates).parse(intent.status);
  const name = checkoutName(intent, { plan: pricing, pack: (code) => t(`packs.${code}`) });
  const expired = state === "PENDING" && intent.expiresAt <= new Date();
  const statusKey = expired ? "EXPIRED" : state;
  const statusLabel = expired ? copy.expired : t(`status.${state}`);
  const path = `/api/v1/billing/checkout/${intent.id}/simulate`;
  const formatUsd = (cents: number) =>
    format.number(cents / 100, { style: "currency", currency: intent.currency, currencyDisplay: "code" });
  const idrEstimate = isId
    ? (() => {
        const { amount, options } = localizedPrice(intent.priceCents, locale);
        return format.number(amount, options);
      })()
    : null;
  const hasDiscount = Boolean(intent.voucherCode && intent.discountCents > 0);

  const dodoCheckoutUrl = intent.provider === "dodo" && intent.checkoutUrl && (() => {
    try {
      const checkout = new URL(intent.checkoutUrl);
      return checkout.protocol === "https:" && checkout.hostname.endsWith(".dodopayments.com") ? checkout.href : null;
    } catch {
      return null;
    }
  })();

  const hasActions =
    (intent.provider === "mock" && (state === "PENDING" || state === "PAID"))
    || (intent.provider === "dodo" && state === "PENDING");

  return (
    <div className={css.checkoutWrap}>
      <Link className={css.backLink} href={`/${locale}/studio/billing`}>
        <Icon name="chevronLeft" size={15} />
        <span>{copy.title}</span>
      </Link>

      <section className={css.checkoutCard} aria-labelledby="checkout-title">
        <header className={css.checkoutHead}>
          <div className={css.checkoutTopMeta}>
            <span className={css.statusIndicator} data-status={statusKey} role="status">
              {statusLabel}
            </span>
            <span className={css.checkoutOrderId}>#{intent.id.slice(0, 8)}</span>
          </div>
          <h1 id="checkout-title">{intent.provider === "mock" ? copy.checkout : copy.providerCheckout}</h1>
          <p className={css.checkoutIntro}>
            {intent.providerMode === "mock"
              ? copy.mockDescription
              : intent.providerMode === "test"
                ? copy.dodoTestDescription
                : copy.dodoLiveDescription}
          </p>
        </header>

        <div className={css.checkoutAmountHero}>
          <span className={css.checkoutAmountValue}>{formatUsd(intent.priceCents)}</span>
          {idrEstimate && (
            <span className={css.checkoutAmountEstimate}>≈ {idrEstimate}</span>
          )}
        </div>

        <dl className={css.summaryList}>
          <div className={css.summaryRow}>
            <dt>{copy.product}</dt>
            <dd>{name}</dd>
          </div>
          <div className={css.summaryRow}>
            <dt>{copy.purchaseCredits}</dt>
            <dd>{t("creditsCount", { count: intent.credits })}</dd>
          </div>
          <div className={css.summaryRow}>
            <dt>{isId ? "Dibuat" : "Created"}</dt>
            <dd>{formatAppDateTime(intent.createdAt, isId ? "id" : "en")}</dd>
          </div>
          {hasDiscount && (
            <>
              <div className={css.summaryRow}>
                <dt>Subtotal</dt>
                <dd>{formatUsd(intent.originalPriceCents)}</dd>
              </div>
              <div className={`${css.summaryRow} ${css.summaryDiscount}`}>
                <dt>Voucher ({intent.voucherCode})</dt>
                <dd>-{formatUsd(intent.discountCents)}</dd>
              </div>
              {intent.priceCents === 0 && (
                <div className={css.summaryRow}>
                  <dt>{isId ? "Pajak eksternal" : "External tax"}</dt>
                  <dd>{formatUsd(0)}</dd>
                </div>
              )}
            </>
          )}
        </dl>

        {intent.kind === "subscription" && intent.priceCents === 0 && state === "PENDING" && (
          <p className={css.reviewBanner} role="note">
            <Icon name="lock" size={16} />
            <span>
              {isId
                ? "Tagihan hari ini $0,00 (tanpa pajak eksternal). Metode pembayaran tetap wajib didaftarkan untuk mengaktifkan langganan dan perpanjangan otomatis bulan berikutnya."
                : "$0.00 due today (zero external tax). A valid payment method is still required to activate your subscription and enable automatic billing on the next cycle."}
            </span>
          </p>
        )}

        {hasActions && (
          <div className={css.checkoutActions}>
            {intent.provider === "mock" && state === "PENDING" && (
              <BillingAction
                copy={copy}
                path={path}
                body={{ action: "cancel" }}
                label={copy.cancelCheckout}
                variant="secondary"
              />
            )}
            {intent.provider === "mock" && state === "PENDING" && !expired && (
              <BillingAction
                copy={copy}
                path={path}
                body={{ action: "confirm", paymentMethodConfirmed: true }}
                label={intent.kind === "subscription" && intent.priceCents === 0
                  ? (isId ? "Simpan Metode Pembayaran & Aktifkan ($0)" : "Save Payment Method & Activate ($0)")
                  : copy.pay}
                variant="primary"
              />
            )}
            {intent.provider === "dodo" && state === "PENDING" && !expired && dodoCheckoutUrl && (
              <a className={styles.primary} href={dodoCheckoutUrl} rel="noreferrer" target="_blank">
                {copy.continueToDodo}
              </a>
            )}
            {intent.provider === "dodo" && state === "PENDING" && (
              <BillingAction
                copy={copy}
                path={`/api/v1/billing/checkout/${intent.id}/sync`}
                label={copy.checkPaymentStatus}
                variant="secondary"
              />
            )}
            {intent.provider === "dodo" && state === "PENDING" && (
              <BillingAction
                copy={copy}
                path={`/api/v1/billing/checkout/${intent.id}/cancel`}
                label={copy.cancelPendingOrder}
                variant="danger"
                confirmation={{ message: copy.cancelPendingOrderConfirm, subject: name, destructive: true }}
              />
            )}
            {intent.provider === "mock" && state === "PAID" && (
              <BillingAction
                copy={copy}
                path={path}
                body={{ action: "refund" }}
                label={copy.refund}
                variant="danger"
                confirmation={{ message: copy.refundConfirm, subject: name, destructive: true }}
              />
            )}
          </div>
        )}

        {intent.provider === "dodo" && state === "PENDING" && (
          <p className={css.checkoutNote}>{copy.paymentWebhookPending}</p>
        )}

        {refundEligibility.latestRequest && (
          <RefundStatusCard
            cancelLabel={copy.cancelCheckout}
            copy={copy.refundStatus}
            locale={isId ? "id" : "en"}
            reasonsCopy={copy.refundReasons}
            request={refundEligibility.latestRequest}
          />
        )}

        {refundEligibility.canRequest && (
          <RefundRequestFlow
            copy={copy.refundFlow}
            eligibility={refundEligibility}
            locale={isId ? "id" : "en"}
            productName={name}
            reasonsCopy={copy.refundReasons}
          />
        )}
      </section>
    </div>
  );
}
