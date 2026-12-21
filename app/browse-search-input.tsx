"use client";

import { useEffect, useRef, useState } from "react";

export function BrowseSearchInput({ query, onSearch, label, placeholder }: {
  query: string;
  onSearch: (value: string) => void;
  label: string;
  placeholder: string;
}) {
  const [value, setValue] = useState(query);
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingSearch = useRef<string | null>(null);

  useEffect(() => {
    if (document.activeElement === inputRef.current && pendingSearch.current === query) {
      pendingSearch.current = null;
      return;
    }
    pendingSearch.current = null;
    setValue(query);
  }, [query]);

  useEffect(() => {
    const next = value.trim();
    if (next === query) return;
    const timer = window.setTimeout(() => {
      pendingSearch.current = next;
      onSearch(next);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [onSearch, query, value]);

  return <input ref={inputRef} type="search" maxLength={120} placeholder={placeholder} aria-label={label} value={value}
    onChange={(event) => setValue(event.target.value)} />;
}
