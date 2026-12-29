"use client";

import Link from "next/link";
import { Suspense, type ReactElement, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useLocale } from "next-intl";
import { browseHref, useOptionalBrowseUrl, type BrowseChanges } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { buildPageRange, clampPage } from "@/lib/pagination";
import css from "./studio-pagination.module.css";

export type StudioPaginationProps = {
  page: number;
  totalPages: number;
  total?: number;
  pageSize?: number;
  itemCount?: number;
  paramName?: string;
  clearParams?: string[];
  local?: boolean;
  compact?: boolean;
  borderless?: boolean;
  className?: string;
  hash?: string;
  onPageChange?: (nextPage: number) => void;
};

function StudioPaginationInner({
  page,
  totalPages,
  total,
  pageSize,
  itemCount,
  paramName = "page",
  clearParams,
  local = false,
  compact = false,
  borderless = false,
  className,
  hash,
  onPageChange,
}: StudioPaginationProps) {
  const locale = useLocale();
  const isId = locale === "id";
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const browse = useOptionalBrowseUrl();

  const safeTotalPages = Math.max(1, Math.trunc(totalPages));
  if (safeTotalPages <= 1) return null;

  const currentPage = clampPage(page, safeTotalPages);
  const prevLabel = isId ? "Halaman sebelumnya" : "Previous page";
  const nextLabel = isId ? "Halaman berikutnya" : "Next page";
  const navLabel = isId
    ? `Navigasi halaman, halaman ${currentPage} dari ${safeTotalPages}`
    : `Pagination, page ${currentPage} of ${safeTotalPages}`;

  const currentQuery = browse ? browse.params.toString() : searchParams.toString();

  function buildChanges(target: number): BrowseChanges {
    const changes: BrowseChanges = {
      [paramName]: target <= 1 ? null : String(target),
      cursor: null,
    };
    if (clearParams) {
      for (const key of clearParams) changes[key] = null;
    }
    return changes;
  }

  function targetHref(target: number): string {
    const base = browseHref(pathname, currentQuery, buildChanges(target), false);
    return hash ? `${base}${hash.startsWith("#") ? hash : `#${hash}`}` : base;
  }

  function navigate(target: number) {
    const clamped = clampPage(target, safeTotalPages);
    if (clamped === currentPage) return;
    if (browse) {
      const changes = buildChanges(clamped);
      if (local) browse.pushLocal(changes, false);
      else browse.push(changes, false);
    }
    onPageChange?.(clamped);
  }

  const entries = buildPageRange(currentPage, safeTotalPages, compact);

  const showSummary = !compact && typeof total === "number" && total > 0 && typeof pageSize === "number" && pageSize > 0;
  const from = showSummary ? (currentPage - 1) * pageSize + 1 : 0;
  const to = showSummary
    ? Math.min(total, typeof itemCount === "number" ? from + itemCount - 1 : currentPage * pageSize)
    : 0;
  const summaryText = showSummary
    ? (isId ? `Menampilkan ${from}–${to} dari ${total}` : `Showing ${from}–${to} of ${total}`)
    : null;

  const prevDisabled = currentPage <= 1;
  const nextDisabled = currentPage >= safeTotalPages;

  function renderControl(
    target: number,
    label: string,
    content: ReactNode,
    controlClass: string,
    disabled: boolean,
    isCurrent = false,
  ): ReactElement<Record<string, unknown>> {
    if (isCurrent) {
      return (
        <span
          className={css.pageBtnActive}
          aria-current="page"
          aria-label={label}
        >
          {content}
        </span>
      );
    }
    if (disabled) {
      return (
        <button
          type="button"
          className={controlClass}
          disabled
          aria-label={label}
        >
          {content}
        </button>
      );
    }

    const href = targetHref(target);
    if (browse) {
      return (
        <Link
          href={href}
          scroll={false}
          prefetch={false}
          className={controlClass}
          aria-label={label}
          onNavigate={(event) => {
            event.preventDefault();
            navigate(target);
          }}
        >
          {content}
        </Link>
      );
    }

    if (onPageChange) {
      return (
        <button
          type="button"
          className={controlClass}
          aria-label={label}
          onClick={() => navigate(target)}
        >
          {content}
        </button>
      );
    }

    return (
      <Link
        href={href}
        scroll={false}
        prefetch={false}
        className={controlClass}
        aria-label={label}
      >
        {content}
      </Link>
    );
  }

  return (
    <nav
      className={className ? `${css.bar} ${className}` : css.bar}
      aria-label={navLabel}
      data-compact={compact || undefined}
      data-borderless={borderless || undefined}
      data-no-summary={!showSummary || undefined}
    >
      {summaryText && <span className={css.summary}>{summaryText}</span>}

      <div className={css.controls}>
        <Tooltip content={prevLabel} side="top" wrapDisabled>
          {renderControl(
            currentPage - 1,
            prevLabel,
            <Icon name="chevronLeft" size={compact ? 14 : 15} />,
            css.navBtn,
            prevDisabled,
          )}
        </Tooltip>

        <div className={css.pages}>
          {entries.map((entry, idx) =>
            entry === "ellipsis" ? (
              <span key={`ellipsis-${idx}`} className={css.ellipsis} aria-hidden="true">
                …
              </span>
            ) : (
              <span key={entry}>
                {renderControl(
                  entry,
                  isId ? `Halaman ${entry}` : `Page ${entry}`,
                  entry,
                  css.pageBtn,
                  false,
                  entry === currentPage,
                )}
              </span>
            ),
          )}
        </div>

        <Tooltip content={nextLabel} side="top" wrapDisabled>
          {renderControl(
            currentPage + 1,
            nextLabel,
            <Icon name="chevronRight" size={compact ? 14 : 15} />,
            css.navBtn,
            nextDisabled,
          )}
        </Tooltip>
      </div>
    </nav>
  );
}

export function StudioPagination(props: StudioPaginationProps) {
  if (props.totalPages <= 1) return null;
  return (
    <Suspense fallback={null}>
      <StudioPaginationInner {...props} />
    </Suspense>
  );
}
