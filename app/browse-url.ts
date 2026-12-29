"use client";

import { createContext, createElement, useCallback, useContext, useEffect, useRef, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type BrowseChanges = Record<string, string | null>;

export function browseHref(pathname: string, current: string, changes: BrowseChanges, resetCursor = false) {
  const params = new URLSearchParams(current);
  if (resetCursor) {
    params.delete("cursor");
    params.delete("page");
  }
  for (const [key, value] of Object.entries(changes)) {
    if (value === null || value === "") params.delete(key);
    else params.set(key, value);
  }
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

type NavigationState = {
  pathname: string;
  committed: string;
  pending: string[];
};

function reconcile(state: NavigationState, pathname: string, current: string) {
  if (state.pathname !== pathname) {
    state.pathname = pathname;
    state.committed = current;
    state.pending = [];
  } else if (state.committed !== current) {
    const acknowledged = state.pending.indexOf(current);
    state.pending = acknowledged >= 0 ? state.pending.slice(acknowledged + 1) : [];
    state.committed = current;
  }
}

function useBrowseNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  const current = params.toString();
  const stateRef = useRef<NavigationState>({ pathname, committed: current, pending: [] });

  useEffect(() => {
    reconcile(stateRef.current, pathname, current);
  }, [pathname, current]);

  useEffect(() => {
    function restoreHistory() {
      stateRef.current = {
        pathname: window.location.pathname,
        committed: new URLSearchParams(window.location.search).toString(),
        pending: [],
      };
    }
    window.addEventListener("popstate", restoreHistory);
    return () => window.removeEventListener("popstate", restoreHistory);
  }, []);

  const update = useCallback((changes: BrowseChanges, method: "push" | "replace", resetCursor = false, local = false) => {
    if (window.location.pathname !== pathname) return;
    const state = stateRef.current;
    reconcile(state, pathname, new URLSearchParams(window.location.search).toString());
    const base = state.pending.at(-1) ?? state.committed;
    const href = browseHref(pathname, base, changes, resetCursor);
    const next = href.includes("?") ? href.slice(href.indexOf("?") + 1) : "";
    if (next === base) return;

    // Local filters can update the URL without requesting the server again. Merge with a
    // pending server navigation if another control has already requested new data.
    if (local && state.pending.length === 0) {
      state.committed = next;
      const hash = window.location.hash;
      if (method === "replace") window.history.replaceState(null, "", href + hash);
      else window.history.pushState(null, "", href + hash);
      return;
    }

    state.pending.push(next);
    if (method === "replace") router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  }, [pathname, router]);

  const push = useCallback((changes: BrowseChanges, resetCursor = false) => update(changes, "push", resetCursor), [update]);
  const replace = useCallback((changes: BrowseChanges, resetCursor = false) => update(changes, "replace", resetCursor), [update]);
  const pushLocal = useCallback((changes: BrowseChanges, resetCursor = false) => update(changes, "push", resetCursor, true), [update]);
  const replaceLocal = useCallback((changes: BrowseChanges, resetCursor = false) => update(changes, "replace", resetCursor, true), [update]);

  return { params, push, replace, pushLocal, replaceLocal };
}

const BrowseUrlContext = createContext<ReturnType<typeof useBrowseNavigation> | null>(null);

export function BrowseUrlProvider({ children }: { children: ReactNode }) {
  const navigation = useBrowseNavigation();
  return createElement(BrowseUrlContext.Provider, { value: navigation }, children);
}

export function useOptionalBrowseUrl() {
  return useContext(BrowseUrlContext);
}

export function useBrowseUrl() {
  const navigation = useContext(BrowseUrlContext);
  if (!navigation) throw new Error("BrowseUrlProvider is missing");
  return navigation;
}

export function useLocalBrowseSearch(key: string, resetCursor = true) {
  const { params, replaceLocal } = useBrowseUrl();
  const query = (params.get(key) ?? "").trim().slice(0, 120);
  const onSearch = useCallback((value: string) => replaceLocal({ [key]: value || null }, resetCursor), [key, replaceLocal, resetCursor]);
  return { query, onSearch };
}

export function parsePageParam(value: string | string[] | null | undefined, fallback = 1): number {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.min(parsed, 10_000) : fallback;
}
