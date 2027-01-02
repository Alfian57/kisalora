import { getFormatter, getLocale, getMessages, getTranslations } from "next-intl/server";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { getDatabase } from "@/db/client";
import { requireAccount } from "@/lib/auth/session";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { parsePageParam } from "@/lib/pagination";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { topUpCodes, topUps } from "@/modules/billing/contracts";
import { findActivePromoVoucherForUser } from "@/modules/billing/vouchers";
import { readLedger, readUsage } from "@/modules/credit/usage";
import { modelPermittedByContentPolicy } from "@/modules/generation/content-policy";
import { pageInput } from "@/modules/generation/contracts";
import {
  applyProviderFallbacksToPlanLimits,
  getProviderAvailabilityMap,
  listEffectiveAvailableModels,
} from "@/modules/generation/provider-availability";
import { effectiveMonthlyPriceCents, resolvePlanPriceCents } from "@/modules/plans/catalog";
import { estimatePlanOutputSummary, formatExportDuration } from "@/modules/plans/pricing-display";
import { activePlanCatalog } from "@/modules/plans/service";
import { StudioHubEmpty, StudioHubHeader } from "../hub/studio-hub-ui";
import css from "./billing.module.css";
import { BillingInfoTooltip } from "./billing-info-tooltip";
import { CheckoutReturnBanner } from "./checkout-return-banner";
import { BillingControls } from "./simulation-controls";

const entryType = z.enum(["GRANT", "RESERVE", "COMMIT", "RELEASE", "EXPIRE", "ADJUSTMENT"]);
const sourceType = z.enum(["WELCOME", "SUBSCRIPTION", "TOPUP", "ADJUSTMENT", "REFERRAL", "BONUS_RESET"]);

export const instant = false;

