"use client";

import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { z } from "zod";
import { Icon, type IconName } from "@/app/studio-icon";
import { ListRowsSkeleton } from "@/app/studio-skeletons";
import { Tooltip } from "@/app/studio-tooltip";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { adminRequest } from "./admin-api";
import styles from "./admin-search.module.css";

const matchesSchema = z.array(z.object({ id: z.uuid(), name: z.string(), email: z.string() })).max(6);
const mobile = "(max-width: 850px)";

type PageResult = { href: string; title: string; keywords: string; icon: IconName };
type Result = { href: string; title: string; description?: string; icon: IconName };
type AccountMatches = { term: string; accounts: z.infer<typeof matchesSchema>; failed?: boolean };

export function AdminSearch({ base, locale, pages }: { base: string; locale: string; pages: PageResult[] }) {
  const t = useTranslations("admin");
  const router = useRouter();
  const pathname = usePathname();
  const uid = useId();
  const input = useRef<HTMLInputElement>(null);
  const mobileInput = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const desktop = useRef<HTMLDivElement>(null);
  const restoreMobileFocus = useRef(true);
  const [surface, setSurface] = useState<"desktop" | "mobile" | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [matches, setMatches] = useState<AccountMatches | null>(null);
  const term = query.trim();
  const lookup = surface && term.length >= 2 ? term : "";
  const current = matches?.term === lookup ? matches : null;
  const pending = Boolean(lookup && !current);
  const needle = term.toLocaleLowerCase(locale);
  const sections = pages.filter(({ title, keywords }) => `${title} ${keywords}`.toLocaleLowerCase(locale).includes(needle));
  const accounts: Result[] = (current?.accounts ?? []).map(({ id, name, email }) => ({
    href: `${base}/accounts?account=${id}`, title: name || email, description: name ? email : undefined, icon: "user",
  }));
  const results = [...sections, ...accounts];

  const reset = useCallback(() => {
    setSurface(null);
    setSelected(null);
    setQuery("");
    setMatches(null);
  }, []);

  const openMobile = useCallback(() => {
    const element = dialog.current;
    if (!element || element.open) return;
    restoreMobileFocus.current = true;
    setSurface("mobile");
    element.showModal();
    mobileInput.current?.focus();
  }, []);

  useEffect(() => {
    if (!lookup) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const accounts = await adminRequest("/api/v1/admin/accounts/search", {
          method: "POST", body: JSON.stringify({ q: lookup }), signal: controller.signal,
        }, matchesSchema);
        if (!controller.signal.aborted) setMatches({ term: lookup, accounts });
      } catch {
        if (!controller.signal.aborted) setMatches({ term: lookup, accounts: [], failed: true });
      }
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [lookup]);

  useEffect(() => {
    const media = window.matchMedia(mobile);
    function shortcut(event: globalThis.KeyboardEvent) {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || event.altKey ||
        event.shiftKey || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      if (media.matches) openMobile();
      else {
        setSurface("desktop");
        input.current?.focus();
      }
    }
    function resize() {
      if (!media.matches && dialog.current?.open) {
        restoreMobileFocus.current = false;
        dialog.current.close();
        input.current?.focus();
      } else if (media.matches) {
        reset();
      }
    }
    window.addEventListener("keydown", shortcut);
    media.addEventListener("change", resize);
    return () => {
      window.removeEventListener("keydown", shortcut);
      media.removeEventListener("change", resize);
    };
  }, [openMobile, reset]);

  useEffect(() => {
    if (surface !== "desktop") return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !desktop.current?.contains(event.target)) reset();
    }
    window.addEventListener("pointerdown", dismiss);
    return () => window.removeEventListener("pointerdown", dismiss);
  }, [reset, surface]);

  function choose(result: Result) {
    reset();
    if (dialog.current?.open) {
      restoreMobileFocus.current = false;
      dialog.current.close();
    } else {
      input.current?.blur();
    }
    router.push(result.href);
  }

  return (
    <div className={styles.slot}>
      <div
        ref={desktop}
        className={styles.desktop}
        onBlur={(event) => {
          if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget)) reset();
        }}
      >
        <AdminSearchField
          variant="desktop"
          inputRef={input}
          uid={uid}
          surface={surface}
          query={query}
          term={term}
          selected={selected}
          pathname={pathname}
          sections={sections}
          accounts={accounts}
          results={results}
          pending={pending}
          current={current}
          t={t}
          onReset={reset}
          onChoose={choose}
          onSelect={setSelected}
          onOpenSurface={setSurface}
          onQueryChange={(value) => {
            if (value.trim() !== term) setMatches(null);
            setQuery(value);
            setSelected(null);
            setSurface("desktop");
          }}
        />
      </div>
      <Tooltip content={t("globalSearch")} side="bottom">
        <button
          className={styles.mobileTrigger}
          ref={trigger}
          type="button"
          aria-label={t("globalSearch")}
          aria-haspopup="dialog"
          onClick={openMobile}
        >
          <Icon name="search" size={20} />
        </button>
      </Tooltip>
      <WorkspaceDialog
        ref={dialog}
        title={t("globalSearch")}
        wide
        onClose={() => {
          if (restoreMobileFocus.current) {
            reset();
            trigger.current?.focus();
          }
        }}
      >
        <div className={styles.mobileField}>
          <AdminSearchField
            variant="mobile"
            inputRef={mobileInput}
            uid={uid}
            surface={surface}
            query={query}
            term={term}
            selected={selected}
            pathname={pathname}
            sections={sections}
            accounts={accounts}
            results={results}
            pending={pending}
            current={current}
            t={t}
            onReset={reset}
            onChoose={choose}
            onSelect={setSelected}
            onOpenSurface={setSurface}
            onQueryChange={(value) => {
              if (value.trim() !== term) setMatches(null);
              setQuery(value);
              setSelected(null);
              setSurface("mobile");
            }}
          />
        </div>
      </WorkspaceDialog>
    </div>
  );
}

