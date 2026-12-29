import { getFormatter, getLocale, getMessages, getTranslations } from "next-intl/server";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { getDatabase } from "@/db/client";
import { requireAccount } from "@/lib/auth/session";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { parsePageParam } from "@/lib/pagination";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { findActivePromoVoucherForUser } from "@/modules/billing/vouchers";
import { readLedger, readUsage } from "@/modules/credit/usage";
import { pageInput } from "@/modules/generation/contracts";
import { formatExportDuration } from "@/modules/plans/pricing-display";
import { activePlanCatalog } from "@/modules/plans/service";
import { StudioHubEmpty, StudioHubHeader } from "../hub/studio-hub-ui";
import css from "./billing.module.css";
import { BillingInfoTooltip } from "./billing-info-tooltip";
import { CheckoutReturnBanner } from "./checkout-return-banner";
import { BillingControls } from "./simulation-controls";

const entryType = z.enum(["GRANT", "RESERVE", "COMMIT", "RELEASE", "EXPIRE", "ADJUSTMENT"]);
const sourceType = z.enum(["WELCOME", "SUBSCRIPTION", "TOPUP", "ADJUSTMENT", "REFERRAL", "MARKETPLACE", "BONUS_RESET"]);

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
  const [usage, catalog, history] = await Promise.all([
    readUsage(db, account.id),
    activePlanCatalog(),
    readLedger(db, account.id, page.success ? page.data : { limit: 20 }),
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

  const modelCount = limits?.allowedModelCodes?.length ?? 0;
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
                {isId ? "Batas karakter" : "Character limit"}:{" "}
                {limits ? `${format.number(limits.characters)} ${isId ? "/ dunia" : "/ world"}` : "—"}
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

      {paymentAvailable() && paymentMode !== "off" && (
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
