"use client";

import { FieldCaption } from "@/app/form-fields";
import { useState } from "react";
import { useInputQuote } from "@/lib/ui/use-input-quote";
import type { ContinuityWarning } from "@/modules/story/production";
import { LipSyncWarnings } from "@/app/lip-sync-warnings";
import { useTranslations } from "next-intl";
import styles from "@/app/workspace.module.css";
import toolCss from "./sequencer-tools.module.css";

type MediaOption = { id: string; name: string };

type LipSyncQuote = {
  quoteId: string;
  creditAmount: number;
  availableCredits: number;
  canGenerate: boolean;
  warnings: ContinuityWarning[];
};

export function SequencerLipSyncPanel({
  universeId,
  videos,
  audios,
  providerMode,
}: {
  universeId: string;
  videos: MediaOption[];
  audios: MediaOption[];
  providerMode: "mock" | "live";
}) {
  const t = useTranslations("lipSync");
  const [videoRefId, setVideoRefId] = useState(videos[0]?.id ?? "");
  const [audioRefId, setAudioRefId] = useState(audios[0]?.id ?? "");
  const [providerConsent, setProviderConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const effectiveVideoId = videos.some((v) => v.id === videoRefId) ? videoRefId : videos[0]?.id ?? "";
  const effectiveAudioId = audios.some((a) => a.id === audioRefId) ? audioRefId : audios[0]?.id ?? "";
  const consentSatisfied = providerMode !== "live" || providerConsent;

  const [quote, setQuote] = useInputQuote<LipSyncQuote>(JSON.stringify({
    universeId, effectiveVideoId, effectiveAudioId, providerMode, providerConsent,
  }));
  const [acknowledgedQuoteId, setAcknowledgedQuoteId] = useState<string | null>(null);
  const needsAcknowledgment = quote?.warnings?.some((warning) => !warning.acknowledged);
  if (videos.length === 0 || audios.length === 0) return null;

  async function requestQuote() {
    if (!consentSatisfied) {
      setNotice(t("providerConsentLabel"));
      return;
    }
    setBusy(true);
    setNotice(null);
    setQuote(null);
    try {
      const res = await fetch("/api/v1/generation/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          universeId,
          modelCode: "video-lipsync",
          kind: "video",
          ...(providerMode === "live" ? { providerProcessingAccepted: true } : {}),
          parameters: {
            videoReferenceId: effectiveVideoId,
            audioReferenceId: effectiveAudioId,
            title: "AI Lip Sync",
          },
          referenceVersionIds: [],
        }),
      });
      if (!res.ok) {
        const failure = await res.json().catch(() => null) as { error?: { code?: string } } | null;
        const code = failure?.error?.code;
        setNotice(code === "DIALOGUE_OUT_OF_RANGE"
          ? t("audioTooLong")
          : code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? t("providerDisabled")
          : code === "CONTENT_POLICY_VIOLATION"
            ? t("contentPolicyViolation")
            : code === "MODERATION_UNAVAILABLE"
              ? t("moderationUnavailable")
              : t("errorGeneric"));
        return;
      }
      const body = (await res.json()) as { data?: LipSyncQuote };
      if (body.data) setQuote(body.data);
    } catch {
      setNotice(t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  async function submitQuote() {
    if (!quote?.canGenerate || busy || !consentSatisfied || (needsAcknowledgment && acknowledgedQuoteId !== quote.quoteId)) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/generation/jobs", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": `seq-lipsync-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({
          quoteId: quote.quoteId,
          acknowledgedWarningIds: acknowledgedQuoteId === quote.quoteId ? quote.warnings.filter((w) => !w.acknowledged).map((w) => w.id) : [],
        }),
      });
      if (res.ok) {
        setQuote(null);
        setNotice(t("queuedNotice"));
      } else {
        const failure = await res.json().catch(() => null) as { error?: { code?: string } } | null;
        const code = failure?.error?.code;
        setNotice(code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
          ? t("providerDisabled")
          : code === "CONTENT_POLICY_VIOLATION"
            ? t("contentPolicyViolation")
            : code === "MODERATION_UNAVAILABLE"
              ? t("moderationUnavailable")
              : t("errorGeneric"));
      }
    } catch {
      setNotice(t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className={`${styles.panel} ${toolCss.lipSyncDetails}`}>
      <summary className={toolCss.lipSyncSummary}>{t("buttonLabel")}</summary>
      <div className={toolCss.lipSyncBody}>
        <label className={toolCss.lipSyncField}>
          <FieldCaption required>{t("videoLabel")}</FieldCaption>
          <select
            required
            className={styles.input}
            value={effectiveVideoId}
            onChange={(e) => {
              setVideoRefId(e.target.value);
              setQuote(null);
            }}
          >
            {videos.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <label className={toolCss.lipSyncField}>
          <FieldCaption required>{t("audioLabel")}</FieldCaption>
          <select
            required
            className={styles.input}
            value={effectiveAudioId}
            onChange={(e) => {
              setAudioRefId(e.target.value);
              setQuote(null);
            }}
          >
            {audios.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        {providerMode === "live" && (
          <label className={toolCss.lipSyncConsent}>
            <input type="checkbox" checked={providerConsent} onChange={(e) => setProviderConsent(e.target.checked)} />
            <span>{t("providerConsentLabel")}</span>
          </label>
        )}
        <button
          type="button"
          className={styles.secondary}
          disabled={busy || !consentSatisfied}
          onClick={() => void requestQuote()}
        >
          {t("quoteButton")}
        </button>
        {quote && (
          <div className={toolCss.lipSyncQuote}>
            <span>{t("quoteSummary", { credits: quote.creditAmount, available: quote.availableCredits })}</span>
            <LipSyncWarnings warnings={quote.warnings ?? []} checked={acknowledgedQuoteId === quote.quoteId}
              onChange={(checked) => setAcknowledgedQuoteId(checked ? quote.quoteId : null)} />
            <button
              type="button"
              className={styles.primary}
              disabled={busy || !quote.canGenerate || !consentSatisfied || (needsAcknowledgment && acknowledgedQuoteId !== quote.quoteId)}
              onClick={() => void submitQuote()}
            >
              {t("submitButton")}
            </button>
          </div>
        )}
        {notice ? <p role="status" className={toolCss.lipSyncNotice}>{notice}</p> : null}
      </div>
    </details>
  );
}
