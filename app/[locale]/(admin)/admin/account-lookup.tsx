"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { useBrowseUrl } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { ListRowsSkeleton } from "@/app/studio-skeletons";
import { Tooltip } from "@/app/studio-tooltip";
import { UserAvatar } from "@/app/user-avatar";
import type { Locale } from "@/i18n/routing";
import { parsePageParam } from "@/lib/pagination";
import type messages from "@/messages/en.json";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
import styles from "./admin.module.css";

type Copy = typeof messages.admin;
const directoryResponse = z.object({
  data: z.array(z.object({ id: z.uuid(), name: z.string(), email: z.string(), emailVerified: z.boolean() })).max(100),
  meta: z.object({
    nextCursor: z.uuid().nullable(),
    total: z.number().int().optional(),
    page: z.number().int().optional(),
    totalPages: z.number().int().optional(),
    limit: z.number().int().optional(),
  }),
});
type Page = {
  items: z.infer<typeof directoryResponse>["data"];
  nextCursor: string | null;
  total: number;
  page: number;
  totalPages: number;
  limit: number;
};

export function AccountLookup({ initialPage, initialQuery = "", copy, locale, unavailable }: {
  initialPage: Page;
  initialQuery?: string;
  copy: Copy;
  locale: Locale;
  unavailable?: boolean;
}) {
  const { params, pushLocal } = useBrowseUrl();
  const urlTerm = (params.get("q") ?? "").trim();
  const effectiveUrlTerm = urlTerm.length >= 2 ? urlTerm.slice(0, 120) : "";
  const urlPage = parsePageParam(params.get("page"), initialPage.page);

  const [query, setQuery] = useState(effectiveUrlTerm || initialQuery);
  const [browse, setBrowse] = useState<Page & { term: string }>({ ...initialPage, term: initialQuery });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const focusResults = useRef(false);
  const loadedKey = useRef(`${initialQuery}:${initialPage.page}`);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (focusResults.current) {
      focusResults.current = false;
      resultHeading.current?.focus();
    }
  }, [browse]);

  const load = useCallback(async (term: string, targetPage: number, focusHeading = false) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/admin/accounts/directory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ q: term || undefined, page: targetPage, limit: initialPage.limit }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      const { data, meta } = directoryResponse.parse(await response.json());
      if (controller.signal.aborted) return;
      loadedKey.current = `${term}:${meta.page ?? targetPage}`;
      focusResults.current = focusHeading;
      setBrowse({
        items: data,
        nextCursor: meta.nextCursor,
        total: meta.total ?? data.length,
        page: meta.page ?? targetPage,
        totalPages: meta.totalPages ?? 1,
        limit: meta.limit ?? initialPage.limit,
        term,
      });
      setQuery(term);
    } catch {
      if (!controller.signal.aborted) setError(copy.directoryLoadFailed);
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }, [copy.directoryLoadFailed, initialPage.limit]);

  useEffect(() => {
    const nextKey = `${effectiveUrlTerm}:${urlPage}`;
    if (nextKey === loadedKey.current) return;
    void load(effectiveUrlTerm, urlPage);
  }, [effectiveUrlTerm, urlPage, load]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = query.trim();
    if (term.length === 0 || term.length >= 2) {
      pushLocal({ q: term || null }, true);
      void load(term, 1, true);
    }
  }

  function clearSearch() {
    if (browse.term || effectiveUrlTerm) {
      pushLocal({ q: null }, true);
      void load("", 1, true);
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
        {error && <p className={styles.error} role="alert">{error}</p>}
        {busy ? (
          <ListRowsSkeleton label={copy.working} rows={6} />
        ) : browse.items.length ? (
          <ul className={styles.resultList}>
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
              browse.page > 1
                ? copy.emptyAccountPage
                : browse.term
                  ? copy.noAccounts
                  : copy.noRegisteredAccounts
            }
          />
        )}
        <StudioPagination
          local
          page={browse.page}
          totalPages={browse.totalPages}
          total={browse.total}
          pageSize={browse.limit}
          itemCount={browse.items.length}
          onPageChange={(nextPage) => void load(browse.term, nextPage, true)}
        />
      </section>
    </div>
  );
}
