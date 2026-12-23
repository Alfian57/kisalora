"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import styles from "@/app/workspace.module.css";
import { notifySuccess } from "@/lib/ui/toast";
import { entryShape, savePortfolio, type Entry, type PortfolioCopy, type Profile } from "../portfolio/portfolio-data";

const hiddenEntry = z.object({ published: z.literal(false) });

export type PortfolioPublishTarget = {
  id: string;
  name: string;
  entry?: Entry;
};

export function PortfolioPublishDialog({ target, profile, copy, onClose }: {
  target: PortfolioPublishTarget;
  profile: Profile | null;
  copy: PortfolioCopy;
  onClose: () => void;
}) {
  const router = useRouter();
  const locale = useLocale();
  const dialogCopy = useTranslations("dialogs");
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [title, setTitle] = useState(target.entry?.title ?? target.name);
  const [preview, setPreview] = useState(target.entry?.preview ?? "");
  const [publish, setPublish] = useState(target.entry?.published ?? Boolean(profile?.isPublic));
  const [confirmation, setConfirmation] = useState<{ values: Entry; hide: boolean } | null>(null);

  const path = `/api/v1/universes/${target.id}/portfolio`;
  const profileHidden = Boolean(target.entry?.published && profile && !profile.isPublic);
  const locked = !profile || profileHidden;

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  async function persist(values: Entry, hide = false) {
    if (saving.current) return copy.working;
    saving.current = true;
    setPending(true);
    try {
      if (hide) {
        const result = await savePortfolio(path, "DELETE", hiddenEntry, copy);
        if ("error" in result) return result.error;
        notifySuccess(copy.hidden);
        dialog.current?.close();
        router.refresh();
        return;
      }
      const result = await savePortfolio(path, "POST", entryShape, copy, values);
      if ("error" in result) return result.error;
      notifySuccess(copy.saved);
      dialog.current?.close();
      router.refresh();
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || saving.current || confirmation) return;
    const values = { title, preview, published: Boolean(profile?.isPublic && publish) };
    setError("");
    if (values.published !== Boolean(target.entry?.published)) {
      setConfirmation({ values, hide: false });
    } else {
      setError((await persist(values)) ?? "");
    }
  }

  function requestUnpublish() {
    if (!target.entry || saving.current || confirmation) return;
    setError("");
    setConfirmation({ values: target.entry, hide: true });
  }

  return (
    <>
      <WorkspaceDialog
        ref={dialog}
        title={target.entry ? copy.editEntry : copy.createEntry}
        description={target.name}
        busy={pending}
        wide={Boolean(profile)}
        onClose={onClose}
      >
        {!profile ? (
          <div className={styles.section}>
            <p className={styles.cardText}>{copy.profileNotSaved}</p>
            <p className={styles.cardText}>{copy.privacy}</p>
            <div className={dialogStyles.actions}>
              <button className={styles.secondary} type="button" onClick={() => dialog.current?.close()}>
                {dialogCopy("cancel")}
              </button>
              <Link className={styles.primary} href={`/${locale}/studio/portfolio`} onClick={() => dialog.current?.close()}>
                <Icon name="globe" size={15} />{copy.goToPortfolioSettings}
              </Link>
            </div>
          </div>
        ) : (
          <form className={`${styles.form} ${styles.section}`} onSubmit={submit} aria-busy={pending}>
            {profileHidden && <p className={styles.cardText}>{copy.entryProfileHiddenHint}</p>}
            <fieldset className={styles.form} disabled={locked || pending} style={{ border: 0, padding: 0, margin: 0 }}>
              <label>
                <FieldCaption required>{copy.entryTitle}</FieldCaption>
                <input
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={100}
                  name="title"
                  placeholder={copy.entryTitlePlaceholder}
                  required
                />
              </label>
              <label>
                <FieldCaption required>{copy.preview}</FieldCaption>
                <textarea
                  value={preview}
                  onChange={(event) => setPreview(event.target.value)}
                  maxLength={2400}
                  name="preview"
                  placeholder={copy.previewPlaceholder}
                  required
                  rows={4}
                />
              </label>
              <label className={styles.checkRow}>
                <input
                  checked={publish}
                  onChange={(event) => setPublish(event.target.checked)}
                  disabled={!profile.isPublic}
                  name="published"
                  type="checkbox"
                />
                <FieldCaption>{copy.publishThis}</FieldCaption>
              </label>
            </fieldset>
            {!profile.isPublic && !profileHidden && (
              <p className={styles.cardText}>
                {copy.profileMustBePublic}{" "}
                <Link href={`/${locale}/studio/portfolio`} style={{ color: "var(--studio-accent)", textDecoration: "underline" }}>
                  {copy.goToPortfolioSettings}
                </Link>
              </p>
            )}
            {error && <p role="alert" className={dialogStyles.error}>{error}</p>}
            <div className={dialogStyles.actions}>
              {target.entry?.published && (
                <button
                  className={styles.secondary}
                  disabled={pending}
                  onClick={requestUnpublish}
                  type="button"
                >
                  <Icon name="eyeOff" size={14} />{copy.unpublish}
                </button>
              )}
              <button className={styles.secondary} disabled={pending} onClick={() => dialog.current?.close()} type="button">
                {dialogCopy("cancel")}
              </button>
              <button className={styles.primary} disabled={locked || pending} type="submit">
                {pending ? copy.working : copy.saveEntry}
              </button>
            </div>
          </form>
        )}
      </WorkspaceDialog>

      {confirmation && (
        <ConfirmationDialog
          label={confirmation.values.published && !confirmation.hide ? copy.publishEntryTitle : copy.unpublish}
          title={confirmation.values.published && !confirmation.hide ? copy.publishEntryTitle : copy.unpublish}
          message={confirmation.values.published && !confirmation.hide ? copy.publishEntryConfirm : copy.hideEntryConfirm}
          subject={confirmation.values.title}
          destructive={confirmation.hide || !confirmation.values.published}
          onConfirm={() => persist(confirmation.values, confirmation.hide)}
          onClose={() => setConfirmation(null)}
        />
      )}
    </>
  );
}
