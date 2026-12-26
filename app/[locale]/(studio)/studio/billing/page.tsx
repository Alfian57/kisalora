import { and, eq, isNull } from "drizzle-orm";
import { getFormatter, getLocale, getMessages, getTranslations } from "next-intl/server";
import { z } from "zod";
import { Icon, type IconName } from "@/app/studio-icon";
import styles from "@/app/workspace.module.css";
import { getDatabase } from "@/db/client";
import { universes } from "@/db/schema";
import { requireAccount } from "@/lib/auth/session";
import { readLedger, readUsage } from "@/modules/credit/usage";
import { pageInput } from "@/modules/generation/contracts";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { listActiveProjectPasses } from "@/modules/billing/project-pass";
import { findActivePromoVoucherForUser } from "@/modules/billing/vouchers";
import { activePlanCatalog } from "@/modules/plans/service";
import css from "./billing.module.css";
import { CheckoutReturnBanner } from "./checkout-return-banner";
import { CurrencyDisplayBar } from "./currency-display-bar";
import { ProjectPassPanel } from "./project-pass-panel";
import { BillingControls } from "./simulation-controls";

const entryType = z.enum(["GRANT", "RESERVE", "COMMIT", "RELEASE", "EXPIRE", "ADJUSTMENT"]);
const sourceType = z.enum(["WELCOME", "SUBSCRIPTION", "TOPUP", "ADJUSTMENT", "REFERRAL", "MARKETPLACE", "PROJECT_PASS"]);

export const instant = false;

type MetricItem = {
  label: string;
  value: string;
  icon: IconName;
  highlight?: boolean;
  compact?: boolean;
  progress?: number;
};

