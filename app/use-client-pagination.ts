"use client";

import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { useOptionalBrowseUrl } from "@/app/browse-url";
import { paginateSlice, parsePageParam, type PaginationMeta } from "@/lib/pagination";

export function useClientPagination<T>(
  items: readonly T[],
  pageSize: number,
  paramName = "page",
): { items: T[]; pagination: PaginationMeta } {
  const browse = useOptionalBrowseUrl();
  const searchParams = useSearchParams();
  const rawPage = (browse ? browse.params : searchParams).get(paramName);
  const requestedPage = parsePageParam(rawPage, 1);

  return useMemo(
    () => paginateSlice(items, requestedPage, pageSize),
    [items, requestedPage, pageSize],
  );
}
