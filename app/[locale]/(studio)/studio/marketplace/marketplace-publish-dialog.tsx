"use client";

import { useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import type messages from "@/messages/en.json";
import css from "./marketplace-studio.module.css";

type MarketplaceCopy = typeof messages.marketplace;
type PersonalTemplate = { id: string; name: string; category: string; publishable: boolean };

export function MarketplacePublishDialog({
  copy,
  locale,
  personalTemplates,
  onPublished,
}: {
  copy: MarketplaceCopy;
  locale: string;
  personalTemplates: PersonalTemplate[];
  onPublished: () => void;
}) {
  const dialogCopy = useTranslations("dialogs");
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const eligibleTemplates = personalTemplates.filter((template) => template.publishable);
  const [templateId, setTemplateId] = useState(eligibleTemplates[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [category, setCategory] = useState("general");
  const [priceCredits, setPriceCredits] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!templateId || !title.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/marketplace/listings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          templateId,
          title: title.trim(),
          summary: summary.trim(),
          category: category.trim() || "general",
          priceCredits: Math.max(0, Math.min(2000, Math.round(priceCredits))),
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
        setError(body?.error?.code === "TEMPLATE_NOT_ORIGINAL" ? copy.errorNotOriginal : copy.errorGeneric);
        return;
      }
      setTitle("");
      setSummary("");
      setCategory("general");
      setPriceCredits(0);
      dialog.current?.close();
      onPublished();
    } catch {
      setError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={css.publishAction}>
      <button
        ref={trigger}
        type="button"
        className={css.primaryButton}
        aria-haspopup="dialog"
        onClick={() => {
          setError(null);
          if (!eligibleTemplates.some((template) => template.id === templateId)) {
            setTemplateId(eligibleTemplates[0]?.id ?? "");
          }
          dialog.current?.showModal();
        }}
      >
        <Icon name="plus" size={17} />
        {copy.publishTitle}
      </button>
      <WorkspaceDialog
        ref={dialog}
        wide
        busy={busy}
        title={copy.publishTitle}
        description={
          eligibleTemplates.length
            ? copy.publishDescription
            : personalTemplates.length
              ? copy.noPublishableTemplates
              : copy.noPersonalTemplates
        }
        onClose={() => {
          setError(null);
          trigger.current?.focus();
        }}
      >
        {eligibleTemplates.length === 0 ? (
          <div className={css.emptyPublishActions}>
            <Link className={css.primaryButton} href={`/${locale}/studio/templates`} onClick={() => dialog.current?.close()}>{copy.openTemplates}</Link>
          </div>
        ) : <form className={css.publishForm} onSubmit={handleSubmit} aria-busy={busy}>
          <label className={css.field}>
            <FieldCaption required>{copy.templateLabel}</FieldCaption>
            <select value={templateId} onChange={(event) => setTemplateId(event.target.value)} required>
              {personalTemplates.map((template) => (
                <option key={template.id} value={template.id} disabled={!template.publishable}>
                  {template.publishable ? template.name : `${template.name} — ${copy.ineligibleTemplateSuffix}`}
                </option>
              ))}
            </select>
          </label>
          <label className={css.field}>
            <FieldCaption required>{copy.titleLabel}</FieldCaption>
            <input type="text" placeholder={copy.titlePlaceholder} value={title} onChange={(event) => setTitle(event.target.value)} required minLength={3} maxLength={120} />
          </label>
          <label className={`${css.field} ${css.summaryField}`}>
            <FieldCaption>{copy.summaryLabel}</FieldCaption>
            <textarea rows={3} placeholder={copy.summaryPlaceholder} value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={1000} />
          </label>
          <label className={css.field}>
            <FieldCaption>{copy.categoryLabel}</FieldCaption>
            <input type="text" placeholder={copy.categoryPlaceholder} value={category} onChange={(event) => setCategory(event.target.value)} minLength={2} maxLength={48} />
          </label>
          <label className={css.field}>
            <FieldCaption>{copy.priceLabel}</FieldCaption>
            <input
              type="number"
              placeholder="0"
              min={0}
              max={2000}
              step={1}
              value={priceCredits}
              onChange={(event) => setPriceCredits(Number(event.target.value) || 0)}
            />
          </label>
          {error && <p className={css.formError} role="alert">{error}</p>}
          <div className={css.formActions}>
            <button type="button" className={css.secondaryButton} disabled={busy} onClick={() => dialog.current?.close()}>
              {dialogCopy("cancel")}
            </button>
            <button type="submit" className={css.primaryButton} disabled={busy || !templateId}>
              {busy ? dialogCopy("working") : copy.publishButton}
            </button>
          </div>
        </form>}
      </WorkspaceDialog>
    </div>
  );
}
