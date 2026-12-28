"use client";

import { FieldCaption } from "@/app/form-fields";
import { useState } from "react";
import { useInputQuote } from "@/lib/ui/use-input-quote";
import type { ContinuityWarning } from "@/modules/story/production";
import { LipSyncWarnings } from "@/app/lip-sync-warnings";
import { useLocale } from "next-intl";
import type messages from "@/messages/en.json";
import type { VisualConsistencyReport } from "@/modules/story/visual-consistency";
import styles from "@/app/workspace.module.css";

type ShotToolsCopy = {
  visualConsistency: typeof messages.visualConsistency;
  lipSync: typeof messages.lipSync;
  voiceProfiles: typeof messages.voiceProfiles;
};

type LipSyncQuote = {
  quoteId: string;
  creditAmount: number;
  availableCredits: number;
  canGenerate: boolean;
  warnings: ContinuityWarning[];
};

export function ShotAiTools({
  universeId,
  shotId,
  dialogueLines,
  videoClips,
  audioClips,
  canGenerate,
  providerMode,
  copy,
}: {
  universeId: string;
  shotId: string;
  dialogueLines: Array<{ id: string; speaker: string; text: string; audioId: string | null }>;
  videoClips: Array<{ value: string; label: string }>;
  audioClips: Array<{ value: string; label: string }>;
  canGenerate: boolean;
  providerMode: "mock" | "live";
  copy: ShotToolsCopy;
}) {
  const locale = useLocale();
  const [vcBusy, setVcBusy] = useState(false);
  const [visionConsent, setVisionConsent] = useState(false);
  const [vcReport, setVcReport] = useState<VisualConsistencyReport | null>(null);
  const [vcError, setVcError] = useState<string | null>(null);

  const [videoRefId, setVideoRefId] = useState(videoClips[0]?.value ?? "");
  const [audioRefId, setAudioRefId] = useState(audioClips[0]?.value ?? "");
  const [providerConsent, setProviderConsent] = useState(false);
  const [lipQuote, setLipQuote] = useInputQuote<LipSyncQuote>(JSON.stringify({
    universeId, shotId, videoRefId, audioRefId, providerMode, providerConsent, canGenerate,
    availableVideo: videoClips.some((clip) => clip.value === videoRefId),
    availableAudio: audioClips.some((clip) => clip.value === audioRefId),
  }));
  const [acknowledgedQuoteId, setAcknowledgedQuoteId] = useState<string | null>(null);
  const needsAcknowledgment = lipQuote?.warnings?.some((warning) => !warning.acknowledged);
  const [lipBusy, setLipBusy] = useState(false);
  const [lipNotice, setLipNotice] = useState<string | null>(null);

  const [ttsBusyId, setTtsBusyId] = useState<string | null>(null);
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);

  const consentSatisfied = providerMode !== "live" || providerConsent;

  async function runVisualCheck() {
    setVcBusy(true);
    setVcError(null);
    try {
      const response = await fetch(`/api/v1/shots/${shotId}/visual-consistency`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(visionConsent ? { providerProcessingAccepted: true } : {}),
      });
      if (!response.ok) {
        setVcError(copy.visualConsistency.errorGeneric);
        return;
      }
      const body = (await response.json()) as { data?: VisualConsistencyReport };
      if (body.data) setVcReport(body.data);
    } catch {
      setVcError(copy.visualConsistency.errorGeneric);
    } finally {
      setVcBusy(false);
    }
  }

  async function runDialogueTts(dialogueId: string) {
    if (!consentSatisfied) {
      setTtsNotice(copy.lipSync.providerConsentLabel);
      return;
    }
    setTtsBusyId(dialogueId);
    setTtsNotice(null);
    try {
      const response = await fetch(`/api/v1/dialogue/${dialogueId}/generate-audio`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": `dlg-tts-${dialogueId}-${crypto.randomUUID()}`,
        },
        body: JSON.stringify(providerMode === "live" ? { providerProcessingAccepted: true } : {}),
      });
      const failure = response.ok ? null : await response.json().catch(() => null) as { error?: { code?: string } } | null;
      setTtsNotice(response.ok ? copy.voiceProfiles.dialogueQueued
        : failure?.error?.code === "CONTINUITY_WARNING" ? copy.voiceProfiles.dialogueReviewQuote : copy.voiceProfiles.errorGeneric);
    } catch {
      setTtsNotice(copy.voiceProfiles.errorGeneric);
    } finally {
      setTtsBusyId(null);
    }
  }

  async function requestLipSyncQuote() {
    if (lipBusy || !videoClips.some((clip) => clip.value === videoRefId) || !audioClips.some((clip) => clip.value === audioRefId)) return;
    if (!consentSatisfied) {
      setLipNotice(copy.lipSync.providerConsentLabel);
      return;
    }
    setLipBusy(true);
    setLipNotice(null);
    setLipQuote(null);
    try {
      const quoteRes = await fetch("/api/v1/generation/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          universeId,
          shotId,
          modelCode: "video-lipsync",
          kind: "video",
          ...(providerMode === "live" ? { providerProcessingAccepted: true } : {}),
          parameters: {
            videoReferenceId: videoRefId,
            audioReferenceId: audioRefId,
            title: "AI Lip Sync",
          },
          referenceVersionIds: [],
        }),
      });
      if (!quoteRes.ok) {
        const failure = await quoteRes.json().catch(() => null) as { error?: { code?: string } } | null;
        setLipNotice(failure?.error?.code === "DIALOGUE_OUT_OF_RANGE" ? copy.lipSync.audioTooLong : copy.lipSync.errorGeneric);
        return;
      }
      const body = (await quoteRes.json()) as { data?: LipSyncQuote };
      if (body.data) setLipQuote(body.data);
    } catch {
      setLipNotice(copy.lipSync.errorGeneric);
    } finally {
      setLipBusy(false);
    }
  }

  async function submitLipSyncQuote() {
    if (!lipQuote?.canGenerate || lipBusy || !canGenerate || !consentSatisfied || (needsAcknowledgment && acknowledgedQuoteId !== lipQuote.quoteId)) return;
    setLipBusy(true);
    setLipNotice(null);
    try {
      const submitRes = await fetch("/api/v1/generation/jobs", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": `lipsync-${shotId}-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({
          quoteId: lipQuote.quoteId,
          acknowledgedWarningIds: acknowledgedQuoteId === lipQuote.quoteId ? lipQuote.warnings.filter((w) => !w.acknowledged).map((w) => w.id) : [],
        }),
      });
      if (submitRes.ok) {
        setLipQuote(null);
        setLipNotice(copy.lipSync.queuedNotice);
      } else {
        setLipNotice(copy.lipSync.errorGeneric);
      }
    } catch {
      setLipNotice(copy.lipSync.errorGeneric);
    } finally {
      setLipBusy(false);
    }
  }

  return (
    <section className={styles.panel} style={{ marginTop: "1rem", display: "grid", gap: "0.85rem" }}>
      <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap", alignItems: "center" }}>
        <label><input type="checkbox" checked={visionConsent} disabled={vcBusy} onChange={(event) => setVisionConsent(event.target.checked)} />
          {locale === "id" ? "Izinkan analisis visual AI eksternal" : "Allow external AI visual analysis"}
        </label>
        <button type="button" className={styles.secondary} disabled={vcBusy} onClick={() => void runVisualCheck()}>
          {vcBusy ? copy.visualConsistency.running : copy.visualConsistency.buttonLabel}
        </button>
      </div>

      {vcError ? <p role="alert" style={{ margin: 0, fontSize: "0.85rem", color: "#e06c75" }}>{vcError}</p> : null}
      {vcReport ? (
        <div style={{ display: "grid", gap: "0.35rem", fontSize: "0.86rem" }}>
          <div>
            <strong>{copy.visualConsistency.overallScore}:</strong> {vcReport.overallScore === null ? "—" : `${vcReport.overallScore}/100`} ·{" "}
            <strong>{copy.visualConsistency.paletteScore}:</strong> {vcReport.paletteScore ?? "—"} ·{" "}
            <strong>{copy.visualConsistency.lightingScore}:</strong> {vcReport.lightingScore ?? "—"} ({copy.visualConsistency.modeLabel}: {vcReport.mode})
          </div>
          {!vcReport.identityEvaluated && <p style={{ margin: 0 }}>{locale === "id"
            ? "Identitas karakter memerlukan tinjauan visual." : "Character identity requires visual review."}</p>}
          {vcReport.videoQuality && <div>
            <p>{copy.visualConsistency.videoStatus[vcReport.videoQuality.status]}</p>
            <ul>{vcReport.videoQuality.issues.map((issue) => <li key={issue}>{copy.visualConsistency.videoIssues[issue]}</li>)}</ul>
            <p>{copy.visualConsistency.manualReview}</p>
          </div>}
          <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
            {vcReport.recommendations.map((rec, i) => <li key={i}>{rec}</li>)}
          </ul>
          {vcReport.slopAudit && (
            <div
              style={{
                marginTop: 6,
                padding: "8px 10px",
                borderRadius: 8,
                border: "1px solid rgba(223, 190, 120, 0.35)",
                background: "rgba(16, 18, 20, 0.72)",
                display: "grid",
                gap: 4,
              }}
            >
              <strong style={{ color: "#DFBE78" }}>
                {locale === "id" ? "Audit 3-Tier AI Slop (Perbaiki dari Bawah ke Atas)" : "Bottom-Up 3-Tier AI Slop Audit"}
              </strong>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 12 }}>
                <span style={{ color: vcReport.slopAudit.tier1Integrity.passed ? "#8EC4A0" : "#e06c75" }}>
                  {`${vcReport.slopAudit.tier1Integrity.passed ? "✓" : "✕"} ${locale === "id" ? "Tier 1 Integritas" : "Tier 1 Integrity"}`}
                </span>
                <span style={{ color: vcReport.slopAudit.tier2Logic.passed ? "#8EC4A0" : "#DFBE78" }}>
                  {`${vcReport.slopAudit.tier2Logic.passed ? "✓" : "✕"} ${locale === "id" ? "Tier 2 Logika" : "Tier 2 Logic"}`}
                </span>
                <span style={{ color: vcReport.slopAudit.tier3Cinema.passed ? "#8EC4A0" : "#DFBE78" }}>
                  {`${vcReport.slopAudit.tier3Cinema.passed ? "✓" : "✕"} ${locale === "id" ? "Tier 3 Sinema" : "Tier 3 Cinema"}`}
                </span>
              </div>
              <small style={{ color: "#F1EFE7" }}>{vcReport.slopAudit.fixFirstSummary}</small>
            </div>
          )}
        </div>
      ) : null}

      {canGenerate && providerMode === "live" && (dialogueLines.length > 0 || (videoClips.length > 0 && audioClips.length > 0)) && (
        <label style={{ display: "flex", gap: "0.45rem", alignItems: "center", fontSize: "0.84rem" }}>
          <input
            type="checkbox"
            checked={providerConsent}
            onChange={(event) => setProviderConsent(event.target.checked)}
          />
          <span>{copy.lipSync.providerConsentLabel}</span>
        </label>
      )}

      {canGenerate && dialogueLines.length > 0 && (
        <div style={{ display: "grid", gap: "0.4rem" }}>
          {dialogueLines.map((line) => (
            <div key={line.id} style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap", fontSize: "0.85rem" }}>
              <span><strong>{line.speaker}:</strong> {line.text.slice(0, 60)}</span>
              <button
                type="button"
                className={styles.secondary}
                disabled={ttsBusyId === line.id || !consentSatisfied}
                onClick={() => void runDialogueTts(line.id)}
              >
                {copy.voiceProfiles.generateDialogueAudio}
              </button>
            </div>
          ))}
          {ttsNotice ? <p role="status" style={{ margin: 0, fontSize: "0.84rem" }}>{ttsNotice}</p> : null}
        </div>
      )}

      {canGenerate && videoClips.length > 0 && audioClips.length > 0 && (
        <div style={{ display: "grid", gap: "0.5rem" }}>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
              <FieldCaption required>{copy.lipSync.videoLabel}</FieldCaption>
              <select required
                className={styles.input}
                value={videoRefId}
                onChange={(e) => {
                  setVideoRefId(e.target.value);
                  setLipQuote(null);
                }}
              >
                {videoClips.map((clip) => <option key={clip.value} value={clip.value}>{clip.label}</option>)}
              </select>
            </label>
            <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
              <FieldCaption required>{copy.lipSync.audioLabel}</FieldCaption>
              <select required
                className={styles.input}
                value={audioRefId}
                onChange={(e) => {
                  setAudioRefId(e.target.value);
                  setLipQuote(null);
                }}
              >
                {audioClips.map((clip) => <option key={clip.value} value={clip.value}>{clip.label}</option>)}
              </select>
            </label>
            <button
              type="button"
              className={styles.secondary}
              disabled={lipBusy || !consentSatisfied}
              onClick={() => void requestLipSyncQuote()}
            >
              {copy.lipSync.quoteButton}
            </button>
          </div>

          {lipQuote && (
            <div style={{ display: "flex", gap: "0.65rem", alignItems: "center", flexWrap: "wrap", fontSize: "0.84rem" }}>
              <span>
                {copy.lipSync.quoteSummary
                  .replace("{credits}", String(lipQuote.creditAmount))
                  .replace("{available}", String(lipQuote.availableCredits))}
              </span>
              <LipSyncWarnings warnings={lipQuote.warnings ?? []} checked={acknowledgedQuoteId === lipQuote.quoteId}
                onChange={(checked) => setAcknowledgedQuoteId(checked ? lipQuote.quoteId : null)} />
              <button
                type="button"
                className={styles.primary}
                disabled={lipBusy || !lipQuote.canGenerate || !consentSatisfied || (needsAcknowledgment && acknowledgedQuoteId !== lipQuote.quoteId)}
                onClick={() => void submitLipSyncQuote()}
              >
                {copy.lipSync.submitButton}
              </button>
            </div>
          )}
          {lipNotice ? <p role="status" style={{ margin: 0, fontSize: "0.84rem" }}>{lipNotice}</p> : null}
        </div>
      )}
    </section>
  );
}
