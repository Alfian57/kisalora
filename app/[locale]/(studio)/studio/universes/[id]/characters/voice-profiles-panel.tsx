"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type messages from "@/messages/en.json";
import type { CuratedVoicePreset } from "@/modules/voice/catalog";
import styles from "@/app/workspace.module.css";

type VoiceCopy = typeof messages.voiceProfiles;

type VoiceProfileItem = {
  id: string;
  name: string;
  code: string;
  activeVersionId: string | null;
  characters: Array<{ id: string; name: string }>;
  versions: Array<{
    id: string;
    version: number;
    providerVoiceId: string;
    language: string;
    pace: "slow" | "normal" | "fast";
    pitch: "low" | "normal" | "high";
    style: string;
    notes: string;
    approvedAt: string | null;
  }>;
};

export function VoiceProfilesPanel({
  universeId,
  copy,
  catalog,
  characters,
  initialProfiles,
  editable,
}: {
  universeId: string;
  copy: VoiceCopy;
  catalog: readonly CuratedVoicePreset[];
  characters: Array<{ id: string; name: string }>;
  initialProfiles: VoiceProfileItem[];
  editable: boolean;
}) {
  const router = useRouter();
  const [versionDraft, setVersionDraft] = useState<{ profileId: string; settings: VoiceProfileItem["versions"][number] } | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [providerVoiceId, setProviderVoiceId] = useState(catalog[0]?.providerVoiceId ?? "Rachel");
  const [language, setLanguage] = useState<"en" | "id">("en");
  const [pace, setPace] = useState<"slow" | "normal" | "fast">("normal");
  const [pitch, setPitch] = useState<"low" | "normal" | "high">("normal");
  const [previewCode, setPreviewCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || !code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/universes/${universeId}/voice-profiles`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          code: code.trim().toLowerCase(),
          providerVoiceId,
          language,
          pace,
          pitch,
        }),
      });
      if (!response.ok) {
        setError(copy.errorGeneric);
        return;
      }
      setName("");
      setCode("");
      router.refresh();
    } catch {
      setError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function handleLinkCharacter(profileId: string, characterId: string, unlink = false) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/voice-profiles/${profileId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(unlink ? { unlinkCharacterId: characterId } : { characterId }),
      });
      if (!response.ok) {
        setError(copy.errorGeneric);
        return;
      }
      router.refresh();
    } catch {
      setError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddVersion() {
    if (!versionDraft) return;
    const { profileId, settings } = versionDraft;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/voice-profiles/${profileId}/versions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          providerVoiceId: settings.providerVoiceId,
          language: settings.language,
          pace: settings.pace,
          pitch: settings.pitch,
          style: settings.style,
          notes: settings.notes,
          approveImmediately: false,
        }),
      });
      if (!response.ok) {
        setError(copy.errorGeneric);
        return;
      }
      setVersionDraft(null);
      router.refresh();
    } catch {
      setError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveVersion(versionId: string) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/voice-profile-versions/${versionId}/approve`, { method: "POST" });
      if (!response.ok) {
        setError(copy.errorGeneric);
        return;
      }
      router.refresh();
    } catch {
      setError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(profileId: string) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/voice-profiles/${profileId}`, { method: "DELETE" });
      if (!response.ok) {
        setError(copy.errorGeneric);
        return;
      }
      router.refresh();
    } catch {
      setError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className={styles.panel} style={{ marginTop: "1rem" }}>
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>{copy.title} ({initialProfiles.length})</summary>
      <div style={{ display: "grid", gap: "1rem", marginTop: "0.75rem" }}>
        <p style={{ margin: 0, fontSize: "0.86rem", opacity: 0.82 }}>{copy.subtitle}</p>

        {initialProfiles.length === 0 ? (
          <p style={{ margin: 0, fontSize: "0.85rem", opacity: 0.72 }}>{copy.empty}</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: "1.1rem", display: "grid", gap: "0.55rem", fontSize: "0.86rem" }}>
            {initialProfiles.map((profile) => {
              const activeVer = profile.versions.find((v) => v.id === profile.activeVersionId) ?? profile.versions[0];
              const latestUnapproved = profile.versions.find((v) => !v.approvedAt);
              const linkedIds = new Set(profile.characters.map((character) => character.id));
              return (
                <li key={profile.id} style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                  <strong>{profile.name}</strong>
                  <code>{profile.code}</code>
                  {activeVer ? <span>{activeVer.providerVoiceId} · {activeVer.language} · v{activeVer.version}</span> : null}
                  {activeVer ? (
                    <button
                      type="button"
                      className={styles.secondary}
                      onClick={() => setPreviewCode(activeVer.providerVoiceId.toLowerCase())}
                    >
                      {copy.previewButton}
                    </button>
                  ) : null}
                  {profile.characters.map((character) => <span key={character.id}>
                    {character.name} {editable && <button className={styles.secondary} type="button" disabled={busy}
                      onClick={() => void handleLinkCharacter(profile.id, character.id, true)}>{copy.unlinkButton}</button>}
                  </span>)}
                  {editable && characters.length > 0 ? (
                    <select
                      aria-label={copy.linkCharacterLabel}
                      className={styles.input}
                      style={{ width: "auto" }}
                      value=""
                      disabled={busy}
                      onChange={(e) => { if (e.target.value) void handleLinkCharacter(profile.id, e.target.value); }}
                    >
                      <option value="">{copy.unlinkedOption}</option>
                      {characters.filter((c) => !linkedIds.has(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  ) : null}
                  {editable ? (
                    <button
                      type="button"
                      className={styles.secondary}
                      disabled={busy || !activeVer}
                      onClick={() => { if (activeVer) setVersionDraft({ profileId: profile.id, settings: activeVer }); }}
                    >
                      {copy.addVersionButton}
                    </button>
                  ) : null}
                  {latestUnapproved && <span>v{latestUnapproved.version} · {latestUnapproved.providerVoiceId} · {latestUnapproved.language} · {latestUnapproved.pace} · {latestUnapproved.pitch}</span>}
                  {editable && latestUnapproved ? (
                    <button
                      type="button"
                      className={styles.primary}
                      disabled={busy}
                      onClick={() => void handleApproveVersion(latestUnapproved.id)}
                    >
                      {copy.approveButton} (v{latestUnapproved.version})
                    </button>
                  ) : null}
                  {editable ? (
                    <button
                      type="button"
                      className={styles.secondary}
                      disabled={busy}
                      onClick={() => void handleDelete(profile.id)}
                    >
                      {copy.deleteButton}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {versionDraft && <form className={styles.form} onSubmit={(event) => { event.preventDefault(); void handleAddVersion(); }}>
          <strong>{copy.addVersionButton} · {initialProfiles.find((profile) => profile.id === versionDraft.profileId)?.name}</strong>
          <label>{copy.presetLabel}<select className={styles.input} value={versionDraft.settings.providerVoiceId}
            onChange={(event) => setVersionDraft({ ...versionDraft, settings: { ...versionDraft.settings, providerVoiceId: event.target.value } })}>
            {catalog.map((preset) => <option key={preset.code} value={preset.providerVoiceId}>{preset.name}</option>)}
          </select></label>
          <label>{copy.languageLabel}<select className={styles.input} value={versionDraft.settings.language}
            onChange={(event) => setVersionDraft({ ...versionDraft, settings: { ...versionDraft.settings, language: event.target.value } })}>
            <option value="en">EN</option><option value="id">ID</option>
          </select></label>
          <label>{copy.paceLabel}<select className={styles.input} value={versionDraft.settings.pace}
            onChange={(event) => setVersionDraft({ ...versionDraft, settings: { ...versionDraft.settings, pace: event.target.value as "slow" | "normal" | "fast" } })}>
            <option value="slow">{copy.paceSlow}</option><option value="normal">{copy.paceNormal}</option><option value="fast">{copy.paceFast}</option>
          </select></label>
          <p>{copy.pitchUnsupported}</p>
          <button type="submit" className={styles.primary} disabled={busy}>{copy.addVersionButton}</button>
          <button type="button" className={styles.secondary} disabled={busy} onClick={() => setVersionDraft(null)}>{copy.cancelVersion}</button>
        </form>}

        {previewCode ? (
          <audio controls autoPlay src={`/api/v1/voice-profiles/samples/${encodeURIComponent(previewCode)}`} />
        ) : null}

        {editable && (
          <form onSubmit={handleCreate} style={{ display: "grid", gap: "0.55rem", maxWidth: "40rem" }}>
            <strong style={{ fontSize: "0.9rem" }}>{copy.createTitle}</strong>
            <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "repeat(auto-fit, minmax(11rem, 1fr))" }}>
              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
                <span>{copy.nameLabel}</span>
                <input className={styles.input} value={name} onChange={(e) => setName(e.target.value)} required />
              </label>
              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
                <span>{copy.codeLabel}</span>
                <input className={styles.input} value={code} onChange={(e) => setCode(e.target.value)} required />
              </label>
              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
                <span>{copy.presetLabel}</span>
                <select
                  className={styles.input}
                  value={providerVoiceId}
                  onChange={(e) => setProviderVoiceId(e.target.value)}
                >
                  {catalog.map((preset) => (
                    <option key={preset.code} value={preset.providerVoiceId}>
                      {preset.name} ({preset.tone})
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
                <span>{copy.languageLabel}</span>
                <select className={styles.input} value={language} onChange={(e) => setLanguage(e.target.value === "id" ? "id" : "en")}>
                  <option value="en">EN</option>
                  <option value="id">ID</option>
                </select>
              </label>
              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
                <span>{copy.paceLabel}</span>
                <select className={styles.input} value={pace} onChange={(e) => setPace(e.target.value as "slow" | "normal" | "fast")}>
                  <option value="slow">{copy.paceSlow}</option>
                  <option value="normal">{copy.paceNormal}</option>
                  <option value="fast">{copy.paceFast}</option>
                </select>
              </label>
              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
                <span>{copy.pitchLabel} · {copy.pitchUnsupported}</span>
                <select className={styles.input} disabled value={pitch} onChange={(e) => setPitch(e.target.value as "low" | "normal" | "high")}>
                  <option value="low">{copy.pitchLow}</option>
                  <option value="normal">{copy.pitchNormal}</option>
                  <option value="high">{copy.pitchHigh}</option>
                </select>
              </label>
            </div>
            {error ? <p role="alert" style={{ margin: 0, color: "#e06c75", fontSize: "0.84rem" }}>{error}</p> : null}
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              <button type="submit" className={styles.primary} disabled={busy}>{copy.createButton}</button>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => setPreviewCode(providerVoiceId.toLowerCase())}
              >
                {copy.previewButton}
              </button>
            </div>
          </form>
        )}
      </div>
    </details>
  );
}
