"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import css from "./textarea-enhancer.module.css";

type TextareaLabels = {
  expand: string;
  close: string;
  done: string;
  fallbackTitle: string;
  characters: string;
  charactersMax: string;
  shortcutHint: string;
};

type AnchorPos = {
  top: number;
  left: number;
  host: Element;
};

type ModalSession = {
  target: HTMLTextAreaElement;
  title: string;
  placeholder: string;
  maxLength?: number;
  initialSelection: { start: number; end: number };
};

function isEnhanceableTextarea(node: EventTarget | null): node is HTMLTextAreaElement {
  return node instanceof HTMLTextAreaElement
    && node.dataset.noMaximize !== "true"
    && node.dataset.textareaModal !== "true"
    && !node.disabled
    && !node.readOnly;
}

function isAutoGrowTextarea(el: HTMLTextAreaElement): boolean {
  return el.dataset.noAutogrow !== "true" && el.dataset.textareaModal !== "true";
}

function computeLabel(el: HTMLTextAreaElement, fallback: string): string {
  const explicit = el.getAttribute("aria-label")?.trim();
  if (explicit) return explicit;
  const labelEl = el.labels?.[0] ?? el.closest("label");
  if (labelEl) {
    const clone = labelEl.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("textarea, input, select, button").forEach((child) => child.remove());
    const text = clone.textContent?.replace(/\s+/g, " ").replace(/\*+/g, "").trim();
    if (text) return text;
  }
  const placeholder = el.placeholder?.trim();
  if (placeholder) return placeholder.slice(0, 64);
  return fallback;
}

function writeTextareaValue(target: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  if (setter) setter.call(target, value);
  else target.value = value;
  target.dispatchEvent(new Event("input", { bubbles: true }));
}

function syncFallbackHeight(el: HTMLTextAreaElement) {
  if (!isAutoGrowTextarea(el)) return;
  const maxPx = Math.min(Math.round(window.innerHeight * 0.62), 480);
  el.style.height = "auto";
  const borderHeight = el.offsetHeight - el.clientHeight;
  const nextHeight = Math.min(el.scrollHeight + borderHeight, maxPx);
  el.style.height = `${nextHeight}px`;
  el.style.overflowY = el.scrollHeight + borderHeight > maxPx ? "auto" : "hidden";
}

