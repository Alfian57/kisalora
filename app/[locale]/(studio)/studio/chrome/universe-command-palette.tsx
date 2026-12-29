"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useLocalBrowseSearch } from "@/app/browse-url";
import { Icon, type IconName } from "@/app/studio-icon";
import { ListRowsSkeleton } from "@/app/studio-skeletons";
import { Tooltip } from "@/app/studio-tooltip";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import type { UniverseSearchItem, UniverseSearchResult } from "@/modules/universe/search";
import { StudioHubEmpty } from "../hub/studio-hub-ui";
import styles from "./universe-command-palette.module.css";

type PaletteRow = {
  key: string;
  group: string;
  icon: IconName;
  title: string;
  subtitle?: string;
  href: string;
};

const entityIcons: Record<UniverseSearchItem["entityType"], IconName> = {
  character: "user",
  place: "mapPin",
  world: "book",
  story: "film",
  scene: "storyboard",
  asset: "image",
};

export function UniverseCommandPalette({
  universeId,
  projectPath,
  isOwner,
  suppressShortcut = false,
}: {
  universeId: string;
  projectPath: string;
  isOwner: boolean;
  suppressShortcut?: boolean;
}) {
  const router = useRouter();
  const locale = useLocale();
  const t = useTranslations("universeUx");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const [open, setOpen] = useState(false);
  const { query, onSearch } = useLocalBrowseSearch("jumpQ");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ query: string; universeId: string; locale: string; data: UniverseSearchResult } | null>(null);
  const data = result?.query === query && result.universeId === universeId && result.locale === locale ? result.data : null;
  const [activeIndex, setActiveIndex] = useState(0);

  const openPalette = useCallback(() => {
    setOpen(true);
    setActiveIndex(0);
  }, []);

  const closePalette = useCallback(() => {
    onSearch("");
    setOpen(false);
  }, [onSearch]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      window.requestAnimationFrame(() => inputRef.current?.focus());
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (suppressShortcut) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        // Don't hijack if another modal dialog is currently open
        const openDialog = document.querySelector("dialog[open], [data-guided-tour]");
        if (openDialog && openDialog !== dialogRef.current) return;
        event.preventDefault();
        if (open) closePalette();
        else openPalette();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closePalette, open, openPalette, suppressShortcut]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ q: query, locale });
        const response = await fetch(`/api/v1/universes/${universeId}/search?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!response.ok) return;
        const payload = (await response.json()) as { data?: UniverseSearchResult };
        if (payload.data && !controller.signal.aborted) {
          setResult({ query, universeId, locale, data: payload.data });
          setActiveIndex(0);
        }
      } catch {
        // Ignore abort/network race
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [locale, open, query, universeId]);

  const quickActions = useMemo<PaletteRow[]>(() => {
    const items: PaletteRow[] = [
      { key: "act:characters", group: t("quickJumpActions"), icon: "users", title: t("actionNewCharacter"), href: `${projectPath}/characters` },
      { key: "act:places", group: t("quickJumpActions"), icon: "mapPin", title: t("actionNewPlace"), href: `${projectPath}/places` },
      { key: "act:world", group: t("quickJumpActions"), icon: "book", title: t("actionNewWorld"), href: `${projectPath}/world` },
      { key: "act:stories", group: t("quickJumpActions"), icon: "film", title: t("actionNewStory"), href: `${projectPath}/stories` },
    ];
    if (isOwner) {
      items.push(
        { key: "act:ai", group: t("quickJumpActions"), icon: "sparkles", title: t("actionAiStudio"), href: `${projectPath}/ai` },
        { key: "act:settings", group: t("quickJumpActions"), icon: "tune", title: t("actionCustomizeTheme"), href: `${projectPath}/settings` },
      );
    }
    const clean = query.trim().toLowerCase();
    return clean ? items.filter((item) => item.title.toLowerCase().includes(clean)) : items;
  }, [isOwner, projectPath, query, t]);

  const rows = useMemo<PaletteRow[]>(() => {
    const out: PaletteRow[] = [];
    const appendGroup = (group: string, items: UniverseSearchItem[] | undefined) => {
      for (const item of items ?? []) {
        out.push({
          key: `${item.entityType}:${item.id}`,
          group,
          icon: entityIcons[item.entityType],
          title: item.title,
          subtitle: item.subtitle || undefined,
          href: item.href,
        });
      }
    };
    appendGroup(t("characters"), data?.characters);
    appendGroup(t("places"), data?.places);
    appendGroup(t("worldRecords"), data?.world);
    appendGroup(t("stories"), data?.stories);
    appendGroup(t("entityTypeAsset"), data?.assets);
    out.push(...quickActions);
    return out;
  }, [data, quickActions, t]);

  const grouped = useMemo(() => {
    const map = new Map<string, Array<{ row: PaletteRow; index: number }>>();
    rows.forEach((row, index) => {
      const list = map.get(row.group) ?? [];
      list.push({ row, index });
      map.set(row.group, list);
    });
    return Array.from(map.entries());
  }, [rows]);

  const navigate = useCallback((href: string) => {
    closePalette();
    router.push(href);
  }, [closePalette, router]);

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (rows.length ? (prev + 1) % rows.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (rows.length ? (prev - 1 + rows.length) % rows.length : 0));
    } else if (event.key === "Enter" && event.currentTarget.value.trim() === query && rows[activeIndex]) {
      event.preventDefault();
      navigate(rows[activeIndex].href);
    }
  }

  return (
    <>
      <Tooltip content={t("quickJumpTitle")} shortcut="Ctrl+K" side="bottom">
        <button
          ref={triggerRef}
          type="button"
          className={styles.trigger}
          aria-haspopup="dialog"
          onClick={openPalette}
        >
          <Icon name="search" size={14} />
          <span className={styles.triggerText}>{t("quickJumpTrigger")}</span>
          <span className={styles.triggerShortcut} aria-hidden="true">Ctrl+K</span>
        </button>
      </Tooltip>

      <WorkspaceDialog
        ref={dialogRef}
        className={styles.dialog}
        title={t("quickJumpTitle")}
        onClose={() => {
          closePalette();
          triggerRef.current?.focus();
        }}
        headerAction={
          <Tooltip content={t("quickJumpClose")} side="bottom">
            <button
              type="button"
              className={styles.closeBtn}
              aria-label={t("quickJumpClose")}
              onClick={closePalette}
            >
              <Icon name="close" size={16} />
            </button>
          </Tooltip>
        }
      >
        <div className={styles.searchBar}>
          <Icon name="search" size={16} />
          {open && <BrowseSearchInput ref={inputRef} query={query} onSearch={onSearch}
            placeholder={t("quickJumpPlaceholder")} label={t("quickJumpPlaceholder")} onKeyDown={handleInputKeyDown} />}
        </div>

        <div className={styles.results} role="listbox" aria-busy={loading || undefined}>
          {loading && grouped.length === 0 ? (
            <div style={{ padding: "8px 4px" }}>
              <ListRowsSkeleton label={t("quickJumpTitle")} rows={4} compact />
            </div>
          ) : grouped.length === 0 ? (
            <StudioHubEmpty embedded headingLevel={3} icon="search" title={t("quickJumpEmpty")} />
          ) : (
            grouped.map(([groupTitle, entries]) => (
              <section key={groupTitle} className={styles.section}>
                <h3 className={styles.sectionTitle}>{groupTitle}</h3>
                {entries.map(({ row, index }) => (
                  <button
                    key={row.key}
                    type="button"
                    role="option"
                    aria-selected={index === activeIndex}
                    data-selected={index === activeIndex || undefined}
                    className={styles.item}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => navigate(row.href)}
                  >
                    <span className={styles.itemMain}>
                      <Icon name={row.icon} size={15} />
                      <span className={styles.itemTitle}>{row.title}</span>
                      {row.subtitle && <span className={styles.itemSub}>· {row.subtitle}</span>}
                    </span>
                  </button>
                ))}
              </section>
            ))
          )}
        </div>

        <p className={styles.hint}>{t("quickJumpHint")}</p>
      </WorkspaceDialog>
    </>
  );
}
