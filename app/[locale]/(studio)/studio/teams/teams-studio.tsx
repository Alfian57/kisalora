"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { useClientPagination } from "@/app/use-client-pagination";
import type messages from "@/messages/en.json";
import css from "./teams-studio.module.css";
import { TeamWorkspaceCard } from "./team-workspace-card";
import { TeamSetupPanels } from "./team-setup-panels";
import { notifySuccess, notifyError } from "@/lib/ui/toast";
import { StudioHubHeader, StudioHubEmpty } from "../hub/studio-hub-ui";

type TeamsCopy = typeof messages.teams;

type TeamItem = {
  id: string;
  name: string;
  description: string;
  myRole: string;
  members: Array<{ userId: string; name: string; email: string; role: string }>;
  universes: Array<{ id: string; name: string }>;
  invitations?: Array<{ id: string; email: string; role: string; expiresAt: string; createdAt: string }>;
};

export function TeamsStudio({
  copy,
  currentUserId,
  teams,
  ownedUniverses,
}: {
  copy: TeamsCopy;
  currentUserId: string;
  teams: TeamItem[];
  ownedUniverses: Array<{ id: string; name: string; organizationId: string | null; organizationName: string | null }>;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [inviteEmailByTeam, setInviteEmailByTeam] = useState<Record<string, string>>({});
  const [inviteRoleByTeam, setInviteRoleByTeam] = useState<Record<string, "admin" | "editor" | "reviewer">>({});
  const [move, setMove] = useState<{ universeId: string; teamId: string; subject: string } | null>(null);
  const [assignUniverseByTeam, setAssignUniverseByTeam] = useState<Record<string, string>>({});
  const [acceptToken, setAcceptToken] = useState("");
  const [setupDialog, setSetupDialog] = useState<"create" | "accept" | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pagedTeams = useClientPagination(teams, 6);

  async function handleCreateTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setSetupError(null);
    try {
      const response = await fetch("/api/v1/teams", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim(), description: description.trim() }),
      });
      if (!response.ok) {
        setSetupError(copy.errorGeneric);
        return;
      }
      setName("");
      setDescription("");
      setSetupDialog(null);
      router.refresh();
    } catch {
      setSetupError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function handleInvite(orgId: string) {
    const email = (inviteEmailByTeam[orgId] ?? "").trim();
    if (!email || busy) return copy.errorGeneric;
    setBusy(true);
    setNotice(null);
    setGeneratedToken(null);
    try {
      const response = await fetch(`/api/v1/teams/${orgId}/invitations`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, role: inviteRoleByTeam[orgId] ?? "editor" }),
      });
      if (!response.ok) {
        return copy.errorGeneric;
      }
      const body = (await response.json()) as { data?: { token?: string } };
      if (body.data?.token) setGeneratedToken(body.data.token);
      setInviteEmailByTeam((prev) => ({ ...prev, [orgId]: "" }));
    } catch {
      return copy.errorGeneric;
    } finally {
      setBusy(false);
    }
  }

  async function handleAccept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!acceptToken.trim() || busy) return;
    setBusy(true);
    setSetupError(null);
    try {
      const response = await fetch("/api/v1/teams/invitations/accept", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: acceptToken.trim() }),
      });
      if (!response.ok) {
        setSetupError(copy.errorGeneric);
        return;
      }
      setAcceptToken("");
      setNotice(copy.joinedNotice);
      setSetupDialog(null);
      router.refresh();
    } catch {
      setSetupError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember(orgId: string, memberId: string) {
    if (busy) return copy.errorGeneric;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/v1/teams/${orgId}/members/${memberId}`, { method: "DELETE" });
      if (!response.ok) {
        return copy.errorGeneric;
      }
      router.refresh();
    } catch {
      return copy.errorGeneric;
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateTeam(orgId: string, payload: { name: string; description: string }) {
    if (busy) return copy.errorGeneric;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/v1/teams/${orgId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) return copy.errorGeneric;
      notifySuccess(copy.teamUpdatedNotice);
      router.refresh();
    } catch {
      return copy.errorGeneric;
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteTeam(orgId: string) {
    if (busy) return copy.errorGeneric;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/v1/teams/${orgId}`, { method: "DELETE" });
      if (!response.ok) return copy.errorGeneric;
      notifySuccess(copy.teamDeletedNotice);
      router.refresh();
    } catch {
      return copy.errorGeneric;
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeInvitation(orgId: string, invitationId: string) {
    if (busy) return copy.errorGeneric;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/v1/teams/${orgId}/invitations/${invitationId}`, { method: "DELETE" });
      if (!response.ok) return copy.errorGeneric;
      notifySuccess(copy.inviteRevokedNotice);
      router.refresh();
    } catch {
      return copy.errorGeneric;
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateMemberRole(orgId: string, memberId: string, role: "admin" | "editor" | "reviewer") {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/v1/teams/${orgId}/members/${memberId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role }),
      });
      if (!response.ok) {
        notifyError(copy.errorGeneric);
        return;
      }
      notifySuccess(copy.roleUpdatedNotice);
      router.refresh();
    } catch {
      notifyError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignUniverse(universeId: string, organizationId: string | null) {
    if (!universeId || busy) return copy.errorGeneric;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/v1/universes/${universeId}/team`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organizationId }),
      });
      if (!response.ok) {
        setNotice(copy.errorGeneric);
        return copy.errorGeneric;
      }
      setAssignUniverseByTeam((previous) => ({ ...previous, ...(organizationId ? { [organizationId]: "" } : {}) }));
      router.refresh();
    } catch {
      setNotice(copy.errorGeneric);
      return copy.errorGeneric;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={css.page}>
      <StudioHubHeader title={copy.title} description={copy.subtitle}
        actions={<>
          <button type="button" className={css.secondaryButton} aria-haspopup="dialog" disabled={busy} onClick={() => { setSetupError(null); setSetupDialog("accept"); }}>
            <Icon name="link" size={15} />{copy.acceptButton}
          </button>
          <button type="button" className={css.primaryButton} aria-haspopup="dialog" disabled={busy} onClick={() => { setSetupError(null); setSetupDialog("create"); }}>
            <Icon name="plus" size={15} />{copy.createButton}
          </button>
        </>}
      />

      {notice && <p className={css.notice} role="status">{notice}</p>}
      {generatedToken && (
        <section className={css.tokenNotice} role="status" aria-live="polite">
          <div className={css.noticeIcon}><Icon name="link" size={19} /></div>
          <div className={css.tokenCopy}>
            <p>{copy.inviteCreated}</p>
            <code>{generatedToken}</code>
          </div>
          <button type="button" className={css.secondaryButton} onClick={async () => {
            try {
              await navigator.clipboard.writeText(generatedToken);
              notifySuccess(copy.tokenCopied);
            } catch {
              notifyError(copy.errorGeneric);
            }
          }}><Icon name="copy" size={15} />{copy.copyToken}</button>
        </section>
      )}

      <TeamSetupPanels
        copy={copy}
        mode={setupDialog}
        error={setupError}
        onClose={() => {
          setSetupDialog(null);
          setName("");
          setDescription("");
          setAcceptToken("");
          setSetupError(null);
        }}
        name={name}
        description={description}
        acceptToken={acceptToken}
        busy={busy}
        onNameChange={setName}
        onDescriptionChange={setDescription}
        onAcceptTokenChange={setAcceptToken}
        onCreateTeam={handleCreateTeam}
        onAccept={handleAccept}
      />

      {move && <ConfirmationDialog title={copy.moveTitle} label={copy.assignProjectButton}
        message={copy.moveDescription} subject={move.subject}
        onConfirm={() => handleAssignUniverse(move.universeId, move.teamId)} onClose={() => setMove(null)} />}
      {teams.length === 0 ? (
        <StudioHubEmpty icon="users" title={copy.emptyTitle} description={copy.empty} />
      ) : (
        <section className={css.teamSection} aria-label={copy.title}>
          {pagedTeams.items.map((team) => {
            const assignable = ownedUniverses.filter((universe) => universe.organizationId !== team.id);
            const selectedAssign = assignable.some((item) => item.id === assignUniverseByTeam[team.id])
              ? assignUniverseByTeam[team.id]
              : "";
            return <TeamWorkspaceCard
              key={team.id}
              team={team}
              copy={copy}
              currentUserId={currentUserId}
              ownedUniverses={ownedUniverses}
              selectedAssign={selectedAssign}
              inviteEmail={inviteEmailByTeam[team.id] ?? ""}
              inviteRole={inviteRoleByTeam[team.id] ?? "editor"}
              busy={busy}
              onRemoveMember={(memberId) => handleRemoveMember(team.id, memberId)}
              onUpdateTeam={(payload) => handleUpdateTeam(team.id, payload)}
              onDeleteTeam={() => handleDeleteTeam(team.id)}
              onRevokeInvitation={(invitationId) => handleRevokeInvitation(team.id, invitationId)}
              onUpdateMemberRole={(memberId, role) => void handleUpdateMemberRole(team.id, memberId, role)}
              onUnlinkProject={(universeId) => void handleAssignUniverse(universeId, null)}
              onAssignSelection={(universeId) => setAssignUniverseByTeam((previous) => ({ ...previous, [team.id]: universeId }))}
              onAssignProject={async (project) => {
                if (project.organizationId) {
                  const origin = project.organizationName ?? copy.otherTeam;
                  setMove({ universeId: project.id, teamId: team.id, subject: `${project.name} · ${origin} → ${team.name}` });
                  return;
                }
                return handleAssignUniverse(project.id, team.id);
              }}
              onInviteEmailChange={(value) => setInviteEmailByTeam((previous) => ({ ...previous, [team.id]: value }))}
              onInviteRoleChange={(value) => setInviteRoleByTeam((previous) => ({ ...previous, [team.id]: value }))}
              onInvite={() => handleInvite(team.id)}
            />;
          })}
          <StudioPagination
            local
            page={pagedTeams.pagination.page}
            totalPages={pagedTeams.pagination.totalPages}
            total={pagedTeams.pagination.total}
            pageSize={pagedTeams.pagination.pageSize}
            itemCount={pagedTeams.items.length}
          />
        </section>
      )}
    </div>
  );
}
