"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import { useBrowseUrl } from "@/app/browse-url";
import { StudioPagination } from "@/app/studio-pagination";
import { TableRowsSkeleton } from "@/app/studio-skeletons";
import type { Locale } from "@/i18n/routing";
import { parsePageParam } from "@/lib/pagination";
import type messages from "@/messages/en.json";
import workspace from "@/app/workspace.module.css";
import { adminRequest } from "./admin-api";
import { creditLedgerTypeLabel, creditSourceLabel } from "./admin-enum-labels";
import { formatAdminQuantity } from "./admin-format";
import { AdminEmpty } from "./admin-ui";
import styles from "./admin.module.css";

const ledgerEntrySchema = z.object({
  id: z.uuid(),
  source: z.string(),
  type: z.string(),
  availableDelta: z.number().int(),
  reservedDelta: z.number().int(),
  createdAt: z.iso.datetime(),
});
const ledgerPageSchema = z.object({
  items: z.array(ledgerEntrySchema),
  total: z.number().int(),
  page: z.number().int(),
  totalPages: z.number().int(),
  limit: z.number().int(),
});
type LedgerPage = z.infer<typeof ledgerPageSchema>;
type Load = { key: string; data: LedgerPage | null };

export function AccountLedger({ accountId, copy, locale, revision }: {
  accountId: string;
  copy: typeof messages.admin;
  locale: Locale;
  revision: number;
}) {
  const { params } = useBrowseUrl();
  const ledgerPage = parsePageParam(params.get("ledgerPage"), 1);
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<Load | null>(null);
  const key = `${accountId}:${revision}:${ledgerPage}:${attempt}`;
  const current = load?.key === key ? load : null;
  const quantity = formatAdminQuantity(locale, copy.quantity);
  const isId = locale === "id";
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Jakarta" });

  useEffect(() => {
    const controller = new AbortController();
    void adminRequest(
      `/api/v1/admin/accounts/${accountId}/ledger?page=${ledgerPage}&limit=20`,
      { signal: controller.signal },
      ledgerPageSchema,
    )
      .then((data) => {
        if (!controller.signal.aborted) setLoad({ key, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ key, data: null });
      });
    return () => controller.abort();
  }, [accountId, ledgerPage, key]);

  return (
    <section aria-labelledby="account-ledger-title" aria-busy={!current} className={styles.sectionStack}>
      <h2 className={styles.sectionTitle} id="account-ledger-title">{copy.ledgerTitle}</h2>
      {!current ? (
        <TableRowsSkeleton label={copy.working} cols={5} rows={6} />
      ) : !current.data ? (
        <div className={styles.sectionStack}>
          <p className={styles.error} role="alert">{copy.ledgerFailed}</p>
          <div>
            <button className={workspace.secondary} type="button" onClick={() => setAttempt((value) => value + 1)}>
              {copy.loadRetry}
            </button>
          </div>
        </div>
      ) : !current.data.items.length ? (
        <AdminEmpty icon="wallet" title={copy.noLedger} compact />
      ) : (
        <>
          <div className={styles.tableCard} tabIndex={0} role="region" aria-labelledby="account-ledger-title">
            <table aria-labelledby="account-ledger-title">
              <thead>
                <tr>
                  <th scope="col">{copy.ledgerDate}</th>
                  <th scope="col">{copy.ledgerSource}</th>
                  <th scope="col">{copy.ledgerType}</th>
                  <th className={styles.tableAmount} scope="col">{copy.availableCredits}</th>
                  <th className={styles.tableAmount} scope="col">{copy.reservedCredits}</th>
                </tr>
              </thead>
              <tbody>
                {current.data.items.map((entry) => (
                  <tr key={entry.id}>
                    <td className={styles.tableDate}>
                      <time dateTime={entry.createdAt}>{dateTime.format(new Date(entry.createdAt))} (UTC+7)</time>
                    </td>
                    <td>{creditSourceLabel(entry.source, isId)}</td>
                    <td>{creditLedgerTypeLabel(entry.type, isId)}</td>
                    <td className={`${styles.tableAmount} ${entry.availableDelta > 0 ? styles.deltaPositive : entry.availableDelta < 0 ? styles.deltaNegative : ""}`}>
                      {quantity("credits", entry.availableDelta, true)}
                    </td>
                    <td className={styles.tableAmount}>{quantity("credits", entry.reservedDelta, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <StudioPagination
            local
            paramName="ledgerPage"
            page={current.data.page}
            totalPages={current.data.totalPages}
            total={current.data.total}
            pageSize={current.data.limit}
            itemCount={current.data.items.length}
          />
        </>
      )}
    </section>
  );
}
