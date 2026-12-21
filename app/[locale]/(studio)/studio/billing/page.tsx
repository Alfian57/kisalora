import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import styles from "@/app/workspace.module.css";
import { getDatabase } from "@/db/client";
import { requireAccount } from "@/lib/auth/session";
import { readLedger, readUsage } from "@/modules/credit/usage";
import { pageInput } from "@/modules/generation/contracts";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { BillingControls } from "./simulation-controls";

const entryType = z.enum(["GRANT", "RESERVE", "COMMIT", "RELEASE", "EXPIRE", "ADJUSTMENT"]);
const sourceType = z.enum(["WELCOME", "SUBSCRIPTION", "TOPUP", "ADJUSTMENT"]);

export const instant = false;

export default async function BillingPage({ searchParams }: PageProps<"/[locale]/studio/billing">) {
  const [locale, t, pricing, generation, format, query] = await Promise.all([
    getLocale(), getTranslations("billing"), getTranslations("pricing"), getTranslations("generation"),
    getFormatter(), searchParams,
  ]);
  const account = await requireAccount(locale);
  const db = getDatabase();
  const page = pageInput.safeParse(query);
  const usage = await readUsage(db, account.id);
  const paymentMode = getPaymentProviderMode();
  const history = await readLedger(db, account.id, page.success ? page.data : { limit: 20 });
  const megabytes = (bytes: number) => format.number(bytes / 1e6, {
    style: "unit", unit: "megabyte", maximumFractionDigits: 2,
  });

  const cycle = usage.periodStart && usage.periodEnd
    ? format.dateTimeRange(usage.periodStart, usage.periodEnd, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC"
    : t("noQuotaCycle");
  const metrics = [
    { label: t("plan"), value: pricing(usage.plan) },
    { label: t("available"), value: format.number(usage.available) },
    { label: t("reserved"), value: format.number(usage.reserved) },
    { label: t("quotaCycle"), value: cycle },
    { label: t("projects"), value: `${format.number(usage.projectCount)} / ${format.number(usage.projectLimit)}` },
    { label: t("storage"), value: `${megabytes(usage.storageBytes)} / ${megabytes(usage.storageLimitBytes)}` },
    { label: t("reservedStorage"), value: megabytes(usage.reservedStorageBytes) },
  ];

  return (
    <>
      <h1 className={styles.title}>{t("title")}</h1>
      {usage.mock && <p className={styles.intro}>{t("mock")}</p>}
      {usage.underReview && <p role="status">{t("underReview")}</p>}
      <dl className={styles.grid}>
        {metrics.map((item) => (
          <div className={styles.panel} key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>
        ))}
      </dl>
      {paymentAvailable() && paymentMode !== "off" && (
        <BillingControls ownerId={account.id} currentPlan={usage.plan} underReview={usage.underReview} mode={paymentMode} />
      )}
      <section className={styles.section} aria-labelledby="ledger-title">
        <h2 className={styles.cardTitle} id="ledger-title">{t("history")}</h2>
        {history.items.length === 0 ? <p className={styles.cardText}>{t("empty")}</p> : (
          <div className={`${styles.section} ${styles.tableScroll}`}>
            <table className={styles.table}>
              <thead><tr>
                <th scope="col">{t("columnEvent")}</th><th scope="col">{t("columnAvailable")}</th>
                <th scope="col">{t("columnReserved")}</th><th scope="col">{t("columnDate")}</th>
              </tr></thead>
              <tbody>
                {history.items.map((entry) => {
                  const event = entryType.parse(entry.type);
                  const source = sourceType.parse(entry.source);
                  return (
                    <tr key={entry.id}>
                      <th scope="row">{t(`event.${event}`)} · {t(`source.${source}`)}</th>
                      <td>{format.number(entry.availableDelta, { signDisplay: "exceptZero" })}</td>
                      <td>{format.number(entry.reservedDelta, { signDisplay: "exceptZero" })}</td>
                      <td>{format.dateTime(entry.createdAt, { dateStyle: "medium", timeStyle: "short" })}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {history.nextCursor && <a className={styles.breadcrumb} href={`?cursor=${history.nextCursor}`}>{generation("more")}</a>}
      </section>
    </>
  );
}