export default async function BillingPage({ searchParams }: PageProps<"/[locale]/studio/billing">) {
  const [locale, t, pricing, generation, { billing: billingCopy, publicInfo, projectPass, currencySelector }, format, query] = await Promise.all([
    getLocale(),
    getTranslations("billing"),
    getTranslations("pricing"),
    getTranslations("generation"),
    getMessages(),
    getFormatter(),
    searchParams,
  ]);
  const isId = locale === "id";
  const account = await requireAccount(locale);
  const db = getDatabase();
  const page = pageInput.safeParse(query);
  const [usage, catalog, history, activePasses, ownedUniverses] = await Promise.all([
    readUsage(db, account.id),
    activePlanCatalog(),
    readLedger(db, account.id, page.success ? page.data : { limit: 20 }),
    listActiveProjectPasses(db, account.id),
    db
      .select({ id: universes.id, name: universes.name })
      .from(universes)
      .where(and(eq(universes.ownerUserId, account.id), isNull(universes.deletedAt))),
  ]);
  const paymentMode = getPaymentProviderMode();
  const promo = paymentAvailable() && paymentMode !== "off"
    ? await findActivePromoVoucherForUser(db, account.id, paymentMode)
    : null;
  const selectedPlan = typeof query.plan === "string" ? query.plan : null;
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
    ? format.dateTimeRange(usage.periodStart, usage.periodEnd, { dateStyle: "medium", timeZone: "UTC" })
    : t("noQuotaCycle");

  const projectRatio = usage.projectLimit > 0 ? Math.min(100, Math.round((usage.projectCount / usage.projectLimit) * 100)) : 0;
  const storageRatio = usage.storageLimitBytes > 0 ? Math.min(100, Math.round((usage.storageBytes / usage.storageLimitBytes) * 100)) : 0;

  const modelCount = limits?.allowedModelCodes?.length ?? 0;
  const exportLabel = limits && limits.renders > 0
    ? (
      limits.maxRenderSeconds < 60
        ? `${limits.maxRenderHeight}p · ${format.number(limits.maxRenderSeconds)} ${isId ? "dtk" : "sec"}${limits.renderWatermark ? (isId ? " (watermark)" : " (watermarked)") : ""}`
        : `${pricing("exportLimit", {
            resolution: limits.maxRenderHeight,
            duration: Math.round(limits.maxRenderSeconds / 60),
          })}${limits.renderWatermark ? (isId ? " (watermark)" : " (watermarked)") : ""}`
    )
    : publicInfo.notAvailable;

  // 10 balanced metrics -> 5 per row x 2 rows on desktop
  const metrics: MetricItem[] = [
    {
      label: t("plan"),
      value: pricing(usage.plan),
      icon: "star",
      highlight: true,
    },
    {
      label: t("available"),
      value: format.number(usage.available),
      icon: "wallet",
      highlight: true,
    },
    {
      label: t("reserved"),
      value: format.number(usage.reserved),
      icon: "clock",
    },
    {
      label: t("quotaCycle"),
      value: cycle,
      icon: "refresh",
      compact: true,
    },
    {
      label: t("projects"),
      value: `${format.number(usage.projectCount)} / ${format.number(usage.projectLimit)}`,
      icon: "folder",
      progress: projectRatio,
    },
    {
      label: t("storage"),
      value: `${formatSize(usage.storageBytes)} / ${formatSize(usage.storageLimitBytes)}`,
      icon: "drive",
      compact: true,
      progress: storageRatio,
    },
    {
      label: t("reservedStorage"),
      value: formatSize(usage.reservedStorageBytes),
      icon: "upload",
    },
    {
      label: isId ? "Batas karakter" : "Character limit",
      value: limits
        ? `${format.number(limits.characters)} ${isId ? "/ dunia" : "/ world"}`
        : "—",
      icon: "users",
      compact: true,
    },
    {
      label: isId ? "Model AI aktif" : "AI models",
      value: `${format.number(modelCount)} ${isId ? "model" : "models"}`,
      icon: "sliders",
      compact: true,
    },
    {
      label: isId ? "Ekspor video" : "Video export",
      value: exportLabel,
      icon: "video",
      compact: true,
    },
  ];

  return (
    <div className={css.page}>
      <header className={css.pageHeader}>
        <div className={css.pageHeaderMeta}>
          {(usage.mock || paymentMode === "test") && (
            <p className={css.pageEyebrow}>
              <span className={css.statusDot} style={{ background: "var(--gold-400)" }} aria-hidden="true" />
              <span>{paymentMode === "test" ? t("dodoTestBadge") : t("mock")}</span>
            </p>
          )}
          <h1>{t("title")}</h1>
        </div>
      </header>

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

      <dl className={css.metricsGrid}>
        {metrics.map((item) => (
          <div
            className={`${css.metricCell} ${item.highlight ? css.metricCellHighlight : ""}`}
            key={item.label}
          >
            <dt className={css.metricHead}>
              <span>{item.label}</span>
              <Icon name={item.icon} size={14} className={css.metricIcon} />
            </dt>
            <dd className={css.metricBody}>
              <span className={`${css.metricValue} ${item.compact ? css.metricValueCompact : ""}`}>
                {item.value}
              </span>
              {item.progress !== undefined && (
                <div className={css.metricBar} aria-hidden="true">
                  <span
                    className={css.metricBarFill}
                    data-high={item.progress >= 80 || undefined}
                    style={{ width: `${item.progress}%` }}
                  />
                </div>
              )}
            </dd>
          </div>
        ))}
      </dl>

      {paymentAvailable() && paymentMode !== "off" && (
        <>
          <CurrencyDisplayBar
            copy={currencySelector}
            locale={locale}
            plans={catalog
              .filter((p) => p.priceCents > 0)
              .map((p) => ({ code: p.code, label: pricing(p.code), priceCents: p.priceCents }))}
          />
          <BillingControls
            ownerId={account.id}
            currentPlan={usage.plan}
            underReview={usage.underReview}
            mode={paymentMode}
            promo={promo}
            selectedPlan={selectedPlan}
          />
          <ProjectPassPanel
            copy={projectPass}
            locale={locale === "id" ? "id" : "en"}
            universes={ownedUniverses}
            activePasses={activePasses.map((p) => ({
              id: p.id,
              universeId: p.universeId,
              universeName: p.universeName,
              expiresAt: p.expiresAt.toISOString(),
            }))}
          />
        </>
      )}

      <section className={css.sectionBlock} aria-labelledby="ledger-title">
        <h2 className={css.sectionTitle} id="ledger-title">{t("history")}</h2>
        {history.items.length === 0 ? (
          <p className={css.sectionSubtitle}>{t("empty")}</p>
        ) : (
          <div className={css.tableCard}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{t("columnEvent")}</th>
                  <th scope="col">{t("columnAvailable")}</th>
                  <th scope="col">{t("columnReserved")}</th>
                  <th scope="col">{t("columnDate")}</th>
                </tr>
              </thead>
              <tbody>
                {history.items.map((entry) => {
                  const event = entryType.parse(entry.type);
                  const source = sourceType.parse(entry.source);
                  return (
                    <tr key={entry.id}>
                      <th scope="row">{t(`event.${event}`)} · {t(`source.${source}`)}</th>
                      <td className={entry.availableDelta > 0 ? css.deltaPositive : entry.availableDelta < 0 ? css.deltaNegative : undefined}>
                        {format.number(entry.availableDelta, { signDisplay: "exceptZero" })}
                      </td>
                      <td>{format.number(entry.reservedDelta, { signDisplay: "exceptZero" })}</td>
                      <td>{format.dateTime(entry.createdAt, { dateStyle: "medium", timeStyle: "short" })}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {history.nextCursor && (
          <a className={styles.breadcrumb} href={`?cursor=${history.nextCursor}`}>{generation("more")}</a>
        )}
      </section>
    </div>
  );
}
