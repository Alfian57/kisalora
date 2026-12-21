"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import styles from "@/app/workspace.module.css";

type Member = { userId: string; name: string; role: "editor" | "reviewer"; joinedAt: string };
type Invitation = { id: string; email: string; role: "editor" | "reviewer"; expiresAt: string; createdAt: string };
type CollaborationCopy = Record<
  "email" | "emailPlaceholder" | "role" | "editor" | "reviewer" | "invite" | "inviteCreated" | "inviteLink"
  | "copyLink" | "members" | "pending" | "noMembers" | "noPending" | "remove" | "revoke" | "saved" | "failed",
  string
>;

export function CollaborationControls({ universeId, locale, members, invitations, copy }: {
  universeId: string; locale: string; members: Member[]; invitations: Invitation[]; copy: CollaborationCopy;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [inviteLink, setInviteLink] = useState("");

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setBusy(true); setInviteLink("");
    try {
      const response = await fetch(`/api/v1/universes/${universeId}/collaborators`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-kisalora-locale": locale },
        body: JSON.stringify({ email: form.get("email"), role: form.get("role") }),
      });
      if (!response.ok) throw new Error("invite");
      const result = await response.json() as { invitePath: string };
      setInviteLink(new URL(result.invitePath, window.location.origin).toString());
      notifySuccess(copy.inviteCreated);
      formElement.reset();
      router.refresh();
    } catch { notifyError(copy.failed); }
    finally { setBusy(false); }
  }

  async function remove(path: string) {
    setBusy(true);
    try {
      const response = await fetch(path, { method: "DELETE" });
      if (!response.ok) throw new Error("remove");
      notifySuccess(copy.saved); router.refresh();
    } catch { notifyError(copy.failed); }
    finally { setBusy(false); }
  }

  return <div className={styles.stack}>
    <form className={styles.form} onSubmit={invite}>
      <label><FieldCaption required>{copy.email}</FieldCaption><input autoComplete="email" maxLength={320} name="email" placeholder={copy.emailPlaceholder} required type="email" /></label>
      <label><FieldCaption required>{copy.role}</FieldCaption><select defaultValue="editor" name="role" required>
        <option value="editor">{copy.editor}</option><option value="reviewer">{copy.reviewer}</option>
      </select></label>
      <button className={styles.primary} disabled={busy} type="submit">{copy.invite}</button>
    </form>
    {inviteLink && <div className={styles.panel}>
      <label><FieldCaption informational>{copy.inviteLink}</FieldCaption><input readOnly value={inviteLink} /></label>
      <button className={styles.secondary} onClick={() => void navigator.clipboard.writeText(inviteLink).catch(() => notifyError(copy.failed))} type="button">{copy.copyLink}</button>
    </div>}
    <section>
      <h2 className={styles.cardTitle}>{copy.members}</h2>
      {members.length ? <ul className={styles.stack}>{members.map((member) => <li className={styles.actions} key={member.userId}>
        <span>{member.name} · {member.role === "editor" ? copy.editor : copy.reviewer}</span>
        <button className={styles.secondary} disabled={busy} onClick={() => void remove(`/api/v1/universes/${universeId}/collaborators/${member.userId}`)} type="button">{copy.remove}</button>
      </li>)}</ul> : <p className={styles.cardText}>{copy.noMembers}</p>}
    </section>
    <section>
      <h2 className={styles.cardTitle}>{copy.pending}</h2>
      {invitations.length ? <ul className={styles.stack}>{invitations.map((item) => <li className={styles.actions} key={item.id}>
        <span>{item.email} · {item.role === "editor" ? copy.editor : copy.reviewer}</span>
        <button className={styles.secondary} disabled={busy} onClick={() => void remove(`/api/v1/universes/${universeId}/collaborators/invitations/${item.id}`)} type="button">{copy.revoke}</button>
      </li>)}</ul> : <p className={styles.cardText}>{copy.noPending}</p>}
    </section>
  </div>;
}

export function InvitationAcceptance({ token, locale, signedIn, copy }: {
  token: string; locale: string; signedIn: boolean; copy: Record<string, string>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function accept() {
    setBusy(true);
    try {
      const response = await fetch("/api/v1/invitations/accept", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
      });
      if (!response.ok) throw new Error("accept");
      const result = await response.json() as { universeId: string };
      router.push(`/${locale}/studio/universes/${result.universeId}`);
      router.refresh();
    } catch { notifyError(copy.invalidInvite); }
    finally { setBusy(false); }
  }

  return <div className={styles.stack}>
    <p className={styles.cardText}>{signedIn ? copy.acceptHint : copy.signInHint}</p>
    {signedIn ? <button className={styles.primary} disabled={busy} onClick={() => void accept()} type="button">{busy ? copy.working : copy.accept}</button>
      : <a className={styles.primary} href={`/${locale}/sign-in?callbackURL=${encodeURIComponent(`/${locale}/invitations/${token}`)}`}>{copy.signIn}</a>}
  </div>;
}
