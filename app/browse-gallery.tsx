import type { ReactNode } from "react";
import css from "./browse-gallery.module.css";

export function BrowseGallery({
  list,
  className,
  children,
}: {
  list: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={className ? `${css.gallery} ${className}` : css.gallery}
      data-list={list || undefined}
    >
      {children}
    </div>
  );
}
