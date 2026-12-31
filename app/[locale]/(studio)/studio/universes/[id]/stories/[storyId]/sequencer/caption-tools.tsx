import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { z } from "zod";
import { listEnvelopeSchema } from "@/lib/api-envelope";
import { captionResultSchema } from "@/modules/generation/caption-contracts";
import { timelineInput, type Snapshot } from "@/modules/timeline/contracts";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { useInputQuote } from "@/lib/ui/use-input-quote";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { syncCaptionsFromDialogue, type EditorScene, type Media } from "@/modules/timeline/assembly";
import { type Clip, type Composition } from "@/modules/timeline/composition";
import { fits, locked, replaceCaptionsInRange } from "@/modules/timeline/editing";
import { captionClipsToSrt, cuesToCaptionClips, parseSubtitles } from "@/modules/timeline/srt";
import type { TextPreset } from "@/modules/timeline/text";
import { RequestError, requestData, requestEnvelope } from "./requests";
import { Tool } from "./controls";
import styles from "./editor.module.css";

const quoteResponseSchema = z.object({
  quoteId: z.uuid().nullable(),
  allowed: z.boolean(),
  reason: z.enum(["ok", "plan_locked", "no_audio", "duration_exceeded", "insufficient_credits", "provider_disabled"]),
  credits: z.number(),
  durationMs: z.number(),
  provider: z.enum(["mock", "elevenlabs"]),
  modelCode: z.string(),
});

const generationAccepted = z.object({ jobId: z.uuid() });
const captionJob = z.object({ status: z.string(), result: captionResultSchema.nullable() });
const captionJobListEnvelope = listEnvelopeSchema(
  z.object({ id: z.uuid(), feature: z.string().nullable(), status: z.string() }),
);
const CAPTION_PRESETS: readonly TextPreset[] = ["karaoke", "subtitle", "lowerThird", "badge"];
const CAPTION_LANGUAGES = ["auto", "en", "id", "ja", "ko", "es", "fr"] as const;

