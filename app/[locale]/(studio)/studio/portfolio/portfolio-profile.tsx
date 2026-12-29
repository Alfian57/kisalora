"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { UserAvatar } from "@/app/user-avatar";
import dialogStyles from "@/app/dialog.module.css";
import styles from "@/app/workspace.module.css";
import type { Locale } from "@/i18n/routing";
import { ShareToolkit } from "../../../(marketing)/creators/[slug]/share-toolkit";
import { profileShape, savePortfolio, type PortfolioCopy, type Profile } from "./portfolio-data";
import layout from "./portfolio.module.css";

export function PortfolioProfileForm({ profile, copy, locale, publishedCount = 0, totalViews = 0, onSaved }: {
  profile: (Profile & { avatarUrl?: string | null }) | null;
  copy: PortfolioCopy;
  locale: Locale;
  publishedCount?: number;
  totalViews?: number;
  onSaved: (profile: Profile & { avatarUrl?: string | null }) => void;
}) {
  const saving = useRef(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [draft, setDraft] = useState<Profile>(() => profile ?? { slug: "", displayName: "", bio: "", isPublic: false });
  const [pending, setPending] = useState(false);
  const [confirmation, setConfirmation] = useState<Profile | null>(null);
  const [error, setError] = useState("");
  const dialogCopy = useTranslations("dialogs");
  const pt = useTranslations("portfolio");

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
      setDialogOpen(false);
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  function openDialog() {
    setDraft(profile ?? { slug: "", displayName: "", bio: "", isPublic: false });
    setError("");
    setDialogOpen(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || confirmation) return;
    setError("");
    if (draft.isPublic !== Boolean(profile?.isPublic)) setConfirmation(draft);
    else setError(await save(draft) ?? "");
  }

  const publicHref = profile ? `/${locale}/creators/${profile.slug}` : "";
  const statusLabel = profile?.isPublic ? copy.profilePublicStatus : copy.profilePrivateStatus;

  return (
    <>
      <div className={layout.profileLayout} data-empty={!profile || undefined}>
        <div className={layout.profileIdentity}>
          {profile ? (
            <UserAvatar name={profile.displayName} avatarUrl={profile.avatarUrl} size={64} />
          ) : (
            <Icon name="globe" size={28} className={layout.profileEmptyIcon} />
          )}

          <div className={layout.profileCopy}>
            {profile ? (
              <>
                <div className={layout.profileTopRow}>
                  <h2 className={layout.profileDisplayName} id="portfolio-profile">{profile.displayName}</h2>
                  <Tooltip content={statusLabel} side="top">
                    <span
                      aria-label={statusLabel}
                      className={layout.profileStatusIcon}
                      data-public={profile.isPublic}
                      role="img"
                      tabIndex={0}
                    >
                      <Icon name={profile.isPublic ? "globe" : "lock"} size={15} />
                    </span>
                  </Tooltip>
                </div>

                <div className={layout.profileMetaRow}>
                  <span className={layout.profileStatusText} data-public={profile.isPublic}>
                    {statusLabel}
                  </span>
                  <span className={layout.metaSep} aria-hidden="true">·</span>
                  {profile.isPublic ? (
                    <Link className={layout.profileSlugLink} href={publicHref}>
                      /creators/{profile.slug}
                    </Link>
                  ) : (
                    <span className={layout.profileSlug}>/creators/{profile.slug}</span>
                  )}
                  <span className={layout.metaSep} aria-hidden="true">·</span>
                  <span className={layout.profileStat}>
                    {pt("publishedProjectsCount", { count: publishedCount })}
                  </span>
                  {totalViews > 0 && (
                    <>
                      <span className={layout.metaSep} aria-hidden="true">·</span>
                      <span className={layout.profileStat}>
                        {pt("viewsCount", { count: totalViews })}
                      </span>
                    </>
                  )}
                </div>

                {profile.bio && <p className={layout.profileBio}>{profile.bio}</p>}
              </>
            ) : (
              <>
                <div className={layout.profileTopRow}>
                  <h2 className={layout.profileDisplayName} id="portfolio-profile">{copy.profileTitle}</h2>
                  <Tooltip content={copy.profilePrivateStatus} side="top">
                    <span
                      aria-label={copy.profilePrivateStatus}
                      className={layout.profileStatusIcon}
                      data-public={false}
                      role="img"
                      tabIndex={0}
                    >
                      <Icon name="lock" size={15} />
                    </span>
                  </Tooltip>
                </div>
                <p className={layout.profileBio}>{copy.profileNotSaved}</p>
              </>
            )}
          </div>
        </div>

        <div className={layout.profileActions}>
          {profile?.isPublic && (
            <>
              <ShareToolkit
                url={publicHref}
                title={`${profile.displayName} · Kisalora`}
                copyLabel={copy.copyShareLink}
                copiedLabel={copy.shareLinkCopied}
                shareLabel={copy.shareProject}
              />
              <Tooltip content={copy.openPublic} side="top">
                <Link
                  aria-label={copy.openPublic}
                  className={layout.iconBtn}
                  href={publicHref}
                >
                  <Icon name="eye" size={16} />
                </Link>
              </Tooltip>
            </>
          )}
          <Tooltip content={copy.editAvatar} side="top">
            <Link
              aria-label={copy.editAvatar}
              className={layout.iconBtn}
              href={`/${locale}/studio/settings`}
            >
              <Icon name="user" size={15} />
            </Link>
          </Tooltip>
          {profile ? (
            <Tooltip content={copy.editProfile} side="top">
              <button
                aria-haspopup="dialog"
                aria-label={copy.editProfile}
                className={layout.iconBtn}
                type="button"
                onClick={openDialog}
              >
                <Icon name="edit" size={15} />
              </button>
            </Tooltip>
          ) : (
            <button
              aria-haspopup="dialog"
              className={styles.primary}
              type="button"
              onClick={openDialog}
            >
              <Icon name="plus" size={15} />
              {copy.createProfile}
            </button>
          )}
        </div>
      </div>

      <StudioActionDialog
        open={dialogOpen}
        wide
        title={profile ? copy.editProfile : copy.createProfile}
        description={copy.privacy}
        busy={pending}
        onClose={() => setDialogOpen(false)}
      >
        <form className={`${styles.form} ${styles.section}`} onSubmit={submit} aria-busy={pending}>
          <div className={dialogStyles.cols2}>
            <label>
              <FieldCaption required>{copy.slug}</FieldCaption>
              <span className={layout.slugField}>
                <span className={layout.slugPrefix} aria-hidden="true">/creators/</span>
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
              </span>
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
          <label className={dialogStyles.check}>
            <input
              checked={draft.isPublic}
              onChange={(event) => setDraft({ ...draft, isPublic: event.target.checked })}
              disabled={pending}
              name="isPublic"
              type="checkbox"
            />
            <span>{copy.makePublic}</span>
          </label>
          {error && <p className={styles.error} role="alert">{error}</p>}
          <div className={dialogStyles.actions}>
            <button className={styles.secondary} disabled={pending} onClick={() => setDialogOpen(false)} type="button">
              {dialogCopy("cancel")}
            </button>
            <button className={styles.primary} disabled={pending} type="submit">
              {pending ? copy.working : copy.save}
            </button>
          </div>
        </form>
      </StudioActionDialog>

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
