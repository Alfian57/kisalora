"use client";

import { useEffect, useState } from "react";

export function BrowseSearchInput({ query, onSearch, label, placeholder }: {
  query: string;
  onSearch: (value: string) => void;
  label: string;
  placeholder: string;
}) {
  const [value, setValue] = useState(query);

  useEffect(() => {
    const next = value.trim();
    if (next === query) return;
    const timer = window.setTimeout(() => onSearch(next), 300);
    return () => window.clearTimeout(timer);
  }, [onSearch, query, value]);

  return <input type="search" maxLength={120} placeholder={placeholder} aria-label={label} value={value}
    onChange={(event) => setValue(event.target.value)} />;
}
