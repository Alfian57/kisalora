"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import dialogStyles from "@/app/dialog.module.css";
import type messages from "@/messages/en.json";
import css from "./marketplace-studio.module.css";

type MarketplaceCopy = typeof messages.marketplace;

export type EditableListing = {
  id: string;
  title: string;
  summary: string;
  category: string;
  priceCredits: number;
};

export function MarketplaceEditDialog({
  listing,
  copy,
  onClose,
  onSaved,
}: {
  listing: EditableListing | null;
  copy: MarketplaceCopy;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("dialogs");
  const [title, setTitle] = useState(listing?.title ?? "");
  const [summary, setSummary] = useState(listing?.summary ?? "");
  const [category, setCategory] = useState(listing?.category ?? "general");
  const [priceCredits, setPriceCredits] = useState(listing?.priceCredits ?? 0);
  const [prevId, setPrevId] = useState(listing?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if ((listing?.id ?? null) !== prevId) {
    setPrevId(listing?.id ?? null);
    setTitle(listing?.title ?? "");
    setSummary(listing?.summary ?? "");
    setCategory(listing?.category ?? "general");
    setPriceCredits(listing?.priceCredits ?? 0);
    setError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!listing || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/marketplace/listings/${encodeURIComponent(listing.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          summary: summary.trim(),
          category: category.trim() || "general",
          priceCredits: Math.max(0, Math.min(2000, Math.round(priceCredits))),
        }),
      });
      if (!response.ok) {
        setError(copy.errorGeneric);
        return;
      }
      onSaved();
      onClose();
    } catch {
      setError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  return (
    <StudioActionDialog
      open={Boolean(listing)}
      onClose={onClose}
      busy={busy}
      title={copy.editListingTitle}
    >
      <form className={css.section} onSubmit={(e) => void handleSubmit(e)}>
        <label className={css.field}>
          <FieldCaption required>{copy.titleLabel}</FieldCaption>
          <input required minLength={3} maxLength={120} value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className={css.field}>
          <FieldCaption>{copy.summaryLabel}</FieldCaption>
          <textarea rows={3} maxLength={1000} value={summary} disabled={busy} onChange={(e) => setSummary(e.target.value)} />
        </label>
        <label className={css.field}>
          <FieldCaption>{copy.categoryLabel}</FieldCaption>
          <input maxLength={48} value={category} disabled={busy} onChange={(e) => setCategory(e.target.value)} />
        </label>
        <label className={css.field}>
          <FieldCaption required>{copy.priceLabel}</FieldCaption>
          <input
            type="number"
            required
            min={0}
            max={2000}
            value={priceCredits}
            disabled={busy}
            onChange={(e) => setPriceCredits(Number(e.target.value) || 0)}
          />
        </label>
        {error && <p className={dialogStyles.error} role="alert">{error}</p>}
        <div className={dialogStyles.actions}>
          <button type="button" className={css.secondaryButton} disabled={busy} onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className={css.primaryButton} disabled={busy || title.trim().length < 3}>
            {busy ? t("working") : copy.editListingAction}
          </button>
        </div>
      </form>
    </StudioActionDialog>
  );
}