export function GlobalTextareaEnhancer({ labels }: { labels: TextareaLabels }) {
  const activeRef = useRef<HTMLTextAreaElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const modalTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [anchor, setAnchor] = useState<AnchorPos | null>(null);
  const [modal, setModal] = useState<ModalSession | null>(null);
  const [modalValue, setModalValue] = useState("");

  const updateAnchor = useCallback(() => {
    const el = activeRef.current;
    if (!el || !el.isConnected || el.disabled || el.readOnly) {
      setAnchor(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    if (
      rect.width < 96
      || rect.height < 42
      || rect.bottom <= 10
      || rect.top >= window.innerHeight - 10
    ) {
      setAnchor(null);
      return;
    }
    const hostDialog = el.closest("dialog");
    const host: Element = hostDialog && hostDialog.open ? hostDialog : document.body;
    setAnchor({
      top: Math.max(8, Math.round(rect.top + 6)),
      left: Math.min(window.innerWidth - 36, Math.round(rect.right - 34)),
      host,
    });
  }, []);

  useEffect(() => {
    const nativeFieldSizing = typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");

    const syncAllFallback = () => {
      if (nativeFieldSizing) return;
      document.querySelectorAll("textarea").forEach((node) => syncFallbackHeight(node));
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (!isEnhanceableTextarea(event.target)) {
        if (!(event.target instanceof HTMLElement && event.target.dataset.textareaExpandTrigger === "true")) {
          activeRef.current = null;
          setAnchor(null);
        }
        return;
      }
      activeRef.current = event.target;
      if (!nativeFieldSizing) syncFallbackHeight(event.target);
      updateAnchor();
    };

    const handleFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (next instanceof HTMLElement && next.dataset.textareaExpandTrigger === "true") {
        return;
      }
      if (event.target === activeRef.current) {
        activeRef.current = null;
        setAnchor(null);
      }
    };

    const handleInput = (event: Event) => {
      if (event.target instanceof HTMLTextAreaElement) {
        if (!nativeFieldSizing) syncFallbackHeight(event.target);
        if (event.target === activeRef.current) {
          requestAnimationFrame(updateAnchor);
        }
      }
    };

    const handleViewportChange = () => {
      if (activeRef.current) updateAnchor();
    };

    syncAllFallback();
    document.addEventListener("focusin", handleFocusIn, true);
    document.addEventListener("focusout", handleFocusOut, true);
    document.addEventListener("input", handleInput, true);
    window.addEventListener("scroll", handleViewportChange, true);
    window.addEventListener("resize", handleViewportChange);

    let observer: MutationObserver | null = null;
    if (!nativeFieldSizing && typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(() => syncAllFallback());
      observer.observe(document.body, { childList: true, subtree: true });
    }

    return () => {
      document.removeEventListener("focusin", handleFocusIn, true);
      document.removeEventListener("focusout", handleFocusOut, true);
      document.removeEventListener("input", handleInput, true);
      window.removeEventListener("scroll", handleViewportChange, true);
      window.removeEventListener("resize", handleViewportChange);
      observer?.disconnect();
    };
  }, [updateAnchor]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (modal) {
      if (!dialog.open) dialog.showModal();
      requestAnimationFrame(() => {
        const area = modalTextareaRef.current;
        if (!area) return;
        area.focus();
        area.setSelectionRange(modal.initialSelection.start, modal.initialSelection.end);
      });
    } else if (dialog.open) {
      dialog.close();
    }
  }, [modal]);

  function openMaximize() {
    const target = activeRef.current;
    if (!target || !target.isConnected) return;
    setModalValue(target.value);
    setModal({
      target,
      title: computeLabel(target, labels.fallbackTitle),
      placeholder: target.placeholder,
      maxLength: target.maxLength > 0 ? target.maxLength : undefined,
      initialSelection: {
        start: target.selectionStart ?? target.value.length,
        end: target.selectionEnd ?? target.value.length,
      },
    });
  }

  function closeMaximize() {
    const session = modal;
    const modalArea = modalTextareaRef.current;
    const selStart = modalArea?.selectionStart ?? modalValue.length;
    const selEnd = modalArea?.selectionEnd ?? modalValue.length;
    setModal(null);
    if (session?.target.isConnected) {
      session.target.dispatchEvent(new Event("change", { bubbles: true }));
      requestAnimationFrame(() => {
        session.target.focus();
        try {
          session.target.setSelectionRange(selStart, selEnd);
        } catch {
          // Ignore selection errors if element changed type or detached
        }
      });
    }
  }

  function handleModalChange(next: string) {
    setModalValue(next);
    if (modal?.target.isConnected) {
      writeTextareaValue(modal.target, next);
    }
  }

  const counterText = modal?.maxLength
    ? labels.charactersMax
        .replace("{count}", String(modalValue.length))
        .replace("{max}", String(modal.maxLength))
    : labels.characters.replace("{count}", String(modalValue.length));

  return (
    <>
      {anchor && !modal && createPortal(
        <Tooltip content={labels.expand} side="left">
          <button
            type="button"
            className={css.expandBtn}
            style={{ top: anchor.top, left: anchor.left }}
            data-textarea-expand-trigger="true"
            aria-label={labels.expand}
            onMouseDown={(event) => event.preventDefault()}
            onClick={openMaximize}
          >
            <Icon name="expand" size={14} />
          </button>
        </Tooltip>,
        anchor.host,
      )}

      <dialog
        ref={dialogRef}
        className={css.dialog}
        aria-label={modal?.title ?? labels.fallbackTitle}
        onCancel={(event) => {
          event.preventDefault();
          closeMaximize();
        }}
        onClick={(event) => {
          if (event.target === dialogRef.current) closeMaximize();
        }}
      >
        {modal && (
          <div className={css.dialogInner}>
            <header className={css.dialogHead}>
              <h2 className={css.dialogTitle}>
                <Icon name="expand" size={15} />
                <span>{modal.title}</span>
              </h2>
              <Tooltip content={labels.close} side="bottom">
                <button
                  type="button"
                  className={css.closeBtn}
                  aria-label={labels.close}
                  onClick={closeMaximize}
                >
                  <Icon name="close" size={15} />
                </button>
              </Tooltip>
            </header>

            <div className={css.dialogBody}>
              <textarea
                ref={modalTextareaRef}
                data-no-autogrow="true"
                data-no-maximize="true"
                data-textarea-modal="true"
                className={css.modalTextarea}
                value={modalValue}
                maxLength={modal.maxLength}
                placeholder={modal.placeholder}
                onChange={(event) => handleModalChange(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                    event.preventDefault();
                    closeMaximize();
                  }
                }}
              />
            </div>

            <footer className={css.dialogFoot}>
              <div className={css.footMeta}>
                <span>{counterText}</span>
                <span>·</span>
                <span>{labels.shortcutHint}</span>
              </div>
              <button type="button" className={css.doneBtn} onClick={closeMaximize}>
                <Icon name="check" size={14} />
                {labels.done}
              </button>
            </footer>
          </div>
        )}
      </dialog>
    </>
  );
}
