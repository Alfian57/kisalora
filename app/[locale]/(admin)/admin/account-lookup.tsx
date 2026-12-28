"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { UserAvatar } from "@/app/user-avatar";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import workspace from "@/app/workspace.module.css";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
import styles from "./admin.module.css";

type Copy = typeof messages.admin;
const directoryResponse = z.object({
  data: z.array(z.object({ id: z.uuid(), name: z.string(), email: z.string(), emailVerified: z.boolean() })).max(20),
  meta: z.object({ nextCursor: z.uuid().nullable() }),
});
type Page = { items: z.infer<typeof directoryResponse>["data"]; nextCursor: string | null };
type Browse = Page & { term: string; cursors: (string | null)[] };

export function AccountLookup({ initialPage, copy, locale, unavailable }: {
  initialPage: Page;
  copy: Copy;
  locale: Locale;
  unavailable?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [browse, setBrowse] = useState<Browse>({ ...initialPage, term: "", cursors: [null] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const number = new Intl.NumberFormat(locale);
  const searchInput = useRef<HTMLInputElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const focusResults = useRef(false);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (focusResults.current) {
      focusResults.current = false;
      resultHeading.current?.focus();
    }
  }, [browse]);

  async function load(term: string, cursors: Browse["cursors"]) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/admin/accounts/directory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ q: term || undefined, cursor: cursors.at(-1) ?? undefined }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      const { data, meta } = directoryResponse.parse(await response.json());
      if (controller.signal.aborted) return;
      focusResults.current = true;
      setBrowse({ items: data, nextCursor: meta.nextCursor, term, cursors });
      setQuery(term);
    } catch {
      if (!controller.signal.aborted) setError(copy.directoryLoadFailed);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = query.trim();
    if (term.length === 0 || term.length >= 2) void load(term, [null]);
  }

  function clearSearch() {
    if (browse.term) {
      void load("", [null]);
    } else {
      setQuery("");
      searchInput.current?.focus();
    }
  }

  return (
    <div className={styles.pageStack}>
      <AdminHeading title={copy.lookupTitle} description={copy.accountDescription} />
      {unavailable && <p className={styles.notice} role="status">{copy.accountUnavailable}</p>}
      <section aria-labelledby="account-directory-heading" className={styles.sectionStack}>
        <header className={styles.directoryHeader}>
          <h2 className={styles.sectionTitle} id="account-directory-heading" tabIndex={-1} ref={resultHeading}>
            {browse.term ? copy.searchResults : copy.accountDirectory}
          </h2>
          <form className={styles.directorySearch} role="search" aria-label={copy.lookupTitle} onSubmit={search}>
            <input
              aria-label={copy.searchLabel}
              autoComplete="off"
              disabled={busy}
              maxLength={120}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={copy.searchPlaceholder}
              ref={searchInput}
              type="search"
              value={query}
            />
            <Tooltip content={copy.search} side="bottom">
              <button
                aria-label={copy.search}
                className={styles.directorySearchSubmit}
                disabled={busy || query.trim().length === 1}
                type="submit"
              >
                <Icon name="search" size={16} />
              </button>
            </Tooltip>
            {(query || browse.term) && (
              <Tooltip content={copy.clearAccountSearch} side="bottom">
                <button
                  aria-label={copy.clearAccountSearch}
                  disabled={busy}
                  onClick={clearSearch}
                  type="button"
                >
                  <Icon name="close" size={15} />
                </button>
              </Tooltip>
            )}
          </form>
        </header>
        {busy && <p className={styles.muted} role="status">{copy.working}</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}
        {browse.items.length ? (
          <ul className={styles.resultList} aria-busy={busy}>
            {browse.items.map((account) => (
              <li key={account.id}>
                <Link className={styles.accountRow} prefetch={false} href={`/${locale}/admin/accounts?account=${account.id}`}>
                  <UserAvatar name={account.name || account.email} size={34} />
                  <span className={styles.rowIdentity}>
                    <strong>{account.name || account.email}</strong>
                    {account.name && <small>{account.email}</small>}
                  </span>
                  <span className={styles.rowStatus}>
                    <AdminStatus tone={account.emailVerified ? "success" : "neutral"}>
                      {account.emailVerified ? copy.verified : copy.unverified}
                    </AdminStatus>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <AdminEmpty
            icon={browse.term ? "search" : "users"}
            title={
              browse.cursors.length > 1
                ? copy.emptyAccountPage
                : browse.term
                  ? copy.noAccounts
                  : copy.noRegisteredAccounts
            }
          />
        )}
        {(browse.cursors.length > 1 || browse.nextCursor) && (
          <nav className={styles.directoryPagination} aria-label={copy.accountPagination}>
            <button
              className={workspace.secondary}
              type="button"
              disabled={busy || browse.cursors.length <= 1}
              onClick={() => void load(browse.term, browse.cursors.slice(0, -1))}
            >
              {copy.previousAccountPage}
            </button>
            <span className={styles.muted}>
              {copy.accountPageNumber.replace("{page}", number.format(browse.cursors.length))}
            </span>
            <button
              className={workspace.secondary}
              type="button"
              disabled={busy || !browse.nextCursor}
              onClick={() => {
                if (browse.nextCursor) void load(browse.term, [...browse.cursors, browse.nextCursor]);
              }}
            >
              {copy.nextAccountPage}
            </button>
          </nav>
        )}
      </section>
    </div>
  );
}