export default async function BillingPage({ searchParams }: PageProps<"/[locale]/studio/billing">) {
  const [locale, t, pricing, { billing: billingCopy, publicInfo }, format, query] = await Promise.all([
    getLocale(),
    getTranslations("billing"),
    getTranslations("pricing"),
    getMessages(),
    getFormatter(),
    searchParams,
  ]);
  const isId = locale === "id";
  const account = await requireAccount(locale);
  const db = getDatabase();
  const page = pageInput.safeParse(query);
  const purchasesPage = parsePageParam(query.purchasesPage, 1);
  const [usage, catalog, history, effectiveModels, providerAvailability] = await Promise.all([
    readUsage(db, account.id),
    activePlanCatalog(),
    readLedger(db, account.id, page.success ? page.data : { limit: 20 }),
    listEffectiveAvailableModels(db, { ignoreGenerationOff: true }),
    getProviderAvailabilityMap(db),
  ]);
  const paymentMode = getPaymentProviderMode();
  const promo = paymentAvailable() && paymentMode !== "off"
    ? await findActivePromoVoucherForUser(db, account.id, paymentMode)
    : null;
  const selectedPlan = typeof query.plan === "string" ? query.plan : null;
  const selectedInterval = query.interval === "month" || query.interval === "year" ? query.interval : null;
  const checkoutOutcome = query.checkout === "complete" || query.checkout === "cancel" ? query.checkout : null;
  const checkoutIntentParsed = typeof query.intent === "string" ? z.uuid().safeParse(query.intent) : null;
  const checkoutIntentId = checkoutIntentParsed?.success ? checkoutIntentParsed.data : null;
  const isDodoActive = paymentAvailable() && (paymentMode === "test" || paymentMode === "live");
  const activePlan = catalog.find((item) => item.code === usage.plan);
  const limits = activePlan?.limits;

  const formatSize = (bytes: number) =>
    bytes >= 1e9
      ? format.number(bytes / 1e9, { style: "unit", unit: "gigabyte", maximumFractionDigits: 2 })
      : format.number(bytes / 1e6, { style: "unit", unit: "megabyte", maximumFractionDigits: 2 });

  const cycle = usage.periodStart && usage.periodEnd
    ? `${format.dateTimeRange(usage.periodStart, usage.periodEnd, { dateStyle: "medium", timeZone: "Asia/Jakarta" })} (UTC+7)`
    : t("noQuotaCycle");

  const projectRatio = usage.projectLimit > 0 ? Math.min(100, Math.round((usage.projectCount / usage.projectLimit) * 100)) : 0;
  const storageRatio = usage.storageLimitBytes > 0 ? Math.min(100, Math.round((usage.storageBytes / usage.storageLimitBytes) * 100)) : 0;

  const activeModelCodes = new Set(effectiveModels.map((m) => m.code));
  const effectivePlanLimits = limits
    ? applyProviderFallbacksToPlanLimits(limits, providerAvailability)
    : undefined;
  const modelCount = (effectivePlanLimits?.allowedModelCodes ?? [])
    .filter((code) => activeModelCodes.has(code) && modelPermittedByContentPolicy(code, true))
    .length;
  const exportLabel = limits && limits.renders !== 0
    ? `${limits.maxRenderHeight}p · ${formatExportDuration(limits.maxRenderSeconds, locale)}${limits.renderWatermark ? (isId ? " (watermark)" : " (watermarked)") : ""}`
    : publicInfo.notAvailable;

  const showModeStatus = usage.mock || paymentMode === "test";
  const modeStatusLabel = paymentMode === "test" ? t("dodoTestBadge") : t("mock");
  const modeStatusInfo = paymentMode === "test" ? billingCopy.dodoTestDescription : billingCopy.mockDescription;

  return (
    <div className={css.page}>
      <StudioHubHeader
        title={t("title")}
        description={t("subtitle")}
        actions={showModeStatus ? (
          <div className={css.modeIndicator}>
            <span>{modeStatusLabel}</span>
            <BillingInfoTooltip content={modeStatusInfo} label={billingCopy.billingInfo} />
          </div>
        ) : undefined}
      />

      {checkoutOutcome && isDodoActive && (
        <CheckoutReturnBanner
          copy={billingCopy}
          intentId={checkoutIntentId}
          locale={locale}
          outcome={checkoutOutcome}
        />
      )}

      {usage.underReview && (
        <p className={css.reviewBanner} role="status">
          <Icon name="warning" size={16} />
          <span>{t("underReview")}</span>
        </p>
      )}

      <section className={css.overviewCard} aria-label={t("title")}>
        <dl className={css.kpiGrid}>
          <div className={css.kpiCell}>
            <dt>{t("plan")}</dt>
            <dd>
              <span className={`${css.kpiValue} ${usage.plan !== "explorer" ? css.kpiValueActive : ""}`}>
                {pricing(usage.plan)}
              </span>
              <span className={css.kpiMeta}>{cycle}</span>
            </dd>
          </div>

          <div className={css.kpiCell}>
            <dt>{t("available")}</dt>
            <dd>
              <span className={`${css.kpiValue} ${css.kpiValueAccent}`}>
                {format.number(usage.available)}
              </span>
              <span className={css.kpiMeta}>
                {t("reserved")}: {format.number(usage.reserved)}
              </span>
            </dd>
          </div>

          <div className={css.kpiCell}>
            <dt>{t("projects")}</dt>
            <dd>
              <span className={css.kpiValue}>
                {format.number(usage.projectCount)} / {format.number(usage.projectLimit)}
              </span>
              <div className={css.kpiBar} aria-hidden="true">
                <span
                  className={css.kpiBarFill}
                  data-high={projectRatio >= 80 || undefined}
                  style={{ width: `${projectRatio}%` }}
                />
              </div>
              <span className={css.kpiMeta}>
                {limits
                  ? isId
                    ? `${format.number(limits.characters)} karakter · ${format.number(limits.locations)} lokasi · ${format.number(limits.stories)} cerita / dunia`
                    : `${format.number(limits.characters)} characters · ${format.number(limits.locations)} places · ${format.number(limits.stories)} stories / world`
                  : "—"}
              </span>
            </dd>
          </div>

          <div className={css.kpiCell}>
            <dt>{t("storage")}</dt>
            <dd>
              <span className={css.kpiValue}>
                {formatSize(usage.storageBytes)} / {formatSize(usage.storageLimitBytes)}
              </span>
              <div className={css.kpiBar} aria-hidden="true">
                <span
                  className={css.kpiBarFill}
                  data-high={storageRatio >= 80 || undefined}
                  style={{ width: `${storageRatio}%` }}
                />
              </div>
              <span className={css.kpiMeta}>
                {t("activeStorage")}: {formatSize(usage.activeStorageBytes)} · {t("archivedStorage")}: {formatSize(usage.archivedStorageBytes)} · {t("reservedStorage")}: {formatSize(usage.reservedStorageBytes)}
              </span>
            </dd>
          </div>
        </dl>

        <dl className={css.capabilitiesBar}>
          <div className={css.capabilityItem}>
            <dt>{isId ? "Model AI aktif" : "AI models"}:</dt>
            <dd>{format.number(modelCount)} {isId ? "model" : "models"}</dd>
          </div>
          <div className={css.capabilityItem}>
            <dt>{isId ? "Ekspor video" : "Video export"}:</dt>
            <dd>{exportLabel}</dd>
          </div>
        </dl>
      </section>

      {paymentAvailable() && paymentMode !== "off" ? (
        <BillingControls
          ownerId={account.id}
          currentPlan={usage.plan}
          underReview={usage.underReview}
          mode={paymentMode}
          promo={promo}
          selectedPlan={selectedPlan}
          selectedInterval={selectedInterval}
          purchasesPage={purchasesPage}
        />
      ) : (
        <section className={css.sectionBlock} aria-labelledby="catalog-overview-title">
          <header className={css.sectionHeader}>
            <h2 className={css.sectionTitle} id="catalog-overview-title">
              {t("purchaseOptions")}
            </h2>
            <p className={css.sectionSubtitle}>
              {isId
                ? "Explorer tersedia gratis saat ini; checkout berbayar menunggu aktivasi pembayaran. Saat aktif, semua paket langganan berbayar dan top-up kredit AI ditagih dalam USD melalui Dodo Payments (Merchant of Record). Hubungi support@kisalora.studio untuk bantuan tagihan."
                : "Explorer is available now; live checkout is pending payment activation. When enabled, all paid subscriptions and optional AI credit top-up packs are billed in USD via Dodo Payments (Merchant of Record). Contact support@kisalora.studio for billing assistance."}
            </p>
          </header>

          <div className={css.planGrid}>
            {catalog.filter((plan) => plan.code !== "explorer").map((plan) => {
              const annualTotal = resolvePlanPriceCents(plan, "year");
              const annualEff = effectiveMonthlyPriceCents(plan, "year");
              const isCurrent = usage.plan === plan.code;
              return (
                <article
                  className={css.planCard}
                  data-current={isCurrent || undefined}
                  data-recommended={plan.code === "creator" || undefined}
                  key={plan.code}
                >
                  <header className={css.planHeader}>
                    <span className={`${css.planKicker} ${isCurrent ? css.planKickerActive : plan.code === "creator" ? css.planKickerRecommended : ""}`}>
                      {isCurrent
                        ? (isId ? "Paket aktif" : "Current plan")
                        : plan.code === "creator"
                          ? (isId ? "Rekomendasi" : "Recommended")
                          : (isId ? "Paket berbayar" : "Paid tier")}
                    </span>
                    <h3>{pricing(plan.code)}</h3>
                  </header>
                  <div className={css.planPriceBlock}>
                    <div className={css.planPriceLine}>
                      <span className={css.planPrice}>${(plan.priceCents / 100).toFixed(2)}</span>
                      <span className={css.planPeriod}>{isId ? "USD / bulan" : "USD / month"}</span>
                    </div>
                    <div className={css.planSubLine}>
                      <span className={css.planCredits}>
                        {format.number(plan.limits.credits)} {isId ? "kredit/bln" : "credits/mo"}
                      </span>
                      <span className={css.planSubDot} aria-hidden="true">·</span>
                      <span className={css.planUsdQuiet}>
                        {isId ? "Tahunan" : "Annual"}: ${(annualTotal / 100).toFixed(2)} (${(annualEff / 100).toFixed(2)}/mo)
                      </span>
                    </div>
                  </div>
                  <dl className={css.planSpecs}>
                    <div className={css.planSpecRow}>
                      <dt>{isId ? "Estimasi output" : "Est. output"}</dt>
                      <dd>{estimatePlanOutputSummary(plan.limits.credits, plan.limits.creditPeriod, locale)}</dd>
                    </div>
                    <div className={css.planSpecRow}>
                      <dt>{isId ? "Dunia kreatif" : "Creative worlds"}</dt>
                      <dd>{format.number(plan.limits.universes)}</dd>
                    </div>
                    <div className={css.planSpecRow}>
                      <dt>{isId ? "Karakter · lokasi · cerita" : "Cast · places · stories"}</dt>
                      <dd>
                        {format.number(plan.limits.characters)} · {format.number(plan.limits.locations)} · {format.number(plan.limits.stories)}
                      </dd>
                    </div>
                    <div className={css.planSpecRow}>
                      <dt>{isId ? "Penyimpanan" : "Storage"}</dt>
                      <dd>{formatSize(plan.limits.storageBytes)}</dd>
                    </div>
                    <div className={css.planSpecRow}>
                      <dt>{isId ? "Ekspor MP4" : "MP4 export"}</dt>
                      <dd>{plan.limits.maxRenderHeight}p · {isId ? "Tanpa watermark" : "Watermark-free"}</dd>
                    </div>
                  </dl>
                </article>
              );
            })}
          </div>

          <header className={css.sectionHeader}>
            <h3 className={css.sectionTitle}>{t("topUpTitle")}</h3>
            <p className={css.sectionSubtitle}>{t("topUpSubtitle")}</p>
          </header>
          <div className={css.packGrid}>
            {topUpCodes.map((code) => {
              const pack = topUps[code];
              return (
                <article className={css.packCard} key={code}>
                  <header className={css.planHeader}>
                    <h3>{pack.name}</h3>
                    <p className={css.planDesc}>
                      {format.number(pack.credits)} {isId ? "kredit AI sekali bayar" : "AI credits · one-time"}
                    </p>
                  </header>
                  <p className={css.packPrice}>${(pack.priceCents / 100).toFixed(2)} USD</p>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <section className={css.sectionBlock} aria-labelledby="ledger-title">
        <header className={css.sectionHeader}>
          <h2 className={css.sectionTitle} id="ledger-title">{t("history")}</h2>
        </header>
        {history.items.length === 0 ? (
          <StudioHubEmpty
            headingLevel={3}
            icon="history"
            title={t("empty")}
            description={t("emptyDescription")}
          />
        ) : (
          <div className={css.tableCard}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{t("columnEvent")}</th>
                  <th scope="col" className={css.colNumeric}>{t("columnAvailable")}</th>
                  <th scope="col" className={css.colNumeric}>{t("columnReserved")}</th>
                  <th scope="col" className={css.colNumeric}>{t("columnDate")}</th>
                </tr>
              </thead>
              <tbody>
                {history.items.map((entry) => {
                  const event = entryType.parse(entry.type);
                  const source = sourceType.parse(entry.source);
                  return (
                    <tr key={entry.id}>
                      <th scope="row">{t(`event.${event}`)} · {t(`source.${source}`)}</th>
                      <td className={`${css.colNumeric} ${entry.availableDelta > 0 ? css.deltaPositive : entry.availableDelta < 0 ? css.deltaNegative : ""}`}>
                        {format.number(entry.availableDelta, { signDisplay: "exceptZero" })}
                      </td>
                      <td className={css.colNumeric}>
                        {format.number(entry.reservedDelta, { signDisplay: "exceptZero" })}
                      </td>
                      <td className={css.colNumeric}>
                        {formatAppDateTime(entry.createdAt, isId ? "id" : "en")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <StudioPagination
          page={history.page}
          totalPages={history.totalPages}
          total={history.total}
          pageSize={history.limit}
          itemCount={history.items.length}
        />
      </section>
    </div>
  );
}
