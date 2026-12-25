"use client";

import { useCallback } from "react";
import { Icon } from "@/app/studio-icon";
import { useBrowseUrl } from "@/app/browse-url";
import { BrowseSearchInput } from "@/app/browse-search-input";
import assetsCss from "./assets.module.css";

export function AssetSearch({ initial, label, placeholder }: { initial: string; label: string; placeholder: string }) {
  const { params, replace } = useBrowseUrl();
  const query = params.get("q") ?? initial;
  const updateSearch = useCallback((value: string) => replace({ q: value || null, asset: null }, true), [replace]);
  return (
    <div className={assetsCss.searchWrap}>
      <Icon name="search" size={15} />
      <BrowseSearchInput query={query} onSearch={updateSearch} label={label} placeholder={placeholder} />
    </div>
  );
}
