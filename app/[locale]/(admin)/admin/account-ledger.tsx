"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import workspace from "@/app/workspace.module.css";
import { adminRequest } from "./admin-api";
import { formatAdminQuantity } from "./admin-format";
import { AdminEmpty } from "./admin-ui";
import styles from "./admin.module.css";

const ledgerSchema = z.array(z.object({
  id: z.uuid(),
  source: z.string(),
  type: z.string(),
  availableDelta: z.number().int(),
  reservedDelta: z.number().int(),
  createdAt: z.iso.datetime(),
}));
type Load = { key: string; entries: z.infer<typeof ledgerSchema> | null };

export function AccountLedger({ accountId, copy, locale, revision }: {
  accountId: string;
  copy: typeof messages.admin;
  locale: Locale;
  revision: number;
}) {
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<Load | null>(null);
  const key = `${accountId}:${revision}:${attempt}`;
  const current = load?.key === key ? load : null;
  const quantity = formatAdminQuantity(locale, copy.quantity);
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Jakarta" });

  useEffect(() => {
    const controller = new AbortController();
    void adminRequest(`/api/v1/admin/accounts/${accountId}/ledger`, { signal: controller.signal }, ledgerSchema)
      .then((entries) => {
        if (!controller.signal.aborted) setLoad({ key, entries });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ key, entries: null });
      });
    return () => controller.abort();
  }, [accountId, key]);

  return (
    <section aria-labelledby="account-ledger-title" aria-busy={!current} className={styles.sectionStack}>
      <h2 className={styles.sectionTitle} id="account-ledger-title">{copy.ledgerTitle}</h2>
      {!current ? (
        <p className={styles.muted} role="status">{copy.working}</p>
      ) : !current.entries ? (
        <div className={styles.sectionStack}>
          <p className={styles.error} role="alert">{copy.ledgerFailed}</p>
          <div>
            <button className={workspace.secondary} type="button" onClick={() => setAttempt((value) => value + 1)}>
              {copy.loadRetry}
            </button>
          </div>
        </div>
      ) : !current.entries.length ? (
        <AdminEmpty icon="wallet" title={copy.noLedger} compact />
      ) : (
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
              {current.entries.map((entry) => (
                <tr key={entry.id}>
                  <td className={styles.tableDate}>
                    <time dateTime={entry.createdAt}>{dateTime.format(new Date(entry.createdAt))} (UTC+7)</time>
                  </td>
                  <td>{entry.source}</td>
                  <td>{entry.type}</td>
                  <td className={`${styles.tableAmount} ${entry.availableDelta > 0 ? styles.deltaPositive : entry.availableDelta < 0 ? styles.deltaNegative : ""}`}>
                    {quantity("credits", entry.availableDelta, true)}
                  </td>
                  <td className={styles.tableAmount}>{quantity("credits", entry.reservedDelta, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
