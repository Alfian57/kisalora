export type PageEntry = number | "ellipsis";

export type PaginationMeta = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export function parsePageParam(value: string | string[] | null | undefined, fallback = 1): number {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.min(parsed, 10_000) : fallback;
}

export function clampPage(page: number, totalPages: number): number {
  const safeTotal = Math.max(1, Math.trunc(totalPages));
  const safePage = Number.isFinite(page) ? Math.trunc(page) : 1;
  return Math.min(Math.max(1, safePage), safeTotal);
}

export function computePagination(total: number, page: number, pageSize: number): PaginationMeta {
  const safeSize = Math.max(1, Math.trunc(pageSize));
  const safeTotal = Math.max(0, Math.trunc(total));
  const totalPages = Math.max(1, Math.ceil(safeTotal / safeSize));
  return {
    page: clampPage(page, totalPages),
    pageSize: safeSize,
    total: safeTotal,
    totalPages,
  };
}

export function paginateSlice<T>(items: readonly T[], page: number, pageSize: number): {
  items: T[];
  pagination: PaginationMeta;
} {
  const pagination = computePagination(items.length, page, pageSize);
  const start = (pagination.page - 1) * pagination.pageSize;
  return {
    items: items.slice(start, start + pagination.pageSize),
    pagination,
  };
}

/**
 * Generates a compact, stable page number sequence with ellipsis for large page counts.
 * - Standard mode: at most 7 visible slots (e.g. `1 … 4 5 6 … 20` or `1 2 3 4 5 … 20`).
 * - Compact mode (narrow sidebar rails): at most 5 visible slots (e.g. `1 … 5 … 20`).
 */
export function buildPageRange(current: number, total: number, compact = false): PageEntry[] {
  const safeTotal = Math.max(1, Math.trunc(total));
  const safeCurrent = clampPage(current, safeTotal);

  if (compact) {
    if (safeTotal <= 5) {
      return Array.from({ length: safeTotal }, (_, idx) => idx + 1);
    }
    if (safeCurrent <= 2) {
      return [1, 2, 3, "ellipsis", safeTotal];
    }
    if (safeCurrent >= safeTotal - 1) {
      return [1, "ellipsis", safeTotal - 2, safeTotal - 1, safeTotal];
    }
    return [1, "ellipsis", safeCurrent, "ellipsis", safeTotal];
  }

  if (safeTotal <= 7) {
    return Array.from({ length: safeTotal }, (_, idx) => idx + 1);
  }
  if (safeCurrent <= 4) {
    return [1, 2, 3, 4, 5, "ellipsis", safeTotal];
  }
  if (safeCurrent >= safeTotal - 3) {
    return [1, "ellipsis", safeTotal - 4, safeTotal - 3, safeTotal - 2, safeTotal - 1, safeTotal];
  }
  return [1, "ellipsis", safeCurrent - 1, safeCurrent, safeCurrent + 1, "ellipsis", safeTotal];
}
