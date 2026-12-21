"use client";

import { useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import styles from "@/app/workspace.module.css";
import { entryShape, savePortfolio, type Entry, type PortfolioCopy, type Profile } from "./portfolio-data";
import layout from "./portfolio.module.css";

const hiddenEntry = z.object({ published: z.literal(false) });

export function PortfolioEntryForm({ entry: initialEntry, universeId, universeName, profile, copy }: {
  entry?: Entry;
  universeId: string;
  universeName: string;
  profile: Profile | null;
  copy: PortfolioCopy;
}) {
  const saving = useRef(false);
  const [entry, setEntry] = useState(initialEntry);
  const [pending, setPending] = useState(false);
  const [confirmation, setConfirmation] = useState<{ values: Entry; hide: boolean } | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [title, setTitle] = useState(initialEntry?.title ?? "");
  const [preview, setPreview] = useState(initialEntry?.preview ?? "");
  const [publish, setPublish] = useState(initialEntry?.published ?? false);
  const path = `/api/v1/universes/${universeId}/portfolio`;
  const profileHidden = Boolean(entry?.published && profile && !profile.isPublic);
  const publicNow = Boolean(entry?.published && profile?.isPublic);

  async function save(values: Entry, hide = false) {
    if (saving.current) return copy.working;
    saving.current = true;
    setPending(true);
    try {
      if (hide) {
        const result = await savePortfolio(path, "DELETE", hiddenEntry, copy);
        if ("error" in result) return result.error;
        setEntry({ ...values, published: false });
        setPublish(false);
        setStatus(copy.hidden);
        return;
      }
      const result = await savePortfolio(path, "POST", entryShape, copy, values);
      if ("error" in result) return result.error;
      setEntry(result.data);
      setTitle(result.data.title);
      setPreview(result.data.preview);
      setPublish(result.data.published);
      setStatus(copy.saved);
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile || profileHidden || saving.current || confirmation) return;
    const values = { title, preview, published: profile.isPublic && publish };
    setStatus("");
    setError("");
    if (values.published !== Boolean(entry?.published)) setConfirmation({ values, hide: false });
    else setError(await save(values) ?? "");
  }

  function hide() {
    if (!entry || saving.current || confirmation) return;
    setStatus("");
    setError("");
    setConfirmation({ values: entry, hide: true });
  }

  return <article className={styles.panel}>
    <header className={layout.header}>
      <h3 className={styles.cardTitle}>{universeName}</h3>
      <span className={layout.badge} data-public={publicNow}>
        {profileHidden ? copy.entryProfileHiddenStatus : publicNow ? copy.entryPublicStatus : copy.entryDraftStatus}
      </span>
    </header>
    {profileHidden && <p className={styles.cardText}>{copy.entryProfileHiddenHint}</p>}
    <form className={styles.form} onSubmit={submit} aria-busy={pending}>
      <fieldset className={styles.form} disabled={!profile || profileHidden || pending}>
        <label><FieldCaption required>{copy.entryTitle}</FieldCaption>
          <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={100} name="title" placeholder={copy.entryTitlePlaceholder} required />
        </label>
        <label><FieldCaption required>{copy.preview}</FieldCaption>
          <textarea value={preview} onChange={(event) => setPreview(event.target.value)} maxLength={2400} name="preview" placeholder={copy.previewPlaceholder} required rows={4} />
        </label>
        <label className={styles.checkRow}>
          <input checked={publish} onChange={(event) => setPublish(event.target.checked)} disabled={!profile?.isPublic}
            name="published" type="checkbox" /><FieldCaption>{copy.publishThis}</FieldCaption>
        </label>
      </fieldset>
      {profile && !profile.isPublic && !profileHidden && <p className={styles.cardText}>{copy.profileMustBePublic}</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {status && <p role="status">{status}</p>}
      <div className={layout.actions}>
        {entry?.published && <button className={styles.secondary} aria-haspopup="dialog" disabled={pending} onClick={hide}
          type="button">{copy.unpublish}</button>}
        <button className={styles.primary} disabled={!profile || profileHidden || pending} type="submit">
          {pending ? copy.working : copy.saveEntry}
        </button>
      </div>
    </form>
    {confirmation && <ConfirmationDialog label={confirmation.values.published && !confirmation.hide ? copy.publishEntryTitle : copy.unpublish}
      title={confirmation.values.published && !confirmation.hide ? copy.publishEntryTitle : copy.unpublish}
      message={confirmation.values.published && !confirmation.hide ? copy.publishEntryConfirm : copy.hideEntryConfirm}
      subject={confirmation.values.title} destructive={confirmation.hide || !confirmation.values.published}
      onConfirm={() => save(confirmation.values, confirmation.hide)} onClose={() => setConfirmation(null)} />}
  </article>;
}
