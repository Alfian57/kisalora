"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import dialogStyles from "@/app/dialog.module.css";
import { useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import type messages from "@/messages/en.json";
import { ConfirmationButton } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { useClientPagination } from "@/app/use-client-pagination";
import { UserAvatar } from "@/app/user-avatar";
import styles from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { requestError } from "../../studio-actions";
import css from "./collaboration/collaboration.module.css";

type Member = { userId: string; name: string; avatarUrl?: string | null; role: "editor" | "reviewer"; joinedAt: string };
type Invitation = { id: string; email: string; role: "editor" | "reviewer"; expiresAt: string; createdAt: string };
type CollaborationCopy = typeof messages.collaboration;
const invitationResponse = z.object({ data: z.object({ id: z.uuid(), invitePath: z.string().regex(/^\/(en|id)\/invitations\/[A-Za-z0-9_-]+$/) }) });
const acceptanceResponse = z.object({ data: z.object({ universeId: z.uuid() }) });

function formatShortDate(locale: string, iso: string) {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function CollaborationControls({
  universeId,
  projectName,
  locale,
  owner,
  members,
  invitations,
  copy,
  archived,
}: {
  universeId: string;
  projectName: string;
  locale: string;
  owner?: { name: string; initial: string; label: string; avatarUrl?: string | null };
  members: Member[];
  invitations: Invitation[];
  copy: CollaborationCopy;
  archived: boolean;
}) {
  const router = useRouter();
  const inviting = useRef(false);
  const t = useTranslations("dialogs");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [inviteLink, setInviteLink] = useState<{ path: string; id: string } | null>(null);
  const [error, setError] = useState("");
  const pagedMembers = useClientPagination(members, 12, "page");
  const pagedInvitations = useClientPagination(invitations, 12, "invitePage");

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inviting.current || archived) return;
    inviting.current = true;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/universes/${universeId}/collaborators`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-kisalora-locale": locale },
        body: JSON.stringify({ email: form.get("email"), role: form.get("role") }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        setError(code === "ALREADY_MEMBER" ? copy.alreadyMember : code === "INVITATION_EXISTS" ? copy.invitationExists : copy.failed);
        return;
      }
      const { data } = invitationResponse.parse(await response.json());
      setInviteLink({ path: new URL(data.invitePath, window.location.origin).toString(), id: data.id });
      notifySuccess(copy.inviteCreated);
      formElement.reset();
      setInviteOpen(false);
      router.refresh();
    } catch {
      setError(copy.failed);
    } finally {
      inviting.current = false;
      setBusy(false);
    }
  }

  async function updateMemberRole(memberId: string, role: "editor" | "reviewer") {
    if (archived || busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/universes/${universeId}/collaborators/${memberId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      if (!response.ok) {
        notifyError(copy.failed);
        return;
      }
      notifySuccess(copy.saved);
      router.refresh();
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  async function remove(path: string, invitationId?: string) {
    try {
      const response = await fetch(path, { method: "DELETE" });
      if (!response.ok) return copy.failed;
      if (invitationId) setInviteLink((current) => (current?.id === invitationId ? null : current));
      notifySuccess(copy.saved);
      router.refresh();
    } catch {
      return copy.failed;
    }
  }

  async function copyInvitation(path: string) {
    try {
      await navigator.clipboard.writeText(path);
      notifySuccess(copy.copied);
    } catch {
      notifyError(copy.failed);
    }
  }

  return (
    <>
      <header className={css.hero}>
        <div className={css.heroInfo}>
          <h1><Icon name="users" size={21} />{copy.title} · {projectName}</h1>
          <p>{locale === "id" ? "Kelola akses anggota dan undangan proyek." : "Manage project members and invitations."}</p>
        </div>
        {!archived && <button type="button" className={styles.primary} aria-haspopup="dialog" onClick={() => { setError(""); setInviteOpen(true); }}>
          <Icon name="plus" size={15} />{copy.invite}
        </button>}
      </header>
      {!archived && (
        <StudioActionDialog open={inviteOpen} onClose={() => setInviteOpen(false)} busy={busy} wide title={copy.invite} description={copy.description}>
          {inviteOpen && <form className={`${styles.form} ${styles.section}`} onSubmit={invite}>
            <div className={dialogStyles.cols2}>
              <label>
                <FieldCaption required>{copy.email}</FieldCaption>
                <input autoComplete="email" maxLength={320} name="email" placeholder={copy.emailPlaceholder} required type="email" disabled={busy} />
              </label>
              <label>
                <FieldCaption required>{copy.role}</FieldCaption>
                <select defaultValue="editor" name="role" required disabled={busy}>
                  <option value="editor">{copy.editor}</option>
                  <option value="reviewer">{copy.reviewer}</option>
                </select>
              </label>
            </div>
            {error && <p role="alert" className={dialogStyles.error}>{error}</p>}
            <div className={dialogStyles.actions}>
              <button type="button" className={styles.secondary} disabled={busy} onClick={() => setInviteOpen(false)}>{t("cancel")}</button>
              <button className={styles.primary} disabled={busy} type="submit"><Icon name="link" size={15} />{busy ? t("working") : copy.invite}</button>
            </div>
          </form>}
        </StudioActionDialog>
      )}

      {inviteLink && (
        <div className={css.inviteLinkBanner} role="status">
          <FieldCaption informational>{copy.inviteLink}</FieldCaption>
          <div className={css.inviteLinkRow}>
            <input readOnly value={inviteLink.path} placeholder={copy.inviteLink} aria-label={copy.inviteLink} />
            <button className={styles.secondary} onClick={() => void copyInvitation(inviteLink.path)} type="button">
              <Icon name="copy" size={14} />{copy.copyLink}
            </button>
          </div>
        </div>
      )}

      <section className={css.card}>
        <div className={css.cardHead}>
          <h2><Icon name="users" size={17} />{copy.members} <span className={css.count}>{(owner ? 1 : 0) + members.length}</span></h2>
        </div>
        <ul className={css.memberList}>
          {owner && (
            <li className={css.memberRow}>
              <div className={css.memberIdentity}>
                <UserAvatar name={owner.name} avatarUrl={owner.avatarUrl ?? null} size={36} className={`${css.avatar} ${css.avatarOwner}`} />
                <div className={css.memberText}>
                  <strong>{owner.name}</strong>
                </div>
              </div>
              <span className={`${css.roleText} ${css.roleOwner}`}>{owner.label}</span>
            </li>
          )}
          {pagedMembers.items.map((member) => {
            return (
              <li className={css.memberRow} key={member.userId}>
                <div className={css.memberIdentity}>
                  <UserAvatar name={member.name} avatarUrl={member.avatarUrl ?? null} size={36} className={css.avatar} />
                  <div className={css.memberText}>
                    <strong>{member.name}</strong>
                    <small>{formatShortDate(locale, member.joinedAt)}</small>
                  </div>
                </div>
                <div className={css.memberActions}>
                  {archived ? (
                    <span className={`${css.roleText} ${member.role === "editor" ? css.roleEditor : ""}`}>
                      {member.role === "editor" ? copy.editor : copy.reviewer}
                    </span>
                  ) : (
                    <select
                      aria-label={`${copy.role}: ${member.name}`}
                      value={member.role}
                      disabled={busy}
                      onChange={(e) => void updateMemberRole(member.userId, e.target.value as "editor" | "reviewer")}
                    >
                      <option value="editor">{copy.editor}</option>
                      <option value="reviewer">{copy.reviewer}</option>
                    </select>
                  )}
                  <ConfirmationButton
                    className={styles.secondary}
                    label={copy.remove}
                    message={copy.removeConfirm}
                    subject={member.name}
                    destructive
                    onConfirm={() => remove(`/api/v1/universes/${universeId}/collaborators/${member.userId}`)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
        <StudioPagination
          local
          paramName="page"
          page={pagedMembers.pagination.page}
          totalPages={pagedMembers.pagination.totalPages}
          total={pagedMembers.pagination.total}
          pageSize={pagedMembers.pagination.pageSize}
          itemCount={pagedMembers.items.length}
        />
        {!members.length && <StudioHubEmpty embedded headingLevel={3} icon="users" title={copy.members} description={copy.noMembers} />}
      </section>

      <section className={css.card}>
        <div className={css.cardHead}>
          <h2><Icon name="clock" size={17} />{copy.pending} <span className={css.count}>{invitations.length}</span></h2>
        </div>
        {invitations.length ? (
          <>
            <ul className={css.memberList}>
              {pagedInvitations.items.map((item) => (
                <li className={css.memberRow} key={item.id}>
                  <div className={css.memberIdentity}>
                    <Icon name="link" size={18} className={css.plainIcon} />
                    <div className={css.memberText}>
                      <strong>{item.email}</strong>
                      <small>{formatShortDate(locale, item.expiresAt)}</small>
                    </div>
                  </div>
                  <div className={css.memberActions}>
                    <span className={`${css.roleText} ${item.role === "editor" ? css.roleEditor : ""}`}>
                      {item.role === "editor" ? copy.editor : copy.reviewer}
                    </span>
                    <ConfirmationButton
                      className={styles.secondary}
                      label={copy.revoke}
                      message={copy.revokeConfirm}
                      subject={item.email}
                      destructive
                      onConfirm={() => remove(`/api/v1/universes/${universeId}/collaborators/invitations/${item.id}`, item.id)}
                    />
                  </div>
                </li>
              ))}
            </ul>
            <StudioPagination
              local
              paramName="invitePage"
              page={pagedInvitations.pagination.page}
              totalPages={pagedInvitations.pagination.totalPages}
              total={pagedInvitations.pagination.total}
              pageSize={pagedInvitations.pagination.pageSize}
              itemCount={pagedInvitations.items.length}
            />
          </>
        ) : (
          <StudioHubEmpty embedded headingLevel={3} icon="clock" title={copy.pending} description={copy.noPending} />
        )}
      </section>
    </>
  );
}

export function InvitationAcceptance({ token, locale, signedIn, copy }: {
  token: string; locale: string; signedIn: boolean; copy: Record<string, string>;
}) {
  const router = useRouter();
  const receiving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function accept() {
    if (receiving.current) return;
    receiving.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/invitations/accept", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
      });
      if (!response.ok) throw new Error("accept");
      const { data } = acceptanceResponse.parse(await response.json());
      router.push(`/${locale}/studio/universes/${data.universeId}`);
      router.refresh();
    } catch {
      setError(copy.invalidInvite);
    } finally {
      receiving.current = false;
      setBusy(false);
    }
  }

  return <div className={styles.stack}>
    <p className={styles.cardText}>{signedIn ? copy.acceptHint : copy.signInHint}</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {signedIn ? <button className={styles.primary} disabled={busy} onClick={() => void accept()} type="button">{busy ? copy.working : copy.accept}</button>
      : <a className={styles.primary} href={`/${locale}/sign-in?callbackURL=${encodeURIComponent(`/${locale}/invitations/${token}`)}`}>{copy.signIn}</a>}
  </div>;
}
