"use client";

import { useRef, useState, type FormEvent } from "react";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import styles from "@/app/workspace.module.css";
import { profileShape, savePortfolio, type PortfolioCopy, type Profile } from "./portfolio-data";

export function PortfolioProfileForm({ profile, copy, onSaved }: {
  profile: Profile | null;
  copy: PortfolioCopy;
  onSaved: (profile: Profile) => void;
}) {
  const saving = useRef(false);
  const [draft, setDraft] = useState<Profile>(() => profile ?? { slug: "", displayName: "", bio: "", isPublic: false });
  const [pending, setPending] = useState(false);
  const [confirmation, setConfirmation] = useState<Profile | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function save(values: Profile) {
    if (saving.current) return copy.working;
    saving.current = true;
    setPending(true);
    try {
      const result = await savePortfolio("/api/v1/portfolio/profile", "PATCH", profileShape, copy, values);
      if ("error" in result) return result.error;
      onSaved(result.data);
      setDraft(result.data);
      setStatus(copy.saved);
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || confirmation) return;
    setStatus("");
    setError("");
    if (draft.isPublic !== Boolean(profile?.isPublic)) setConfirmation(draft);
    else setError(await save(draft) ?? "");
  }

  return <>
    <form className={styles.form} onSubmit={submit} aria-busy={pending}>
      <label><FieldCaption required>{copy.slug}</FieldCaption>
        <input autoComplete="off" value={draft.slug} onChange={(event) => setDraft({ ...draft, slug: event.target.value })} disabled={pending} maxLength={48} name="slug"
          pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder={copy.slugPlaceholder} required />
      </label>
      <label><FieldCaption required>{copy.displayName}</FieldCaption>
        <input value={draft.displayName} onChange={(event) => setDraft({ ...draft, displayName: event.target.value })} disabled={pending} maxLength={80} name="displayName" placeholder={copy.displayNamePlaceholder} required />
      </label>
      <label><FieldCaption>{copy.bio}</FieldCaption>
        <textarea value={draft.bio} onChange={(event) => setDraft({ ...draft, bio: event.target.value })} disabled={pending} maxLength={500} name="bio" placeholder={copy.bioPlaceholder} rows={3} />
      </label>
      <label className={styles.checkRow}>
        <input checked={draft.isPublic} onChange={(event) => setDraft({ ...draft, isPublic: event.target.checked })} disabled={pending} name="isPublic" type="checkbox" /><FieldCaption>{copy.makePublic}</FieldCaption>
      </label>
      <p className={styles.cardText}>{copy.privacy}</p>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      <button className={styles.primary} disabled={pending} type="submit">{pending ? copy.working : copy.save}</button>
    </form>
    {confirmation && <ConfirmationDialog label={confirmation.isPublic ? copy.publishProfileTitle : copy.hideProfileTitle}
      title={confirmation.isPublic ? copy.publishProfileTitle : copy.hideProfileTitle}
      message={confirmation.isPublic ? copy.publishProfileConfirm : copy.hideProfileConfirm}
      subject={confirmation.displayName} destructive={!confirmation.isPublic}
      onConfirm={() => save(confirmation)} onClose={() => setConfirmation(null)} />}
  </>;
}