export function CaptionTools({
  storyId, storyTitle, data, media, scenes, canEdit, aiAutoCaption, owner, change, flush, restore,
}: {
  storyId: string;
  storyTitle: string;
  data: Composition;
  media: Map<string, Media>;
  scenes: readonly EditorScene[];
  canEdit: boolean;
  aiAutoCaption: boolean;
  owner: boolean;
  change: (next: Composition, group?: string) => boolean;
  flush: () => Promise<{ revision: number } | null>;
  restore: (snapshot: Snapshot) => void;
}) {
  const t = useTranslations("editor");
  const locale = useLocale();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [scope, setScope] = useState<"timeline" | "clip">("timeline");
  const [selectedClipId, setSelectedClipId] = useState<string>("");
  const [language, setLanguage] = useState<string>("auto");
  const [stylePreset, setStylePreset] = useState<TextPreset>("karaoke");
  const [maxWordsPerCue, setMaxWordsPerCue] = useState(6);
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [importClips, setImportClips] = useState<Clip[] | null>(null);
  const [consent, setConsent] = useState(false);

  const [jobId, setJobId] = useState<string | null>(null);
  const [result, setResult] = useState<z.infer<typeof captionResultSchema> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const audioClips = data.clips.filter((clip) => {
    if (clip.disabled || !clip.assetId) return false;
    const item = media.get(clip.assetId);
    return item && (item.type === "audio" || item.type === "video");
  });

  const activeClipId = selectedClipId && audioClips.some((c) => c.id === selectedClipId)
    ? selectedClipId
    : (audioClips[0]?.id ?? "");

  const captionsLocked = locked(data, "C1");
  const quoteKey = JSON.stringify({ data, scope, activeClipId, language, stylePreset, maxWordsPerCue, replaceExisting, consent, storyId, owner, aiAutoCaption });
  const [quote, setQuote] = useInputQuote<z.infer<typeof quoteResponseSchema>>(quoteKey);
  const [pendingSubmission, setPendingSubmission] = useInputQuote<{ quoteId: string; key: string }>(quoteKey);
  const quotePayload = {
    scope: scope === "clip" && activeClipId ? "selection" : "timeline",
    ...(scope === "clip" && activeClipId ? { clipIds: [activeClipId] } : {}),
    language, stylePreset, maxWordsPerCue, replaceExisting, ...(consent ? { providerProcessingAccepted: true } : {}),
  };
  const refreshQuote = useEffectEvent(async (cancelled: () => boolean) => {
    try {
      const saved = await flush();
      if (!saved || cancelled()) return;
      const next = await requestData(`/api/v1/stories/${storyId}/timeline/auto-caption/quote`, quoteResponseSchema, "POST", quotePayload);
      if (!cancelled()) setQuote(next);
    } catch {
      if (!cancelled()) setQuote(null);
    }
  });
  useEffect(() => {
    if (!aiAutoCaption || !owner || !audioClips.length || captionsLocked) return;
    let cancelled = false;
    const timer = window.setTimeout(() => void refreshQuote(() => cancelled), 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [quoteKey, aiAutoCaption, owner, audioClips.length, captionsLocked]);

  const activeQuote = aiAutoCaption && owner && audioClips.length > 0 ? quote : null;
  const quoteReason = activeQuote && !activeQuote.allowed ? {
    plan_locked: t("autoCaptionUpgradeRequired"),
    no_audio: t("autoCaptionEmpty"),
    duration_exceeded: t("autoCaptionDurationExceeded"),
    insufficient_credits: t("autoCaptionNoCredits"),
    provider_disabled: t("autoCaptionProviderDisabled"),
    ok: "",
  }[activeQuote.reason] : "";

  useEffect(() => {
    if (!owner || !aiAutoCaption) return;
    let active = true;
    void requestEnvelope(`/api/v1/generation/jobs?storyId=${encodeURIComponent(storyId)}`, captionJobListEnvelope)
      .then((envelope) => {
        if (!active) return;
        const captionJobs = envelope.data.filter((item) => item.feature === "auto-caption");
        const inFlight = captionJobs.find((item) => ["QUEUED", "PROCESSING", "SAVING"].includes(item.status));
        const completed = captionJobs.find((item) => item.status === "COMPLETED");
        const target = inFlight ?? completed;
        if (target) setJobId(target.id);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [storyId, owner, aiAutoCaption]);

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    async function poll() {
      try {
        const job = await requestData(`/api/v1/generation/jobs/${jobId}`, captionJob);
        if (!active) return;
        if (job.status === "COMPLETED" && job.result) {
          setResult(job.result);
          setBusy(false);
          window.clearInterval(timer);
        } else if (job.status === "COMPLETED") {
          setBusy(false);
          window.clearInterval(timer);
        } else if (["FAILED", "CANCELLED", "RECONCILIATION"].includes(job.status)) {
          setError(t("autoCaptionFailed")); setBusy(false); window.clearInterval(timer);
        } else setBusy(true);
      } catch { /* Retry status lookup. */ }
    }
    const timer = window.setInterval(() => void poll(), 1500);
    void poll();
    return () => { active = false; window.clearInterval(timer); };
  }, [jobId, t]);

  async function runAutoCaption() {
    if (busy || !canEdit || !aiAutoCaption || !owner || captionsLocked || !quote?.allowed || (quote.provider === "elevenlabs" && !consent)) return;
    setBusy(true); setError("");
    try {
      const saved = await flush();
      if (!saved) throw new Error("Save required");
      const body = quotePayload;
      let submission = pendingSubmission;
      if (!submission) {
        const nextQuote = await requestData(`/api/v1/stories/${storyId}/timeline/auto-caption/quote`, quoteResponseSchema, "POST", body);
        if (!nextQuote.allowed || !nextQuote.quoteId) throw new Error("Quote unavailable");
        if (!quote || nextQuote.credits !== quote.credits || nextQuote.durationMs !== quote.durationMs) {
          setQuote(nextQuote); setBusy(false); return;
        }
        submission = { quoteId: nextQuote.quoteId, key: crypto.randomUUID() };
        setPendingSubmission(submission);
      }
      const accepted = await requestData(`/api/v1/stories/${storyId}/timeline/auto-caption`, generationAccepted,
        "POST", { quoteId: submission.quoteId }, submission.key);
      setPendingSubmission(null);
      setResult(null); setJobId(accepted.jobId);
    } catch (err) {
      if (err instanceof RequestError) setPendingSubmission(null);
      setError(
        err instanceof RequestError && err.code === "INSUFFICIENT_CREDITS"
          ? t("autoCaptionNoCredits")
          : err instanceof RequestError && (err.code === "PROVIDER_DISABLED" || err.code === "MODEL_DISABLED")
            ? t("autoCaptionProviderDisabled")
            : t("autoCaptionFailed"),
      );
      setBusy(false);
    }
  }

  async function applyResult() {
    if (!result || !jobId || busy || result.appliedRevision !== undefined) return;
    setBusy(true); setError("");
    try {
      const saved = await flush();
      if (!saved) throw new Error("Save required");
      const applied = await requestData(`/api/v1/stories/${storyId}/timeline/auto-caption/apply`, timelineInput,
        "POST", { jobId, revision: saved.revision });
      restore(applied);
      setResult({ ...result, appliedRevision: applied.revision });
      notifySuccess(t("autoCaptionDone", { count: result.captions.length, credits: result.creditsCharged }));
    } catch { setError(t("saveError")); }
    finally { setBusy(false); }
  }

  function handleSyncDialogue() {
    if (captionsLocked) { notifyError(t("locked")); return; }
    const synced = syncCaptionsFromDialogue(data, scenes);
    if (!synced.addedCount) {
      notifyError(t("syncDialogueEmpty"));
      return;
    }
    if (!change(synced.composition)) return;
    notifySuccess(t("syncDialogueDone", { count: synced.addedCount }));
  }

  function handleExportSrt() {
    const srt = captionClipsToSrt(data.clips);
    if (!srt.trim()) {
      notifyError(t("srtExportEmpty"));
      return;
    }
    const blob = new Blob([srt], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(storyTitle || "captions").replace(/[^a-z0-9-_]+/gi, "-").toLowerCase()}.srt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function handleImportSrt(file: File | undefined) {
    if (!file || captionsLocked || !canEdit) return;
    const raw = await file.text();
    const cues = parseSubtitles(raw);
    if (!cues.length) {
      notifyError(t("srtImportInvalid"));
      return;
    }
    const clips = cuesToCaptionClips(cues, stylePreset);
    setImportClips(clips);
  }

  function applyImport(replace: boolean) {
    if (!importClips || captionsLocked || !canEdit) return;
    const next = replace ? replaceCaptionsInRange(data, importClips, null, true)
      : importClips.reduce<Composition>((current, clip) => fits(current, clip)
        ? { ...current, clips: [...current.clips, clip] } : current, data);
    const count = importClips.filter((clip) => next.clips.some((existing) => existing.id === clip.id)).length;
    if (!count || !change(next)) { notifyError(t("srtImportInvalid")); return; }
    notifySuccess(t("srtImportDone", { count }));
    setImportClips(null);
  }

  return (
    <div className={styles.captionTools}>
      <div className={styles.captionSection}>
        <strong className={styles.captionHeading}>
          <Icon name="subtitles" size={14} />
          {t("subtitleUtilities")}
        </strong>
        <div className={styles.presetRow}>
          <Tool name="refresh" text label={t("syncDialogue")} disabled={!canEdit || captionsLocked} onClick={handleSyncDialogue} />
          <Tool name="upload" text label={t("importSrt")} disabled={!canEdit || captionsLocked}
            onClick={() => fileInputRef.current?.click()} />
          <Tool name="download" text label={t("exportSrt")} onClick={handleExportSrt} />
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".srt,.vtt,text/plain"
          className={styles.srOnly}
          onChange={(e) => { void handleImportSrt(e.currentTarget.files?.[0]); e.currentTarget.value = ""; }}
        />
        {captionsLocked && <p role="status">{t("locked")}</p>}
        {importClips && <div className={styles.panelHint}>
          <p>{t("srtImportReview", { old: data.clips.filter((clip) => clip.trackId === "C1").length, incoming: importClips.length })}</p>
          <div className={styles.row}>
            <button type="button" disabled={captionsLocked} onClick={() => applyImport(false)}>{t("srtMerge")}</button>
            <button type="button" disabled={captionsLocked} onClick={() => applyImport(true)}>{t("srtReplace")}</button>
            <button type="button" onClick={() => setImportClips(null)}>{t("cancel")}</button>
          </div>
        </div>}
      </div>

      <div className={styles.captionSection}>
        <strong className={styles.captionHeading}>
          <Icon name="sparkles" size={14} />
          {t("autoCaptionTitle")}
        </strong>

        {result && result.appliedRevision === undefined && <button type="button" className={styles.primary} disabled={busy || !canEdit}
          onClick={() => void applyResult()}>{t("autoCaptionApply")} ({result.captions.length})</button>}
        {activeQuote?.provider === "elevenlabs" && <label className={styles.row}>
          <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
          {t("autoCaptionProviderConsent")}
        </label>}
        {!aiAutoCaption ? (
          <div className={styles.upgradeCallout}>
            <p>{t("autoCaptionPaidOnly")}</p>
            <div className={styles.row}>
              <Tooltip content={t("autoCaptionPaidOnly")} wrapDisabled>
                <button type="button" disabled className={styles.primary}>
                  <Icon name="lock" size={13} />
                  {t("autoCaptionGenerate")}
                </button>
              </Tooltip>
              <a href={`/${locale}/studio/billing`} className={styles.upgradeLink}>
                {t("upgradePlan")}
              </a>
            </div>
          </div>
        ) : (
          <div className={styles.autoCaptionForm}>
            <label>
              <FieldCaption>{t("autoCaptionScope")}</FieldCaption>
              <select value={scope} disabled={busy} onChange={(e) => setScope(e.target.value as "timeline" | "clip")}>
                <option value="timeline">{t("autoCaptionWholeTimeline")}</option>
                <option value="clip" disabled={!audioClips.length}>{t("autoCaptionSingleClip")}</option>
              </select>
            </label>
            {scope === "clip" && audioClips.length > 0 && (
              <label>
                <FieldCaption>{t("autoCaptionSourceClip")}</FieldCaption>
                <select value={activeClipId} disabled={busy} onChange={(e) => setSelectedClipId(e.target.value)}>
                  {audioClips.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.trackId} · {media.get(c.assetId ?? "")?.name ?? c.id.slice(0, 6)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className={styles.row}>
              <label style={{ flex: 1 }}>
                <FieldCaption>{t("autoCaptionLanguage")}</FieldCaption>
                <select value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value)}>
                  {CAPTION_LANGUAGES.map((lang) => (
                    <option key={lang} value={lang}>{t(`lang_${lang}`)}</option>
                  ))}
                </select>
              </label>
              <label style={{ flex: 1 }}>
                <FieldCaption>{t("autoCaptionStyle")}</FieldCaption>
                <select value={stylePreset} disabled={busy} onChange={(e) => setStylePreset(e.target.value as TextPreset)}>
                  {CAPTION_PRESETS.map((p) => (
                    <option key={p} value={p}>{t(`preset_${p}`)}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className={styles.row}>
              <FieldCaption>{t("autoCaptionWordsPerLine")}</FieldCaption>
              <input placeholder="6"
                type="number"
                min={2}
                max={12}
                value={maxWordsPerCue}
                disabled={busy}
                style={{ width: 64 }}
                onChange={(e) => setMaxWordsPerCue(Math.max(2, Math.min(12, Number(e.target.value) || 6)))}
              />
            </label>
            <label className={styles.checkboxRow}>
              <input type="checkbox" checked={replaceExisting} disabled={busy}
                onChange={(e) => setReplaceExisting(e.target.checked)} />
              <span>{t("autoCaptionReplaceExisting")}</span>
            </label>
            {activeQuote?.allowed && (
              <p className={styles.panelHint}>
                {t("autoCaptionQuote", { credits: activeQuote.credits, seconds: Math.ceil(activeQuote.durationMs / 1000) })}
                {activeQuote.provider === "mock" ? ` · ${t("mock")}` : ""}
              </p>
            )}
            {quoteReason && <p role="status">{quoteReason}</p>}
            {error && <p role="alert" className={styles.warning}>{error}</p>}
            <button
              type="button"
              className={styles.primary}
              disabled={busy || !canEdit || !owner || captionsLocked || !activeQuote?.allowed || (activeQuote.provider === "elevenlabs" && !consent)}
              onClick={() => void runAutoCaption()}
            >
              <Icon name="sparkles" size={14} />
              {busy ? t("pending") : t("autoCaptionGenerate")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
