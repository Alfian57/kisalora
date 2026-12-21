"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import type messages from "@/messages/en.json";
import { ConfirmationButton } from "@/app/confirmation-button";
import { requestError } from "../../studio-actions";
import { FieldCaption } from "@/app/form-fields";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import styles from "@/app/workspace.module.css";

type Member = { userId: string; name: string; role: "editor" | "reviewer"; joinedAt: string };
type Invitation = { id: string; email: string; role: "editor" | "reviewer"; expiresAt: string; createdAt: string };
type CollaborationCopy = typeof messages.collaboration;
const invitationResponse = z.object({ data: z.object({ id: z.uuid(), invitePath: z.string().regex(/^\/(en|id)\/invitations\/[A-Za-z0-9_-]+$/) }) });
const acceptanceResponse = z.object({ data: z.object({ universeId: z.uuid() }) });

export function CollaborationControls({ universeId, locale, members, invitations, copy, archived }: {
  universeId: string; locale: string; members: Member[]; invitations: Invitation[]; copy: CollaborationCopy; archived: boolean;
}) {
  const router = useRouter();
  const inviting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [inviteLink, setInviteLink] = useState<{ path: string; id: string } | null>(null);
  const [error, setError] = useState("");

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
        method: "POST", headers: { "Content-Type": "application/json", "x-kisalora-locale": locale },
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
      router.refresh();
    } catch {
      setError(copy.failed);
    } finally {
      inviting.current = false;
      setBusy(false);
    }
  }

  async function remove(path: string, invitationId?: string) {
    try {
      const response = await fetch(path, { method: "DELETE" });
      if (!response.ok) return copy.failed;
      if (invitationId) setInviteLink((current) => current?.id === invitationId ? null : current);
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

  return <div className={styles.stack}>
    {!archived && <form className={styles.form} onSubmit={invite}>
      <label><FieldCaption required>{copy.email}</FieldCaption><input autoComplete="email" maxLength={320} name="email" placeholder={copy.emailPlaceholder} required type="email" /></label>
      <label><FieldCaption required>{copy.role}</FieldCaption><select defaultValue="editor" name="role" required>
        <option value="editor">{copy.editor}</option><option value="reviewer">{copy.reviewer}</option>
      </select></label>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <button className={styles.primary} disabled={busy} type="submit">{busy ? copy.working : copy.invite}</button>
    </form>}
    {inviteLink && <div className={styles.panel}>
      <label><FieldCaption informational>{copy.inviteLink}</FieldCaption><input readOnly value={inviteLink.path} /></label>
      <button className={styles.secondary} onClick={() => void copyInvitation(inviteLink.path)} type="button">{copy.copyLink}</button>
    </div>}
    <section>
      <h2 className={styles.cardTitle}>{copy.members}</h2>
      {members.length ? <ul className={styles.stack}>{members.map((member) => <li className={styles.actions} key={member.userId}>
        <span>{member.name} · {member.role === "editor" ? copy.editor : copy.reviewer}</span>
        <ConfirmationButton className={styles.secondary} label={copy.remove} message={copy.removeConfirm} subject={member.name}
          destructive onConfirm={() => remove(`/api/v1/universes/${universeId}/collaborators/${member.userId}`)} />
      </li>)}</ul> : <p className={styles.cardText}>{copy.noMembers}</p>}
    </section>
    <section>
      <h2 className={styles.cardTitle}>{copy.pending}</h2>
      {invitations.length ? <ul className={styles.stack}>{invitations.map((item) => <li className={styles.actions} key={item.id}>
        <span>{item.email} · {item.role === "editor" ? copy.editor : copy.reviewer}</span>
        <ConfirmationButton className={styles.secondary} label={copy.revoke} message={copy.revokeConfirm} subject={item.email}
          destructive onConfirm={() => remove(`/api/v1/universes/${universeId}/collaborators/invitations/${item.id}`, item.id)} />
      </li>)}</ul> : <p className={styles.cardText}>{copy.noPending}</p>}
    </section>
  </div>;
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