function AdminSearchField({
  variant,
  inputRef,
  uid,
  surface,
  query,
  term,
  selected,
  pathname,
  sections,
  accounts,
  results,
  pending,
  current,
  t,
  onReset,
  onChoose,
  onSelect,
  onOpenSurface,
  onQueryChange,
}: {
  variant: "desktop" | "mobile";
  inputRef: RefObject<HTMLInputElement | null>;
  uid: string;
  surface: "desktop" | "mobile" | null;
  query: string;
  term: string;
  selected: string | null;
  pathname: string;
  sections: Result[];
  accounts: Result[];
  results: Result[];
  pending: boolean;
  current: AccountMatches | null;
  t: ReturnType<typeof useTranslations<"admin">>;
  onReset: () => void;
  onChoose: (result: Result) => void;
  onSelect: (href: string | null) => void;
  onOpenSurface: (variant: "desktop" | "mobile") => void;
  onQueryChange: (value: string) => void;
}) {
  const expanded = surface === variant;
  const list = `${uid}-${variant}-results`;
  const index = results.findIndex((result) => result.href === selected);

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && expanded && variant === "desktop") {
      event.preventDefault();
      onReset();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!expanded) onOpenSurface(variant);
      if (!results.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = index < 0 ? (step === 1 ? 0 : results.length - 1)
        : (index + step + results.length) % results.length;
      onSelect(results[next].href);
      requestAnimationFrame(() => document.getElementById(`${list}-${next}`)?.scrollIntoView({ block: "nearest" }));
    }
    if (event.key === "Enter" && expanded && results.length) {
      event.preventDefault();
      onChoose(results[Math.max(index, 0)]);
    }
  }

  function group(title: string, entries: Result[], offset: number) {
    if (!entries.length) return null;
    const heading = `${list}-group-${offset}`;
    return (
      <div role="group" aria-labelledby={heading} className={styles.group}>
        <div id={heading} className={styles.groupTitle}>{title}</div>
        {entries.map((result, i) => (
          <div
            role="option"
            id={`${list}-${i + offset}`}
            key={result.href}
            aria-selected={result.href === selected}
            aria-current={result.href === pathname ? "page" : undefined}
            className={styles.option}
            onMouseMove={() => onSelect(result.href)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChoose(result)}
          >
            <Icon name={result.icon} size={17} />
            <span><strong>{result.title}</strong>{result.description && <small>{result.description}</small>}</span>
          </div>
        ))}
      </div>
    );
  }

  return (
    <>
      <div className={styles.field}>
        <Icon name="search" size={16} />
        <input
          ref={inputRef}
          role="combobox"
          aria-label={t("globalSearch")}
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={expanded ? list : undefined}
          aria-activedescendant={expanded && index >= 0 ? `${list}-${index}` : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={120}
          placeholder={t("globalSearch")}
          value={query}
          onFocus={() => onOpenSurface(variant)}
          onClick={() => onOpenSurface(variant)}
          onKeyDown={onKeyDown}
          onChange={(event) => onQueryChange(event.target.value)}
        />
        {variant === "desktop" && !query && <kbd aria-hidden="true">Ctrl K</kbd>}
      </div>
      {expanded && (
        <div className={variant === "desktop" ? styles.dropdown : styles.dialogResults}>
          <div role="listbox" id={list} aria-label={t("searchResults")} className={styles.list}>
            {group(t("searchPages"), sections, 0)}
            {pending ? (
              <div style={{ padding: "6px 8px" }}>
                <ListRowsSkeleton label={t("searchingAccounts")} rows={3} compact />
              </div>
            ) : (
              group(t("accounts"), accounts, sections.length)
            )}
          </div>
          <p className={styles.feedback} role="status">
            {pending ? t("searchingAccounts") : !current && term.length === 1 ? t("typeMoreForAccounts")
              : !current?.failed && (results.length ? t("searchResultCount", { count: results.length }) : t("noSearchResults"))}
          </p>
          {current?.failed && <p className={styles.feedback} role="status">{t("accountSuggestionsFailed")}</p>}
        </div>
      )}
    </>
  );
}
