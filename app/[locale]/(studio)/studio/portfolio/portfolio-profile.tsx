"use client";

import { useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import styles from "@/app/workspace.module.css";
import { profileShape, savePortfolio, type PortfolioCopy, type Profile } from "./portfolio-data";

export function PortfolioProfileForm({ profile, copy, onSaved }: {
  profile: Profile | null;
  copy: PortfolioCopy;
  onSaved: (profile: Profile) => void;
}) {
  const saving = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<Profile>(() => profile ?? { slug: "", displayName: "", bio: "", isPublic: false });
  const [pending, setPending] = useState(false);
  const [confirmation, setConfirmation] = useState<Profile | null>(null);
  const [error, setError] = useState("");
  const dialogCopy = useTranslations("dialogs");

  async function save(values: Profile) {
    if (saving.current) return copy.working;
    saving.current = true;
    setPending(true);
    try {
      const result = await savePortfolio("/api/v1/portfolio/profile", "PATCH", profileShape, copy, values);
      if ("error" in result) return result.error;
      onSaved(result.data);
      setDraft(result.data);
      dialog.current?.close();
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  function open() {
    setDraft(profile ?? { slug: "", displayName: "", bio: "", isPublic: false });
    setError("");
    dialog.current?.showModal();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || confirmation) return;
    setError("");
    if (draft.isPublic !== Boolean(profile?.isPublic)) setConfirmation(draft);
    else setError(await save(draft) ?? "");
  }

  return <>
    {profile && <p className={styles.cardText}><strong>{profile.displayName}</strong> · /creators/{profile.slug}</p>}
    {profile?.bio && <p className={styles.cardText}>{profile.bio}</p>}
    <button aria-haspopup="dialog" className={styles.secondary} type="button" onClick={open}>
      {profile ? copy.editProfile : copy.createProfile}
    </button>
    <WorkspaceDialog ref={dialog} title={profile ? copy.editProfile : copy.createProfile} description={copy.privacy} busy={pending}>
      <form className={`${styles.form} ${styles.section}`} onSubmit={submit} aria-busy={pending}>
        <label><FieldCaption required>{copy.slug}</FieldCaption>
          <input autoComplete="off" value={draft.slug} onChange={(event) => setDraft({ ...draft, slug: event.target.value })}
            disabled={pending} maxLength={48} name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder={copy.slugPlaceholder} required />
        </label>
        <label><FieldCaption required>{copy.displayName}</FieldCaption>
          <input value={draft.displayName} onChange={(event) => setDraft({ ...draft, displayName: event.target.value })}
            disabled={pending} maxLength={80} name="displayName" placeholder={copy.displayNamePlaceholder} required />
        </label>
        <label><FieldCaption>{copy.bio}</FieldCaption>
          <textarea value={draft.bio} onChange={(event) => setDraft({ ...draft, bio: event.target.value })}
            disabled={pending} maxLength={500} name="bio" placeholder={copy.bioPlaceholder} rows={3} />
        </label>
        <label className={styles.checkRow}>
          <input checked={draft.isPublic} onChange={(event) => setDraft({ ...draft, isPublic: event.target.checked })}
            disabled={pending} name="isPublic" type="checkbox" /><FieldCaption>{copy.makePublic}</FieldCaption>
        </label>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={dialogStyles.actions}>
          <button className={styles.secondary} disabled={pending} onClick={() => dialog.current?.close()} type="button">
            {dialogCopy("cancel")}
          </button>
          <button className={styles.primary} disabled={pending} type="submit">{pending ? copy.working : copy.save}</button>
        </div>
      </form>
    </WorkspaceDialog>
    {confirmation && <ConfirmationDialog label={confirmation.isPublic ? copy.publishProfileTitle : copy.hideProfileTitle}
      title={confirmation.isPublic ? copy.publishProfileTitle : copy.hideProfileTitle}
      message={confirmation.isPublic ? copy.publishProfileConfirm : copy.hideProfileConfirm}
      subject={confirmation.displayName} destructive={!confirmation.isPublic}
      onConfirm={() => save(confirmation)} onClose={() => setConfirmation(null)} />}
  </>;
}
