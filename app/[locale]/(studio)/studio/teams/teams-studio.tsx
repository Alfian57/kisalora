"use client";

import { useRouter } from "next/navigation";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { useState } from "react";
import type messages from "@/messages/en.json";
import styles from "@/app/workspace.module.css";

type TeamsCopy = typeof messages.teams;

type TeamItem = {
  id: string;
  name: string;
  description: string;
  myRole: string;
  members: Array<{ userId: string; name: string; email: string; role: string }>;
  universes: Array<{ id: string; name: string }>;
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
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleCreateTeam(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch("/api/v1/teams", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim(), description: description.trim() }),
      });
      if (!response.ok) {
        setNotice(copy.errorGeneric);
        return;
      }
      setName("");
      setDescription("");
      router.refresh();
    } catch {
      setNotice(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function handleInvite(orgId: string) {
    const email = (inviteEmailByTeam[orgId] ?? "").trim();
    if (!email) return;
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
        setNotice(copy.errorGeneric);
        return;
      }
      const body = (await response.json()) as { data?: { token?: string } };
      if (body.data?.token) setGeneratedToken(body.data.token);
      setInviteEmailByTeam((prev) => ({ ...prev, [orgId]: "" }));
    } catch {
      setNotice(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function handleAccept(event: React.FormEvent) {
    event.preventDefault();
    if (!acceptToken.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch("/api/v1/teams/invitations/accept", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: acceptToken.trim() }),
      });
      if (!response.ok) {
        setNotice(copy.errorGeneric);
        return;
      }
      setAcceptToken("");
      setNotice(copy.joinedNotice);
      router.refresh();
    } catch {
      setNotice(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember(orgId: string, memberId: string) {
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/v1/teams/${orgId}/members/${memberId}`, { method: "DELETE" });
      if (!response.ok) {
        setNotice(copy.errorGeneric);
        return;
      }
      router.refresh();
    } catch {
      setNotice(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignUniverse(universeId: string, organizationId: string | null) {
    if (!universeId) return;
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
    <div style={{ display: "grid", gap: "1.5rem", maxWidth: "56rem" }}>
      {notice ? <p role="status" className={styles.panel} style={{ margin: 0 }}>{notice}</p> : null}
      {generatedToken ? (
        <div className={styles.panel} role="status">
          <p style={{ margin: "0 0 0.4rem" }}>{copy.inviteCreated}</p>
          <code style={{ wordBreak: "break-all" }}>{generatedToken}</code>
        </div>
      ) : null}

      <div style={{ display: "grid", gap: "1rem", gridTemplateColumns: "repeat(auto-fit, minmax(18rem, 1fr))" }}>
        <section className={styles.panel} style={{ display: "grid", gap: "0.65rem" }}>
          <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{copy.createTitle}</h2>
          <form onSubmit={handleCreateTeam} style={{ display: "grid", gap: "0.55rem" }}>
            <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.86rem" }}>
              <span>{copy.nameLabel}</span>
              <input className={styles.input} value={name} onChange={(e) => setName(e.target.value)} required />
            </label>
            <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.86rem" }}>
              <span>{copy.descriptionLabel}</span>
              <input className={styles.input} value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <div>
              <button type="submit" className={styles.primary} disabled={busy}>{copy.createButton}</button>
            </div>
          </form>
        </section>

        <section className={styles.panel} style={{ display: "grid", gap: "0.65rem" }}>
          <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{copy.acceptTitle}</h2>
          <form onSubmit={handleAccept} style={{ display: "grid", gap: "0.55rem" }}>
            <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.86rem" }}>
              <span>{copy.tokenLabel}</span>
              <input className={styles.input} value={acceptToken} onChange={(e) => setAcceptToken(e.target.value)} required />
            </label>
            <div>
              <button type="submit" className={styles.secondary} disabled={busy}>{copy.acceptButton}</button>
            </div>
          </form>
        </section>
      </div>

      {move && <ConfirmationDialog title={copy.moveTitle} label={copy.assignProjectButton}
        message={copy.moveDescription} subject={move.subject}
        onConfirm={() => handleAssignUniverse(move.universeId, move.teamId)} onClose={() => setMove(null)} />}
      {teams.length === 0 ? (
        <section className={styles.panel}><p style={{ margin: 0, opacity: 0.8 }}>{copy.empty}</p></section>
      ) : (
        teams.map((team) => {
          const canManage = team.myRole === "owner" || team.myRole === "admin";
          const assignable = ownedUniverses.filter((u) => u.organizationId !== team.id);
          const selectedAssign = assignable.some((item) => item.id === assignUniverseByTeam[team.id]) ? assignUniverseByTeam[team.id] : assignable[0]?.id ?? "";
          return (
            <article key={team.id} className={styles.panel} style={{ display: "grid", gap: "0.85rem" }}>
              <div>
                <h2 style={{ margin: 0, fontSize: "1.1rem" }}>{team.name}</h2>
                {team.description ? <p style={{ margin: "0.25rem 0 0", opacity: 0.8 }}>{team.description}</p> : null}
              </div>

              <div>
                <h3 style={{ margin: "0 0 0.4rem", fontSize: "0.95rem" }}>{copy.membersHeading}</h3>
                <ul style={{ margin: 0, paddingLeft: "1.1rem", display: "grid", gap: "0.35rem", fontSize: "0.88rem" }}>
                  {team.members.map((member) => (
                    <li key={member.userId} style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
                      <span>{member.name} ({member.email}) · <strong>{member.role}</strong></span>
                      {member.role !== "owner" && (canManage || member.userId === currentUserId) && (
                        <button
                          type="button"
                          className={styles.secondary}
                          disabled={busy}
                          onClick={() => void handleRemoveMember(team.id, member.userId)}
                        >
                          {member.userId === currentUserId ? copy.leaveTeam : copy.removeMember}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <h3 style={{ margin: "0 0 0.4rem", fontSize: "0.95rem" }}>{copy.projectsHeading}</h3>
                {team.universes.length > 0 && (
                  <ul style={{ margin: "0 0 0.5rem", paddingLeft: "1.1rem", display: "grid", gap: "0.35rem", fontSize: "0.88rem" }}>
                    {team.universes.map((u) => (
                      <li key={u.id} style={{ display: "flex", gap: "0.65rem", alignItems: "center" }}>
                        <span>{u.name}</span>
                        {canManage && ownedUniverses.some((owned) => owned.id === u.id) && (
                          <button
                            type="button"
                            className={styles.secondary}
                            disabled={busy}
                            onClick={() => void handleAssignUniverse(u.id, null)}
                          >
                            {copy.unlinkProjectButton}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {canManage && assignable.length > 0 && (
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "flex-end" }}>
                    <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.84rem" }}>
                      <span>{copy.assignProjectLabel}</span>
                      <select
                        className={styles.input}
                        value={selectedAssign}
                        onChange={(e) => setAssignUniverseByTeam((prev) => ({ ...prev, [team.id]: e.target.value }))}
                      >
                        {assignable.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      </select>
                    </label>
                    <button
                      type="button"
                      className={styles.secondary}
                      disabled={busy || !selectedAssign}
                      onClick={() => {
                        const project = assignable.find((item) => item.id === selectedAssign);
                        if (!project) return;
                        if (project.organizationId) {
                          const origin = project.organizationName ?? copy.otherTeam;
                          setMove({ universeId: project.id, teamId: team.id, subject: `${project.name} · ${origin} → ${team.name}` });
                        } else void handleAssignUniverse(project.id, team.id);
                      }}
                    >
                      {copy.assignProjectButton}
                    </button>
                  </div>
                )}
              </div>

              {canManage && (
                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "flex-end" }}>
                  <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.84rem" }}>
                    <span>{copy.emailLabel}</span>
                    <input
                      type="email"
                      className={styles.input}
                      value={inviteEmailByTeam[team.id] ?? ""}
                      onChange={(e) => setInviteEmailByTeam((prev) => ({ ...prev, [team.id]: e.target.value }))}
                    />
                  </label>
                  <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.84rem" }}>
                    <span>{copy.roleLabel}</span>
                    <select
                      className={styles.input}
                      value={inviteRoleByTeam[team.id] ?? "editor"}
                      onChange={(e) => setInviteRoleByTeam((prev) => ({
                        ...prev,
                        [team.id]: e.target.value as "admin" | "editor" | "reviewer",
                      }))}
                    >
                      <option value="editor">{copy.roleEditor}</option>
                      <option value="reviewer">{copy.roleReviewer}</option>
                      <option value="admin">{copy.roleAdmin}</option>
                    </select>
                  </label>
                  <button type="button" className={styles.secondary} disabled={busy} onClick={() => void handleInvite(team.id)}>
                    {copy.inviteButton}
                  </button>
                </div>
              )}
            </article>
          );
        })
      )}
    </div>
  );
}
