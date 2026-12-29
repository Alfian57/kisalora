"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { ConfirmationButton } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { UserAvatar } from "@/app/user-avatar";
import dialogStyles from "@/app/dialog.module.css";
import { Icon } from "@/app/studio-icon";
import type messages from "@/messages/en.json";
import css from "./teams-studio.module.css";

type TeamsCopy = typeof messages.teams;
type UniverseItem = { id: string; name: string; organizationId: string | null; organizationName: string | null };
type TeamItem = {
  id: string;
  name: string;
  description: string;
  myRole: string;
  members: Array<{ userId: string; name: string; email: string; role: string }>;
  universes: Array<{ id: string; name: string }>;
  invitations?: Array<{ id: string; email: string; role: string; expiresAt: string; createdAt: string }>;
};

export function TeamWorkspaceCard({
  team,
  copy,
  currentUserId,
  ownedUniverses,
  selectedAssign,
  inviteEmail,
  inviteRole,
  busy,
  onRemoveMember,
  onUpdateTeam,
  onDeleteTeam,
  onRevokeInvitation,
  onUpdateMemberRole,
  onUnlinkProject,
  onAssignSelection,
  onAssignProject,
  onInviteEmailChange,
  onInviteRoleChange,
  onInvite,
}: {
  team: TeamItem;
  copy: TeamsCopy;
  currentUserId: string;
  ownedUniverses: UniverseItem[];
  selectedAssign: string;
  inviteEmail: string;
  inviteRole: "admin" | "editor" | "reviewer";
  busy: boolean;
  onRemoveMember: (memberId: string) => Promise<string | void>;
  onUpdateTeam: (payload: { name: string; description: string }) => Promise<string | void>;
  onDeleteTeam: () => Promise<string | void>;
  onRevokeInvitation: (invitationId: string) => Promise<string | void>;
  onUpdateMemberRole: (memberId: string, role: "admin" | "editor" | "reviewer") => void;
  onUnlinkProject: (universeId: string) => void;
  onAssignSelection: (universeId: string) => void;
  onAssignProject: (universe: UniverseItem) => Promise<string | void>;
  onInviteEmailChange: (value: string) => void;
  onInviteRoleChange: (value: "admin" | "editor" | "reviewer") => void;
  onInvite: () => Promise<string | void>;
}) {
  const t = useTranslations("dialogs");
  const [dialog, setDialog] = useState<"invite" | "assign" | "edit" | null>(null);
  const [editName, setEditName] = useState(team.name);
  const [editDesc, setEditDesc] = useState(team.description);
  const [error, setError] = useState<string | null>(null);
  const canManage = team.myRole === "owner" || team.myRole === "admin";
  const isOwner = team.myRole === "owner";
  const assignable = ownedUniverses.filter((universe) => universe.organizationId !== team.id);
  const pendingInvitations = team.invitations ?? [];
  const roleLabels: Record<string, string> = {
    owner: copy.roleOwner,
    admin: copy.roleAdmin,
    editor: copy.roleEditor,
    reviewer: copy.roleReviewer,
  };

  function openDialog(mode: "invite" | "assign" | "edit") {
    setError(null);
    if (mode === "edit") {
      setEditName(team.name);
      setEditDesc(team.description);
    }
    setDialog(mode);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    const project = assignable.find((universe) => universe.id === selectedAssign);
    const result =
      dialog === "invite"
        ? await onInvite()
        : dialog === "edit"
          ? await onUpdateTeam({ name: editName.trim(), description: editDesc.trim() })
          : project
            ? await onAssignProject(project)
            : copy.errorGeneric;
    if (result) setError(result);
    else setDialog(null);
  }

  return (
    <article className={css.teamCard}>
      <header className={css.teamHeader}>
        <Icon name="users" size={24} className={css.teamIcon} />
        <div className={css.teamIdentity}>
          <h2>{team.name}</h2>
          {team.description && <p>{team.description}</p>}
        </div>
        <span className={css.roleText}>{roleLabels[team.myRole] ?? team.myRole}</span>
        {canManage && (
          <button type="button" className={css.secondaryButton} disabled={busy} onClick={() => openDialog("edit")}>
            {copy.editTeamButton}
          </button>
        )}
        {isOwner && (
          <ConfirmationButton
            className={css.textButton}
            disabled={busy}
            destructive
            label={copy.deleteTeamButton}
            message={copy.deleteTeamConfirm}
            subject={team.name}
            onConfirm={onDeleteTeam}
          />
        )}
      </header>

      <div className={css.teamSections}>
        <section className={css.teamBlock} aria-labelledby={`members-${team.id}`}>
          <div className={css.blockHeading}>
            <h3 id={`members-${team.id}`}>{copy.membersHeading} <span>{team.members.length}</span></h3>
            {canManage && <button type="button" className={css.secondaryButton} disabled={busy} aria-haspopup="dialog" onClick={() => openDialog("invite")}>
              <Icon name="plus" size={14} />{copy.inviteAction}
            </button>}
          </div>
          <ul className={css.memberList}>
            {team.members.map((member) => {
              const canEditRole =
                member.role !== "owner"
                && member.userId !== currentUserId
                && (isOwner || (team.myRole === "admin" && member.role !== "admin"));
              return (
                <li key={member.userId} className={css.memberRow}>
                  <UserAvatar name={member.name} size={32} />
                  <div className={css.memberIdentity}>
                    <strong>{member.name}</strong>
                    <span>{member.email}</span>
                  </div>
                  {canEditRole ? (
                    <select
                      aria-label={`${copy.changeRoleLabel}: ${member.name}`}
                      value={member.role}
                      disabled={busy}
                      onChange={(e) => onUpdateMemberRole(member.userId, e.target.value as "admin" | "editor" | "reviewer")}
                    >
                      {isOwner && <option value="admin">{copy.roleAdmin}</option>}
                      <option value="editor">{copy.roleEditor}</option>
                      <option value="reviewer">{copy.roleReviewer}</option>
                    </select>
                  ) : (
                    <span className={css.memberRole}>{roleLabels[member.role] ?? member.role}</span>
                  )}
                  {member.role !== "owner" && (canManage || member.userId === currentUserId) && (
                    <ConfirmationButton className={css.textButton} disabled={busy} destructive
                      label={member.userId === currentUserId ? copy.leaveTeam : copy.removeMember}
                      message={member.userId === currentUserId ? copy.leaveConfirm : copy.removeConfirm}
                      subject={member.userId === currentUserId ? team.name : member.name}
                      onConfirm={() => onRemoveMember(member.userId)} />
                  )}
                </li>
              );
            })}
          </ul>
          {canManage && pendingInvitations.length > 0 && (
            <div className={css.teamBlock}>
              <h4>{copy.pendingInvitesHeading} <span>{pendingInvitations.length}</span></h4>
              <ul className={css.memberList}>
                {pendingInvitations.map((inv) => (
                  <li key={inv.id} className={css.memberRow}>
                    <div className={css.memberIdentity}>
                      <strong>{inv.email}</strong>
                      <span>{roleLabels[inv.role] ?? inv.role}</span>
                    </div>
                    <ConfirmationButton
                      className={css.textButton}
                      disabled={busy}
                      destructive
                      label={copy.revokeInviteButton}
                      message={copy.revokeInviteConfirm}
                      subject={inv.email}
                      onConfirm={() => onRevokeInvitation(inv.id)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className={css.teamBlock} aria-labelledby={`projects-${team.id}`}>
          <div className={css.blockHeading}>
            <h3 id={`projects-${team.id}`}>{copy.projectsHeading} <span>{team.universes.length}</span></h3>
            {canManage && assignable.length > 0 && <button type="button" className={css.secondaryButton} disabled={busy} aria-haspopup="dialog" onClick={() => openDialog("assign")}>
              <Icon name="plus" size={14} />{copy.assignProjectButton}
            </button>}
          </div>
          {team.universes.length > 0 && (
            <ul className={css.projectList}>
              {team.universes.map((universe) => (
                <li key={universe.id} className={css.projectRow}>
                  <span className={css.projectIcon}><Icon name="folder" size={16} /></span>
                  <span className={css.projectName}>{universe.name}</span>
                  {canManage && ownedUniverses.some((owned) => owned.id === universe.id) && (
                    <button type="button" className={css.textButton} disabled={busy} onClick={() => onUnlinkProject(universe.id)}>
                      {copy.unlinkProjectButton}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {team.universes.length === 0 && <div className={css.projectEmpty}><Icon name="folder" size={23} /><p>{copy.noTeamProjects}</p></div>}
        </section>
      </div>

      <StudioActionDialog
        open={dialog !== null}
        onClose={() => { setDialog(null); setError(null); }}
        title={
          dialog === "invite"
            ? copy.inviteTitle
            : dialog === "edit"
              ? copy.editTeamTitle
              : copy.assignProjectButton
        }
        busy={busy}
      >
        <form className={css.dialogForm} onSubmit={submit}>
          {dialog === "invite" ? <>
            <label className={css.field}>
              <FieldCaption required>{copy.emailLabel}</FieldCaption>
              <input type="email" required placeholder={copy.emailPlaceholder} value={inviteEmail} onChange={(event) => onInviteEmailChange(event.target.value)} maxLength={320} disabled={busy} />
            </label>
            <label className={css.field}>
              <FieldCaption required>{copy.roleLabel}</FieldCaption>
              <select required disabled={busy} value={inviteRole} onChange={(event) => onInviteRoleChange(event.target.value as "admin" | "editor" | "reviewer")}>
                <option value="editor">{copy.roleEditor}</option>
                <option value="reviewer">{copy.roleReviewer}</option>
                <option value="admin">{copy.roleAdmin}</option>
              </select>
            </label>
          </> : dialog === "edit" ? <>
            <label className={css.field}>
              <FieldCaption required>{copy.nameLabel}</FieldCaption>
              <input required minLength={2} maxLength={100} value={editName} onChange={(e) => setEditName(e.target.value)} disabled={busy} />
            </label>
            <label className={css.field}>
              <FieldCaption>{copy.descriptionLabel}</FieldCaption>
              <textarea rows={3} maxLength={500} value={editDesc} onChange={(e) => setEditDesc(e.target.value)} disabled={busy} />
            </label>
          </> : (
            <label className={css.field}>
              <FieldCaption required>{copy.assignProjectLabel}</FieldCaption>
              <select required disabled={busy} value={selectedAssign} onChange={(event) => onAssignSelection(event.target.value)}>
                <option value="" disabled>{copy.projectPlaceholder}</option>
                {assignable.map((universe) => <option key={universe.id} value={universe.id}>{universe.name}</option>)}
              </select>
            </label>
          )}
          {error && <p className={dialogStyles.error} role="alert">{error}</p>}
          <div className={dialogStyles.actions}>
            <button type="button" className={css.secondaryButton} disabled={busy} onClick={() => setDialog(null)}>{t("cancel")}</button>
            <button
              type="submit"
              className={css.primaryButton}
              disabled={busy || !(dialog === "invite" ? inviteEmail.trim() : dialog === "edit" ? editName.trim().length >= 2 : selectedAssign)}
            >
              {busy
                ? t("working")
                : dialog === "invite"
                  ? copy.inviteButton
                  : dialog === "edit"
                    ? copy.saveTeamButton
                    : copy.assignProjectButton}
            </button>
          </div>
        </form>
      </StudioActionDialog>
    </article>
  );
}
