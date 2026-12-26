"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { UserAvatar } from "@/app/user-avatar";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import styles from "@/app/workspace.module.css";
import type { Locale } from "@/i18n/routing";
import { profileShape, savePortfolio, type PortfolioCopy, type Profile } from "./portfolio-data";
import layout from "./portfolio.module.css";

export function PortfolioProfileForm({ profile, copy, locale, onSaved }: {
  profile: (Profile & { avatarUrl?: string | null }) | null;
  copy: PortfolioCopy;
  locale: Locale;
  onSaved: (profile: Profile & { avatarUrl?: string | null }) => void;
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
      const { slug, displayName, bio, isPublic } = values;
      const result = await savePortfolio("/api/v1/portfolio/profile", "PATCH", profileShape, copy, {
        slug, displayName, bio, isPublic,
      });
      if ("error" in result) {
        return profile?.isPublic ? `${result.error} ${copy.profileStillPublic}` : result.error;
      }
      onSaved({ ...result.data, avatarUrl: result.data.avatarUrl !== undefined ? result.data.avatarUrl : profile?.avatarUrl });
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

  return (
    <>
      <div className={layout.profileLayout}>
        <div className={layout.profileIdentity}>
          <div className={layout.profileHeaderRow}>
            <div className={layout.profileAvatar} data-public={Boolean(profile?.isPublic)} aria-hidden="true">
              {profile ? <UserAvatar name={profile.displayName} avatarUrl={profile.avatarUrl} size={44} /> : <Icon name="globe" size={20} />}
            </div>
            <div className={layout.profileTopRow}>
              <h2 className={layout.profileTitle} id="portfolio-profile">{copy.profileTitle}</h2>
              <span className={layout.badge} data-public={Boolean(profile?.isPublic)}>
                <Icon name={profile?.isPublic ? "globe" : "lock"} size={12} />
                {profile?.isPublic ? copy.profilePublicStatus : copy.profilePrivateStatus}
              </span>
            </div>
          </div>

          <div className={layout.profileCopy}>
            {profile ? (
              <>
                <div className={layout.profileNameRow}>
                  <strong className={layout.profileDisplayName}>{profile.displayName}</strong>
                  <span className={layout.slugPill}>/creators/{profile.slug}</span>
                </div>
                {profile.bio && <p className={layout.profileBio}>{profile.bio}</p>}
              </>
            ) : (
              <p className={layout.profileBio}>{copy.privacy}</p>
            )}
          </div>
        </div>

        <div className={layout.profileActions}>
          {profile?.isPublic && (
            <Tooltip content={copy.openPublic} side="top">
              <Link
                aria-label={copy.openPublic}
                className={layout.iconBtn}
                href={`/${locale}/creators/${profile.slug}`}
              >
                <Icon name="link" size={16} />
              </Link>
            </Tooltip>
          )}
          <Tooltip content={copy.editAvatar} side="top">
            <Link
              aria-label={copy.editAvatar}
              className={layout.iconBtn}
              href={`/${locale}/studio/settings`}
            >
              <Icon name="user" size={16} />
            </Link>
          </Tooltip>
          <Tooltip content={profile ? copy.editProfile : copy.createProfile} side="top">
            <button
              aria-haspopup="dialog"
              aria-label={profile ? copy.editProfile : copy.createProfile}
              className={profile ? layout.iconBtn : `${layout.iconBtn} ${layout.iconBtnPrimary}`}
              type="button"
              onClick={open}
            >
              <Icon name={profile ? "edit" : "plus"} size={16} />
            </button>
          </Tooltip>
        </div>
      </div>

      <WorkspaceDialog ref={dialog} wide title={profile ? copy.editProfile : copy.createProfile} description={copy.privacy} busy={pending}>
        <form className={`${styles.form} ${styles.section}`} onSubmit={submit} aria-busy={pending}>
          <div className={dialogStyles.cols2}>
            <label>
              <FieldCaption required>{copy.slug}</FieldCaption>
              <input
                autoComplete="off"
                value={draft.slug}
                onChange={(event) => setDraft({ ...draft, slug: event.target.value })}
                disabled={pending}
                maxLength={48}
                name="slug"
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                placeholder={copy.slugPlaceholder}
                required
              />
            </label>
            <label>
              <FieldCaption required>{copy.displayName}</FieldCaption>
              <input
                value={draft.displayName}
                onChange={(event) => setDraft({ ...draft, displayName: event.target.value })}
                disabled={pending}
                maxLength={80}
                name="displayName"
                placeholder={copy.displayNamePlaceholder}
                required
              />
            </label>
          </div>
          <label>
            <FieldCaption>{copy.bio}</FieldCaption>
            <textarea
              value={draft.bio}
              onChange={(event) => setDraft({ ...draft, bio: event.target.value })}
              disabled={pending}
              maxLength={500}
              name="bio"
              placeholder={copy.bioPlaceholder}
              rows={3}
            />
          </label>
          <label className={styles.checkRow}>
            <input
              checked={draft.isPublic}
              onChange={(event) => setDraft({ ...draft, isPublic: event.target.checked })}
              disabled={pending}
              name="isPublic"
              type="checkbox"
            />
            <FieldCaption>{copy.makePublic}</FieldCaption>
          </label>
          {error && <p className={styles.error} role="alert">{error}</p>}
          <div className={dialogStyles.actions}>
            <button className={styles.secondary} disabled={pending} onClick={() => dialog.current?.close()} type="button">
              {dialogCopy("cancel")}
            </button>
            <button className={styles.primary} disabled={pending} type="submit">
              {pending ? copy.working : copy.save}
            </button>
          </div>
        </form>
      </WorkspaceDialog>

      {confirmation && (
        <ConfirmationDialog
          label={confirmation.isPublic ? copy.publishProfileTitle : copy.hideProfileTitle}
          title={confirmation.isPublic ? copy.publishProfileTitle : copy.hideProfileTitle}
          message={confirmation.isPublic ? copy.publishProfileConfirm : copy.hideProfileConfirm}
          subject={confirmation.displayName}
          destructive={!confirmation.isPublic}
          onConfirm={() => save(confirmation)}
          onClose={() => setConfirmation(null)}
        />
      )}
    </>
  );
}
