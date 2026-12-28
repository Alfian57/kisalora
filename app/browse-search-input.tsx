"use client";

import { useEffect, useRef, useState, type ComponentPropsWithRef } from "react";

export const BROWSE_SEARCH_DEBOUNCE_MS = 300;

type BrowseSearchInputProps = Omit<ComponentPropsWithRef<"input">, "type" | "value" | "defaultValue" | "onChange" | "placeholder"> & {
  query: string;
  onSearch: (value: string) => void;
  label: string;
  placeholder: string;
};

export function BrowseSearchInput({ query, onSearch, label, placeholder, maxLength = 120, ...props }: BrowseSearchInputProps) {
  const [value, setValue] = useState(query);
  const [composing, setComposing] = useState(false);
  const pending = useRef<string[]>([]);
  const requested = useRef(query);
  const committed = useRef(query);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    committed.current = query;
    const acknowledged = pending.current.indexOf(query);
    if (acknowledged >= 0) {
      pending.current = pending.current.slice(acknowledged + 1);
      return;
    }
    pending.current = [];
    requested.current = query;
    setValue(query);
  }, [query]);

  useEffect(() => {
    function restoreHistory() {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      pending.current = [];
      requested.current = committed.current;
      setValue(committed.current);
    }
    window.addEventListener("popstate", restoreHistory);
    return () => window.removeEventListener("popstate", restoreHistory);
  }, []);

  useEffect(() => {
    const next = value.trim();
    if (composing || next === requested.current) return;
    const timer = window.setTimeout(() => {
      timerRef.current = null;
      if (next === requested.current) return;
      requested.current = next;
      pending.current.push(next);
      onSearch(next);
    }, BROWSE_SEARCH_DEBOUNCE_MS);
    timerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (timerRef.current === timer) timerRef.current = null;
    };
  }, [composing, onSearch, query, value]);

  return (
    <input
      {...props}
      type="search"
      maxLength={maxLength}
      placeholder={placeholder}
      aria-label={label}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onCompositionStart={() => setComposing(true)}
      onCompositionEnd={() => setComposing(false)}
    />
  );
}
