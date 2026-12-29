"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { StudioPagination } from "@/app/studio-pagination";
import { useClientPagination } from "@/app/use-client-pagination";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { useTranslations } from "next-intl";
import dialogStyles from "@/app/dialog.module.css";
import css from "./voice-profiles.module.css";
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
  const d = useTranslations("dialogs");
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<VoiceProfileItem | null>(null);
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
  const pagedProfiles = useClientPagination(initialProfiles, 10, "voicePage");

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !name.trim() || !code.trim()) return;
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
      setCreateOpen(false);
      setPreviewCode(null);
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
    if (!versionDraft || busy) return;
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

  async function handleDelete(profileId: string): Promise<string | void> {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/voice-profiles/${profileId}`, { method: "DELETE" });
      if (!response.ok) {
        setError(copy.errorGeneric);
        return copy.errorGeneric;
      }
      router.refresh();
    } catch {
      setError(copy.errorGeneric);
      return copy.errorGeneric;
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className={`${styles.panel} ${css.panel}`}>
      <summary>{copy.title} <span className={css.muted}>({initialProfiles.length})</span></summary>
      <div className={css.body}>
        <div className={css.header}>
          <p className={css.muted}>{copy.subtitle}</p>
          {editable && <button type="button" className={styles.primary} aria-haspopup="dialog" disabled={busy}
            onClick={() => { setError(null); setPreviewCode(null); setCreateOpen(true); }}>
            <Icon name="plus" size={15} />{copy.createButton}
          </button>}
        </div>
        {initialProfiles.length === 0 ? (
          <StudioHubEmpty embedded headingLevel={3} icon="audio" title={copy.title} description={copy.empty} />
        ) : (
          <>
            <ul className={css.list}>
              {pagedProfiles.items.map((profile) => {
              const active = profile.versions.find((version) => version.id === profile.activeVersionId) ?? profile.versions[0];
              const unapproved = profile.versions.find((version) => !version.approvedAt);
              const linkedIds = new Set(profile.characters.map((character) => character.id));
              return (
                <li key={profile.id} className={css.row}>
                  <div className={css.header}>
                    <div className={css.identity}>
                      <strong>{profile.name}</strong>
                      <span className={css.muted}><code>{profile.code}</code>{active && ` · ${active.providerVoiceId} · ${active.language.toUpperCase()} · v${active.version}`}</span>
                    </div>
                    <div className={css.actions}>
                      {active && <button type="button" className={styles.secondary} onClick={() => setPreviewCode(active.providerVoiceId.toLowerCase())}>{copy.previewButton}</button>}
                      {editable && <>
                        <button type="button" className={styles.secondary} disabled={busy || !active} aria-haspopup="dialog" onClick={() => {
                          if (active) { setError(null); setVersionDraft({ profileId: profile.id, settings: active }); }
                        }}>{copy.addVersionButton}</button>
                        <button type="button" className={styles.danger} disabled={busy} aria-haspopup="dialog" onClick={() => setDeleteTarget(profile)}>{copy.deleteButton}</button>
                      </>}
                    </div>
                  </div>
                  {(profile.characters.length > 0 || editable && characters.length > 0) && (
                    <div className={css.links}>
                      {profile.characters.map((character) => <span key={character.id} className={css.linked}>
                        {character.name}
                        {editable && <button type="button" className={css.textButton} disabled={busy} onClick={() => void handleLinkCharacter(profile.id, character.id, true)}>{copy.unlinkButton}</button>}
                      </span>)}
                      {editable && characters.some((character) => !linkedIds.has(character.id)) && <select aria-label={copy.linkCharacterLabel} className={styles.input} value="" disabled={busy}
                        onChange={(e) => { if (e.target.value) void handleLinkCharacter(profile.id, e.target.value); }}>
                        <option value="">{copy.linkCharacterLabel}</option>
                        {characters.filter((character) => !linkedIds.has(character.id)).map((character) => <option key={character.id} value={character.id}>{character.name}</option>)}
                      </select>}
                    </div>
                  )}
                  {unapproved && <div className={css.header}>
                    <span className={css.muted}>v{unapproved.version} · {unapproved.providerVoiceId} · {unapproved.language.toUpperCase()} · {unapproved.pace} · {unapproved.pitch}</span>
                    {editable && <button type="button" className={styles.primary} disabled={busy} onClick={() => void handleApproveVersion(unapproved.id)}>{copy.approveButton} (v{unapproved.version})</button>}
                  </div>}
                </li>
              );
            })}
            </ul>
            <StudioPagination
              local
              compact
              paramName="voicePage"
              page={pagedProfiles.pagination.page}
              totalPages={pagedProfiles.pagination.totalPages}
              total={pagedProfiles.pagination.total}
              pageSize={pagedProfiles.pagination.pageSize}
              itemCount={pagedProfiles.items.length}
            />
          </>
        )}
        {previewCode && !createOpen && <audio controls autoPlay src={`/api/v1/voice-profiles/samples/${encodeURIComponent(previewCode)}`} />}
        {error && !createOpen && !versionDraft && <p role="alert" className={dialogStyles.error}>{error}</p>}
      </div>

      <StudioActionDialog open={createOpen} onClose={() => {
        setCreateOpen(false);
        setName("");
        setCode("");
        setProviderVoiceId(catalog[0]?.providerVoiceId ?? "Rachel");
        setLanguage("en");
        setPace("normal");
        setPitch("normal");
        setPreviewCode(null);
        setError(null);
      }} title={copy.createTitle} wide busy={busy}>
        <form className={`${styles.form} ${styles.section}`} onSubmit={handleCreate}>
          <div className={dialogStyles.cols2}>
            <label><FieldCaption required>{copy.nameLabel}</FieldCaption><input placeholder={copy.namePlaceholder} value={name} onChange={(e) => setName(e.target.value)} required disabled={busy} /></label>
            <label><FieldCaption required>{copy.codeLabel}</FieldCaption><input placeholder={copy.codePlaceholder} value={code} onChange={(e) => setCode(e.target.value)} required disabled={busy} /></label>
            <label><FieldCaption required>{copy.presetLabel}</FieldCaption>
              <select required value={providerVoiceId} disabled={busy} onChange={(e) => setProviderVoiceId(e.target.value)}>
                {catalog.map((preset) => <option key={preset.code} value={preset.providerVoiceId}>{preset.name} ({preset.tone})</option>)}
              </select>
            </label>
            <label><FieldCaption required>{copy.languageLabel}</FieldCaption>
              <select value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value === "id" ? "id" : "en")}>
                <option value="en">EN</option><option value="id">ID</option>
              </select>
            </label>
            <label><FieldCaption required>{copy.paceLabel}</FieldCaption>
              <select value={pace} disabled={busy} onChange={(e) => setPace(e.target.value as "slow" | "normal" | "fast")}>
                <option value="slow">{copy.paceSlow}</option><option value="normal">{copy.paceNormal}</option><option value="fast">{copy.paceFast}</option>
              </select>
            </label>
            <label><FieldCaption>{copy.pitchLabel}</FieldCaption>
              <select disabled value={pitch} onChange={(e) => setPitch(e.target.value as "low" | "normal" | "high")}>
                <option value="low">{copy.pitchLow}</option><option value="normal">{copy.pitchNormal}</option><option value="high">{copy.pitchHigh}</option>
              </select>
              <small className={css.muted}>{copy.pitchUnsupported}</small>
            </label>
          </div>
          {previewCode && createOpen && <audio controls autoPlay src={`/api/v1/voice-profiles/samples/${encodeURIComponent(previewCode)}`} />}
          {error && <p role="alert" className={dialogStyles.error}>{error}</p>}
          <div className={dialogStyles.actions}>
            <button type="button" className={styles.secondary} disabled={busy} onClick={() => setPreviewCode(providerVoiceId.toLowerCase())}>{copy.previewButton}</button>
            <button type="button" className={styles.secondary} disabled={busy} onClick={() => setCreateOpen(false)}>{d("cancel")}</button>
            <button type="submit" className={styles.primary} disabled={busy}>{busy ? d("working") : copy.createButton}</button>
          </div>
        </form>
      </StudioActionDialog>

      <StudioActionDialog open={Boolean(versionDraft)} onClose={() => { setVersionDraft(null); setError(null); }}
        title={copy.addVersionButton} description={initialProfiles.find((profile) => profile.id === versionDraft?.profileId)?.name} wide busy={busy}>
        {versionDraft && <form className={`${styles.form} ${styles.section}`} onSubmit={(event) => { event.preventDefault(); void handleAddVersion(); }}>
          <label><FieldCaption required>{copy.presetLabel}</FieldCaption><select disabled={busy} value={versionDraft.settings.providerVoiceId}
            onChange={(event) => setVersionDraft({ ...versionDraft, settings: { ...versionDraft.settings, providerVoiceId: event.target.value } })}>
            {catalog.map((preset) => <option key={preset.code} value={preset.providerVoiceId}>{preset.name}</option>)}
          </select></label>
          <div className={dialogStyles.cols2}>
            <label><FieldCaption required>{copy.languageLabel}</FieldCaption><select disabled={busy} value={versionDraft.settings.language}
              onChange={(event) => setVersionDraft({ ...versionDraft, settings: { ...versionDraft.settings, language: event.target.value } })}>
              <option value="en">EN</option><option value="id">ID</option>
            </select></label>
            <label><FieldCaption required>{copy.paceLabel}</FieldCaption><select disabled={busy} value={versionDraft.settings.pace}
              onChange={(event) => setVersionDraft({ ...versionDraft, settings: { ...versionDraft.settings, pace: event.target.value as "slow" | "normal" | "fast" } })}>
              <option value="slow">{copy.paceSlow}</option><option value="normal">{copy.paceNormal}</option><option value="fast">{copy.paceFast}</option>
            </select></label>
          </div>
          <p className={css.muted}>{copy.pitchUnsupported}</p>
          {error && <p role="alert" className={dialogStyles.error}>{error}</p>}
          <div className={dialogStyles.actions}>
            <button type="button" className={styles.secondary} disabled={busy} onClick={() => setVersionDraft(null)}>{copy.cancelVersion}</button>
            <button type="submit" className={styles.primary} disabled={busy}>{busy ? d("working") : copy.addVersionButton}</button>
          </div>
        </form>}
      </StudioActionDialog>

      {deleteTarget && <ConfirmationDialog destructive title={copy.deleteButton} label={copy.deleteButton} message={copy.deleteConfirm}
        subject={deleteTarget.name} onConfirm={() => handleDelete(deleteTarget.id)} onClose={() => setDeleteTarget(null)} />}
    </details>
  );
}
