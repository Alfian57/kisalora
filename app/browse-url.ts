"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type BrowseChanges = Record<string, string | null>;

export function browseHref(pathname: string, current: string, changes: BrowseChanges, resetCursor = false) {
  const params = new URLSearchParams(current);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null || value === "") params.delete(key);
    else params.set(key, value);
  }
  if (resetCursor) {
    params.delete("cursor");
    params.delete("page");
  }
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export function useBrowseUrl() {
  const pathname = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  const current = params.toString();
  const currentRef = useRef(current);

  useEffect(() => {
    currentRef.current = current;
  }, [current, pathname]);

  const update = useCallback((changes: BrowseChanges, method: "push" | "replace", resetCursor = false) => {
    const href = browseHref(pathname, currentRef.current, changes, resetCursor);
    currentRef.current = href.includes("?") ? href.slice(href.indexOf("?") + 1) : "";
    if (method === "replace") router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  }, [pathname, router]);

  const push = useCallback((changes: BrowseChanges, resetCursor = false) => update(changes, "push", resetCursor), [update]);
  const replace = useCallback((changes: BrowseChanges, resetCursor = false) => update(changes, "replace", resetCursor), [update]);

  return { params, push, replace };
}
