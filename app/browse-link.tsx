"use client";

import Link from "next/link";
import { type ComponentProps } from "react";
import { usePathname } from "next/navigation";
import { browseHref, useBrowseUrl, type BrowseChanges } from "./browse-url";

export function BrowseLink({ changes, resetCursor = false, local = false, ...props }: Omit<ComponentProps<typeof Link>, "href" | "onNavigate" | "scroll"> & {
  changes: BrowseChanges;
  resetCursor?: boolean;
  local?: boolean;
}) {
  const pathname = usePathname();
  const { params, push, pushLocal } = useBrowseUrl();
  return (
    <Link
      {...props}
      href={browseHref(pathname, params.toString(), changes, resetCursor)}
      scroll={false}
      onNavigate={(event) => {
        event.preventDefault();
        (local ? pushLocal : push)(changes, resetCursor);
      }}
    />
  );
}
