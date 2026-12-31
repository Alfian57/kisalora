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
import toolCss from "./storyboard-tools.module.css";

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
  dialogueTtsAllowed = true,
  lipSyncAllowed,
  providerMode,
  copy,
}: {
  universeId: string;
  shotId: string;
  dialogueLines: Array<{ id: string; speaker: string; text: string; audioId: string | null }>;
  videoClips: Array<{ value: string; label: string }>;
  audioClips: Array<{ value: string; label: string }>;
  canGenerate: boolean;
  dialogueTtsAllowed?: boolean;
  lipSyncAllowed: boolean;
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
        const failure = await response.json().catch(() => null) as { error?: { code?: string } } | null;
        const code = failure?.error?.code;
        setVcError(code === "CONTENT_POLICY_VIOLATION"
          ? copy.lipSync.contentPolicyViolation
          : code === "MODERATION_UNAVAILABLE"
            ? copy.lipSync.moderationUnavailable
            : copy.visualConsistency.errorGeneric);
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
        : failure?.error?.code === "PROVIDER_DISABLED" || failure?.error?.code === "MODEL_DISABLED" ? copy.lipSync.providerDisabled
        : failure?.error?.code === "CONTINUITY_WARNING" ? copy.voiceProfiles.dialogueReviewQuote
          : failure?.error?.code === "CONTENT_POLICY_VIOLATION" ? copy.lipSync.contentPolicyViolation
            : failure?.error?.code === "MODERATION_UNAVAILABLE" ? copy.lipSync.moderationUnavailable
              : copy.voiceProfiles.errorGeneric);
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
        const code = failure?.error?.code;
        setLipNotice(code === "DIALOGUE_OUT_OF_RANGE"
          ? copy.lipSync.audioTooLong
          : code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? copy.lipSync.providerDisabled
          : code === "CONTENT_POLICY_VIOLATION"
            ? copy.lipSync.contentPolicyViolation
            : code === "MODERATION_UNAVAILABLE"
              ? copy.lipSync.moderationUnavailable
              : copy.lipSync.errorGeneric);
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
        const failure = await submitRes.json().catch(() => null) as { error?: { code?: string } } | null;
        const code = failure?.error?.code;
        setLipNotice(code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
          ? copy.lipSync.providerDisabled
          : code === "CONTENT_POLICY_VIOLATION"
            ? copy.lipSync.contentPolicyViolation
            : code === "MODERATION_UNAVAILABLE"
              ? copy.lipSync.moderationUnavailable
              : copy.lipSync.errorGeneric);
      }
    } catch {
      setLipNotice(copy.lipSync.errorGeneric);
    } finally {
      setLipBusy(false);
    }
  }

  return (
    <section className={`${styles.panel} ${toolCss.panelStack}`}>
      <div className={toolCss.row}>
        <label className={toolCss.checkLabel}>
          <input type="checkbox" checked={visionConsent} disabled={vcBusy} onChange={(event) => setVisionConsent(event.target.checked)} />
          <span>{locale === "id" ? "Izinkan analisis visual AI eksternal" : "Allow external AI visual analysis"}</span>
        </label>
        <button type="button" className={styles.secondary} disabled={vcBusy} onClick={() => void runVisualCheck()}>
          {vcBusy ? copy.visualConsistency.running : copy.visualConsistency.buttonLabel}
        </button>
      </div>

      {vcError ? <p role="alert" className={toolCss.errorText}>{vcError}</p> : null}
      {vcReport ? (
        <div className={toolCss.reportBlock}>
          <div>
            <strong>{copy.visualConsistency.overallScore}:</strong> {vcReport.overallScore === null ? "—" : `${vcReport.overallScore}/100`} ·{" "}
            <strong>{copy.visualConsistency.paletteScore}:</strong> {vcReport.paletteScore ?? "—"} ·{" "}
            <strong>{copy.visualConsistency.lightingScore}:</strong> {vcReport.lightingScore ?? "—"} ({copy.visualConsistency.modeLabel}: {vcReport.mode})
          </div>
          {!vcReport.identityEvaluated && <p>{locale === "id"
            ? "Identitas karakter memerlukan tinjauan visual." : "Character identity requires visual review."}</p>}
          {vcReport.videoQuality && <div>
            <p>{copy.visualConsistency.videoStatus[vcReport.videoQuality.status]}</p>
            <ul>{vcReport.videoQuality.issues.map((issue) => <li key={issue}>{copy.visualConsistency.videoIssues[issue]}</li>)}</ul>
            <p>{copy.visualConsistency.manualReview}</p>
          </div>}
          <ul className={toolCss.reportList}>
            {vcReport.recommendations.map((rec, i) => <li key={i}>{rec}</li>)}
          </ul>
          {vcReport.slopAudit && (
            <div className={toolCss.auditBox}>
              <strong className={toolCss.auditTitle}>
                {locale === "id" ? "Audit 3-Tier AI Slop (Perbaiki dari Bawah ke Atas)" : "Bottom-Up 3-Tier AI Slop Audit"}
              </strong>
              <div className={toolCss.auditTiers}>
                <span className={vcReport.slopAudit.tier1Integrity.passed ? toolCss.okText : toolCss.dangerText}>
                  {`${vcReport.slopAudit.tier1Integrity.passed ? "✓" : "✕"} ${locale === "id" ? "Tier 1 Integritas" : "Tier 1 Integrity"}`}
                </span>
                <span className={vcReport.slopAudit.tier2Logic.passed ? toolCss.okText : toolCss.warnText}>
                  {`${vcReport.slopAudit.tier2Logic.passed ? "✓" : "✕"} ${locale === "id" ? "Tier 2 Logika" : "Tier 2 Logic"}`}
                </span>
                <span className={vcReport.slopAudit.tier3Cinema.passed ? toolCss.okText : toolCss.warnText}>
                  {`${vcReport.slopAudit.tier3Cinema.passed ? "✓" : "✕"} ${locale === "id" ? "Tier 3 Sinema" : "Tier 3 Cinema"}`}
                </span>
              </div>
              <small className={toolCss.auditSummary}>{vcReport.slopAudit.fixFirstSummary}</small>
            </div>
          )}
        </div>
      ) : null}

      {canGenerate && providerMode === "live" && ((dialogueTtsAllowed && dialogueLines.length > 0) || (lipSyncAllowed && videoClips.length > 0 && audioClips.length > 0)) && (
        <label className={toolCss.checkLabel}>
          <input
            type="checkbox"
            checked={providerConsent}
            onChange={(event) => setProviderConsent(event.target.checked)}
          />
          <span>{copy.lipSync.providerConsentLabel}</span>
        </label>
      )}

      {canGenerate && dialogueTtsAllowed && dialogueLines.length > 0 && (
        <div className={toolCss.gridTight}>
          {dialogueLines.map((line) => (
            <div key={line.id} className={toolCss.dialogueRow}>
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
          {ttsNotice ? <p role="status" className={toolCss.statusText}>{ttsNotice}</p> : null}
        </div>
      )}

      {canGenerate && lipSyncAllowed && videoClips.length > 0 && audioClips.length > 0 && (
        <div className={toolCss.gridTight}>
          <div className={toolCss.rowEnd}>
            <label className={toolCss.fieldCol}>
              <FieldCaption required>{copy.lipSync.videoLabel}</FieldCaption>
              <select
                required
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
            <label className={toolCss.fieldCol}>
              <FieldCaption required>{copy.lipSync.audioLabel}</FieldCaption>
              <select
                required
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
            <div className={toolCss.row}>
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
          {lipNotice ? <p role="status" className={toolCss.statusText}>{lipNotice}</p> : null}
        </div>
      )}
    </section>
  );
}
