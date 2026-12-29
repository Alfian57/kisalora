"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { useBrowseUrl } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { TableRowsSkeleton } from "@/app/studio-skeletons";
import { Tooltip } from "@/app/studio-tooltip";
import { UserAvatar } from "@/app/user-avatar";
import { useHydrated } from "@/app/use-hydrated";
import type { Locale } from "@/i18n/routing";
import { parsePageParam } from "@/lib/pagination";
import type messages from "@/messages/en.json";
import { AdminEmpty, AdminStatus } from "./admin-ui";
import { accountStatusFilterSchema } from "@/modules/account/moderation-contracts";
import { AccountRowActions, AccountModerationDialog, type AccountModerationTarget } from "./account-moderation-action";
import styles from "./admin.module.css";

type Copy = typeof messages.admin;
const directoryResponse = z.object({
  data: z.array(z.object({ id: z.uuid(), name: z.string(), email: z.string(), emailVerified: z.boolean(),
    role: z.enum(["user", "admin"]), plan: z.string(), avatarUrl: z.string().nullable(), createdAt: z.iso.datetime(),
    banId: z.uuid().nullable(), banExpiresAt: z.iso.datetime().nullable(), deletedAt: z.iso.datetime().nullable(),
  })).max(100),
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

export function AccountLookup({ initialPage, initialQuery = "", initialStatus = "all", copy, locale, unavailable }: {
  initialPage: Page;
  initialQuery?: string;
  initialStatus?: z.infer<typeof accountStatusFilterSchema>;
  copy: Copy;
  locale: Locale;
  unavailable?: boolean;
}) {
  const { params, pushLocal } = useBrowseUrl();
  const hydrated = useHydrated();
  const urlPage = parsePageParam(params.get("page"), 1);
  const status = accountStatusFilterSchema.safeParse(params.get("status")).data ?? "all";

  const [query, setQuery] = useState(initialQuery);
  const searchTerm = useRef(initialQuery);
  const [browse, setBrowse] = useState<Page & { term: string }>({ ...initialPage, term: initialQuery });
  const [selected, setSelected] = useState<AccountModerationTarget | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const focusResults = useRef(false);
  const loadedKey = useRef(`${initialQuery}:${initialPage.page}:${initialStatus}`);
  const moderation = copy.accountModeration;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "Asia/Jakarta" });

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (focusResults.current) {
      focusResults.current = false;
      resultHeading.current?.focus();
    }
  }, [browse]);

  const load = useCallback(async (term: string, targetPage: number, desiredStatus: z.infer<typeof accountStatusFilterSchema>, focusHeading = false) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    loadedKey.current = `${term}:${targetPage}:${desiredStatus}`;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/admin/accounts/directory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ q: term || undefined, page: targetPage, limit: initialPage.limit, status: desiredStatus }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      const { data, meta } = directoryResponse.parse(await response.json());
      if (controller.signal.aborted) return;
      loadedKey.current = `${term}:${targetPage}:${desiredStatus}`;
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
    const nextKey = `${searchTerm.current}:${urlPage}:${status}`;
    if (nextKey === loadedKey.current) return;
    void load(searchTerm.current, urlPage, status);
  }, [urlPage, status, load]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = query.trim();
    if (term.length === 0 || term.length >= 2) {
      searchTerm.current = term;
      pushLocal({ q: null }, true);
      void load(term, 1, status, true);
    }
  }

  function clearSearch() {
    if (browse.term || searchTerm.current) {
      searchTerm.current = "";
      pushLocal({ q: null }, true);
      void load("", 1, status, true);
    } else {
      setQuery("");
      searchInput.current?.focus();
    }
  }

  return (
    <div className={styles.pageStack}>
      {unavailable && <p className={styles.notice} role="status">{copy.accountUnavailable}</p>}
      <section aria-labelledby="account-directory-heading" className={styles.sectionStack}>
        <header className={styles.directoryHeader}>
          <h2 className={styles.sectionTitle} id="account-directory-heading" tabIndex={-1} ref={resultHeading}>
            {browse.term ? copy.searchResults : copy.accountDirectory}
          </h2>
          <div className={styles.directoryControls}>
          <select className={styles.accountStatusFilter} aria-label={moderation.status} value={status} disabled={!hydrated || busy} onChange={(event) => {
            const next = accountStatusFilterSchema.parse(event.target.value);
            pushLocal({ status: next === "all" ? null : next }, true);
            void load(browse.term, 1, next, true);
          }}>
            <option value="all">{moderation.allStatuses}</option><option value="active">{moderation.active}</option><option value="banned">{moderation.banned}</option><option value="deleted">{moderation.deleted}</option>
          </select>
          <form className={styles.directorySearch} role="search" aria-label={copy.lookupTitle} method="post" onSubmit={search}>
            <input
              aria-label={copy.searchLabel}
              autoComplete="off"
              disabled={!hydrated || busy}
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
                disabled={!hydrated || busy || query.trim().length === 1}
                type="submit"
              >
                <Icon name="search" size={16} />
              </button>
            </Tooltip>
            {(query || browse.term) && (
              <Tooltip content={copy.clearAccountSearch} side="bottom">
                <button
                  aria-label={copy.clearAccountSearch}
                  disabled={!hydrated || busy}
                  onClick={clearSearch}
                  type="button"
                >
                  <Icon name="close" size={15} />
                </button>
              </Tooltip>
            )}
          </form>
          </div>
        </header>
        {saved && <p className={styles.status} role="status">{moderation.saved}</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}
        {busy ? (
          <TableRowsSkeleton label={copy.working} rows={6} cols={7} />
        ) : browse.items.length ? (
          <div className={styles.tableCard} role="region" tabIndex={0} aria-label={copy.accountDirectory}>
            <table className={`${styles.accountTable} ${styles.accountDirectoryTable}`}>
              <thead><tr>
                <th scope="col">{moderation.account}</th><th scope="col">{copy.accountRole}</th><th scope="col">{copy.plan}</th>
                <th scope="col">{copy.emailStatus}</th><th scope="col">{moderation.status}</th><th scope="col">{copy.createdAt}</th><th scope="col">{moderation.actions}</th>
              </tr></thead>
              <tbody>{browse.items.map((account) => <tr key={account.id}>
                <td><Link className={styles.accountTableIdentity} prefetch={false} href={`/${locale}/admin/accounts?account=${account.id}`}>
                  <UserAvatar name={account.name || account.email} avatarUrl={account.avatarUrl} size={36} />
                  <span className={styles.accountTableLink}><strong>{account.name || account.email}</strong><small>{account.email}</small></span>
                </Link></td>
                <td>{account.role === "admin" ? copy.roleAdmin : copy.roleUser}</td>
                <td className={styles.capitalizeText}>{account.plan}</td>
                <td><AdminStatus tone={account.emailVerified ? "success" : "neutral"}>{account.emailVerified ? copy.verified : copy.unverified}</AdminStatus></td>
                <td><AdminStatus tone={account.deletedAt ? "neutral" : account.banId ? "danger" : "success"}>{account.deletedAt ? moderation.deleted : account.banId ? moderation.banned : moderation.active}</AdminStatus>
                  {account.banId && <small className={styles.tableSubtext}>{account.banExpiresAt ? moderation.until.replace("{date}", date.format(new Date(account.banExpiresAt))) : moderation.permanent}</small>}
                </td>
                <td className={styles.tableDate}><time dateTime={account.createdAt}>{date.format(new Date(account.createdAt))}</time></td>
                <td className={styles.tableActionsCell}><AccountRowActions target={account} copy={moderation} locale={locale} openAccount={copy.openAccount}
                  disabled={!hydrated} canModerate={account.role === "user" && !account.deletedAt} onModerate={() => setSelected(account)} /></td>
              </tr>)}</tbody>
            </table>
          </div>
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
          onPageChange={(nextPage) => void load(browse.term, nextPage, status, true)}
        />
      </section>
      {selected && <AccountModerationDialog target={selected} copy={moderation} locale={locale} requestFailed={copy.requestFailed} onClose={() => setSelected(null)}
        onSuccess={() => { setSaved(true); void load(browse.term, browse.page, status, true); }} />}
    </div>
  );
}
