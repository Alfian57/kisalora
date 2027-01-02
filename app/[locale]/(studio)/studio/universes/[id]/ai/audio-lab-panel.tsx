"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { z } from "zod";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { useBrowseUrl } from "@/app/browse-url";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { PlanLimits } from "@/modules/plans/catalog";
import css from "./ai-studio.module.css";

type AudioToolId =
  | "tts"
  | "dialogue"
  | "sfx"
  | "music"
  | "video_to_music"
  | "stem_separation"
  | "audio_isolation"
  | "voice_changer"
  | "voice_design"
  | "dubbing";

type MediaOption = { id: string; title: string };
type VoiceOption = { id: string; label: string; group: "project" | "curated" };

const DEFAULT_SPEAKER_VOICES = ["Rachel", "Adam", "Bella", "Antoni", "Elli", "Josh", "Charlotte", "Sam"] as const;

const TOOL_MODEL_CANDIDATES: Record<AudioToolId, readonly string[]> = {
  tts: ["voice-v3", "voice-en", "voice-id", "voice-flash", "voice-nexabot"],
  dialogue: ["audio-dialogue"],
  sfx: ["audio-sfx", "audio-nexabot-sfx"],
  music: ["audio-music", "audio-nexabot-music"],
  video_to_music: ["audio-video-to-music"],
  stem_separation: ["audio-stem-separation"],
  audio_isolation: ["audio-isolation"],
  voice_changer: ["audio-voice-changer"],
  voice_design: ["audio-voice-design"],
  dubbing: ["audio-dubbing"],
};

function resolveToolModelCode(toolId: AudioToolId, availableSet: Set<string> | null): string | null {
  const candidates = TOOL_MODEL_CANDIDATES[toolId];
  if (!availableSet) return candidates[0] ?? null;
  return candidates.find((code) => availableSet.has(code)) ?? null;
}

const quoteSchema = z.object({
  data: z.object({
    quoteId: z.uuid(),
    creditAmount: z.number(),
    availableCredits: z.number(),
    canGenerate: z.boolean(),
    modelCode: z.string(),
    displayName: z.string().optional(),
  }),
});

export function AudioLabPanel({
  universeId,
  path,
  planCode,
  limits,
  provider,
  editable,
  videos,
  audios,
  voiceOptions = [],
  restrictedMediaAllowed,
  availableModelCodes,
  onJobCreated,
}: {
  universeId: string;
  path: string;
  planCode: string;
  limits: PlanLimits;
  provider: "mock" | "live";
  editable: boolean;
  videos: MediaOption[];
  audios: MediaOption[];
  voiceOptions?: VoiceOption[];
  restrictedMediaAllowed: boolean;
  availableModelCodes?: string[];
  onJobCreated?: (jobId: string) => void;
}) {
  const locale = useLocale();
  const isId = locale === "id";
  const t = useTranslations("aiStudio");
  const router = useRouter();
  const { params, pushLocal } = useBrowseUrl();
  const availableSet = useMemo(
    () => (availableModelCodes ? new Set(availableModelCodes) : null),
    [availableModelCodes],
  );
  const urlTool = params.get("audioTool") as AudioToolId | null;
  const allowedTool = (id: AudioToolId) =>
    (restrictedMediaAllowed || (id !== "voice_changer" && id !== "dubbing"))
    && resolveToolModelCode(id, availableSet) !== null;
  const allToolIds: readonly AudioToolId[] = [
    "sfx", "music", "dialogue", "tts", "video_to_music",
    "stem_separation", "audio_isolation", "voice_changer", "voice_design", "dubbing",
  ];
  const visibleToolIds = allToolIds.filter((id) => allowedTool(id));
  const fallbackTool: AudioToolId = visibleToolIds[0] ?? "sfx";
  const validTool = urlTool && urlTool in TOOL_MODEL_CANDIDATES && allowedTool(urlTool) ? urlTool : fallbackTool;
  const [tool, setTool] = useState<AudioToolId>(validTool);
  if ((urlTool && validTool !== tool) || (visibleToolIds.length > 0 && !allowedTool(tool))) {
    setTool(validTool);
  }
  const [prompt, setPrompt] = useState("");
  const [title, setTitle] = useState("");
  const [language, setLanguage] = useState<"en" | "id">(isId ? "id" : "en");
  const [targetLang, setTargetLang] = useState("en");
  const [durationSec, setDurationSec] = useState(8);
  const [instrumental, setInstrumental] = useState(true);
  const [loopSfx, setLoopSfx] = useState(false);
  const [stemVariation, setStemVariation] = useState<"two_stems_v1" | "six_stems_v1">("two_stems_v1");
  const [videoRefId, setVideoRefId] = useState(videos[0]?.id ?? "");
  const [audioRefId, setAudioRefId] = useState(audios[0]?.id ?? "");
  const [dialogueScript, setDialogueScript] = useState(
    isId
      ? "Kael: Kita tidak punya banyak waktu lagi.\nLyra: Kalau begitu kita mulai sekarang juga!"
      : "Kael: We are running out of time.\nLyra: Then let's move right now!",
  );
  const [speakerVoices, setSpeakerVoices] = useState<Record<string, string>>({});
  const effectiveVoiceOptions: VoiceOption[] = useMemo(
    () =>
      voiceOptions.length > 0
        ? voiceOptions
        : DEFAULT_SPEAKER_VOICES.map((v) => ({ id: v, label: v, group: "curated" as const })),
    [voiceOptions],
  );
  const detectedSpeakers = useMemo(() => {
    const seen = new Map<string, string>();
    for (const rawLine of dialogueScript.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      const idx = line.indexOf(":");
      const speaker = (idx > 0 ? line.slice(0, idx).trim() : "Narrator").slice(0, 80);
      const key = speaker.toLowerCase();
      if (!seen.has(key)) seen.set(key, speaker);
      if (seen.size >= 12) break;
    }
    return Array.from(seen.entries()).map(([key, label], index) => ({
      key,
      label,
      defaultVoice:
        effectiveVoiceOptions[index % effectiveVoiceOptions.length]?.id
        ?? DEFAULT_SPEAKER_VOICES[index % DEFAULT_SPEAKER_VOICES.length]!,
    }));
  }, [dialogueScript, effectiveVoiceOptions]);
  const projectVoices = useMemo(() => effectiveVoiceOptions.filter((v) => v.group === "project"), [effectiveVoiceOptions]);
  const curatedVoices = useMemo(() => effectiveVoiceOptions.filter((v) => v.group === "curated"), [effectiveVoiceOptions]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [error, setError] = useState("");
  const [quote, setQuote] = useState<(z.infer<typeof quoteSchema>["data"] & { key: string }) | null>(null);

  if (!editable) return <p className={css.muted}>{t("readOnlyNotice")}</p>;
  if (!limits.aiVoiceGeneration) {
    return (
      <div className={css.lockedBox}>
        <h3><Icon name="lock" size={16} />{t("lockedTitle")}</h3>
        <p className={css.muted}>{t("lockedBody", { plan: planCode })}</p>
        <Link className={css.btn} href={`/${locale}/studio/billing`}>{t("openBilling")}</Link>
      </div>
    );
  }

  if (visibleToolIds.length === 0) {
    return (
      <StudioHubEmpty
        embedded
        headingLevel={3}
        icon="mic"
        title={t("audioLab.heading")}
        description={t("providerDisabled")}
      />
    );
  }

  const modelCode = resolveToolModelCode(tool, availableSet) ?? TOOL_MODEL_CANDIDATES[tool][0]!;
  const needsVideo = tool === "video_to_music" || tool === "dubbing";
  const needsAudio = tool === "stem_separation" || tool === "audio_isolation" || tool === "voice_changer";
  const consentSatisfied = provider !== "live" || consent;

  async function applyAuto() {
    if (autoBusy || busy) return;
    setAutoBusy(true);
    try {
      const surface = tool === "music" || tool === "video_to_music"
        ? "audio_music"
        : tool === "dialogue"
          ? "audio_dialogue"
          : tool === "tts" || tool === "voice_design"
            ? "audio_tts"
            : "audio_sfx";
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/smart-auto`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ surface, intentText: prompt.trim(), locale: isId ? "id" : "en" }),
      });
      if (!res.ok) return;
      const json = (await res.json()) as { data?: { suggestedPrompt?: string; durationSec?: number; rationale?: string } };
      if (json.data?.suggestedPrompt) setPrompt(json.data.suggestedPrompt);
      if (json.data?.durationSec) setDurationSec(json.data.durationSec);
      if (json.data?.rationale) notifySuccess(json.data.rationale);
    } finally {
      setAutoBusy(false);
    }
  }

  function buildParameters(): Record<string, unknown> {
    const base: Record<string, unknown> = {
      feature: "audio-lab",
      ...(title.trim() ? { title: title.trim() } : {}),
    };
    if (tool === "tts") {
      return { ...base, text: prompt.trim(), language };
    }
    if (tool === "dialogue") {
      const voiceBySpeaker = new Map<string, string>();
      const turns = dialogueScript
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 12)
        .map((line) => {
          const idx = line.indexOf(":");
          const speaker = (idx > 0 ? line.slice(0, idx).trim() : "Narrator").slice(0, 80);
          const text = (idx > 0 ? line.slice(idx + 1).trim() : line).slice(0, 600);
          const speakerKey = speaker.toLowerCase();
          let voiceId = speakerVoices[speakerKey] || voiceBySpeaker.get(speakerKey);
          if (!voiceId) {
            voiceId =
              effectiveVoiceOptions[voiceBySpeaker.size % effectiveVoiceOptions.length]?.id
              ?? DEFAULT_SPEAKER_VOICES[voiceBySpeaker.size % DEFAULT_SPEAKER_VOICES.length]!;
          }
          voiceBySpeaker.set(speakerKey, voiceId);
          return { speaker, voiceId, text };
        })
        .filter((turn) => turn.text.length > 0);
      return { ...base, text: dialogueScript.trim(), language, dialogueInputs: turns };
    }
    if (tool === "sfx") {
      return { ...base, prompt: prompt.trim(), durationSeconds: Math.max(1, Math.min(30, durationSec)), loop: loopSfx };
    }
    if (tool === "music") {
      return { ...base, prompt: prompt.trim(), durationSeconds: Math.max(10, Math.min(180, durationSec)), forceInstrumental: instrumental };
    }
    if (tool === "video_to_music") {
      return { ...base, prompt: prompt.trim() || "Match video emotion", videoReferenceId: videoRefId };
    }
    if (tool === "stem_separation") {
      return { ...base, audioReferenceId: audioRefId, stemVariation, ...(prompt.trim() ? { prompt: prompt.trim() } : {}) };
    }
    if (tool === "audio_isolation" || tool === "voice_changer") {
      return { ...base, audioReferenceId: audioRefId, ...(prompt.trim() ? { prompt: prompt.trim() } : {}) };
    }
    if (tool === "voice_design") {
      return { ...base, prompt: prompt.trim(), text: prompt.trim(), language };
    }
    // dubbing
    return { ...base, videoReferenceId: videoRefId, targetLanguage: targetLang, language };
  }

  async function requestQuote(event: FormEvent) {
    event.preventDefault();
    if (busy || !consentSatisfied) return;
    setBusy(true);
    setError("");
    setQuote(null);
    try {
      const res = await fetch("/api/v1/generation/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          universeId,
          kind: "audio",
          modelCode,
          ...(provider === "live" && consent ? { providerProcessingAccepted: true } : {}),
          parameters: buildParameters(),
          referenceVersionIds: [],
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
        const code = body?.error?.code;
        if (code === "PLAN_LIMIT_REACHED") setError(t("lockedBody", { plan: planCode }));
        else if (code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED") setError(t("providerDisabled"));
        else if (code === "CONTENT_POLICY_VIOLATION") setError(t("contentPolicyViolation"));
        else if (code === "MODERATION_UNAVAILABLE") setError(t("moderationUnavailable"));
        else if (code === "UNSUPPORTED_VOICE") setError(t("unsupportedVoice"));
        else setError(body?.error?.message || t("requestFailed"));
        return;
      }
      const parsed = quoteSchema.parse(await res.json());
      setQuote({ ...parsed.data, key: crypto.randomUUID() });
    } catch {
      setError(t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function confirmJob() {
    if (!quote?.canGenerate || busy || !consentSatisfied) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/v1/generation/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": quote.key },
        body: JSON.stringify({ quoteId: quote.quoteId, acknowledgedWarningIds: [] }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
        const code = body?.error?.code;
        if (code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED") setError(t("providerDisabled"));
        else if (code === "CONTENT_POLICY_VIOLATION") setError(t("contentPolicyViolation"));
        else if (code === "MODERATION_UNAVAILABLE") setError(t("moderationUnavailable"));
        else if (code === "UNSUPPORTED_VOICE") setError(t("unsupportedVoice"));
        else setError(body?.error?.message || t("requestFailed"));
        return;
      }
      const json = (await res.json()) as { data: { jobId: string } };
      setQuote(null);
      notifySuccess(t("jobSubmitted"));
      onJobCreated?.(json.data.jobId);
      router.refresh();
    } catch {
      notifyError(t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  const toolButtons = [
    { id: "sfx", labelKey: "audioLab.tools.sfx" },
    { id: "music", labelKey: "audioLab.tools.music" },
    { id: "dialogue", labelKey: "audioLab.tools.dialogue" },
    { id: "tts", labelKey: "audioLab.tools.tts" },
    { id: "video_to_music", labelKey: "audioLab.tools.videoToMusic" },
    { id: "stem_separation", labelKey: "audioLab.tools.stemSeparation" },
    { id: "audio_isolation", labelKey: "audioLab.tools.audioIsolation" },
    { id: "voice_changer", labelKey: "audioLab.tools.voiceChanger" },
    { id: "voice_design", labelKey: "audioLab.tools.voiceDesign" },
    { id: "dubbing", labelKey: "audioLab.tools.dubbing" },
  ] as const;

  return (
    <form className={css.card} onSubmit={requestQuote}>
      <div className={css.cardHead}>
        <h2><Icon name="mic" size={16} />{t("audioLab.heading")}</h2>
        <button type="button" className={css.chip} disabled={busy || autoBusy} onClick={() => void applyAuto()}>
          <Icon name="sparkles" size={13} />
          {autoBusy ? t("smartAutoLoading") : t("smartAutoButton")}
        </button>
      </div>
      <p className={css.muted}>{t("audioLab.description")}</p>

      <div className={css.presetRow} role="tablist" aria-label={t("audioLab.heading")}>
        {toolButtons.filter((btn) => allowedTool(btn.id)).map((btn) => (
          <button
            key={btn.id}
            type="button"
            role="tab"
            className={css.chip}
            aria-selected={tool === btn.id}
            onClick={() => {
              setTool(btn.id);
              pushLocal({ audioTool: btn.id });
              setQuote(null);
              setError("");
              if (btn.id === "music") setDurationSec(30);
              if (btn.id === "sfx") setDurationSec(6);
            }}
          >
            {t(btn.labelKey)}
          </button>
        ))}
      </div>

      {tool === "dialogue" ? (
        <>
          <label className={css.field}>
            <FieldCaption required>{t("audioLab.dialogueLabel")}</FieldCaption>
            <textarea placeholder={isId ? "Karakter: Halo, apa kabar?" : "Character: Hello, how are you?"}
              required
              rows={5}
              maxLength={3500}
              value={dialogueScript}
              disabled={busy}
              onChange={(e) => { setDialogueScript(e.target.value); setQuote(null); }}
            />
          </label>
          {detectedSpeakers.length > 0 && (
            <fieldset className={css.field}>
              <legend>{t("audioLab.speakerVoicesHeading")}</legend>
              <small className={css.muted}>{t("audioLab.speakerVoicesHint")}</small>
              <div className={css.fieldRow}>
                {detectedSpeakers.map((sp) => (
                  <label key={sp.key} className={css.field}>
                    <FieldCaption>{sp.label}</FieldCaption>
                    <select
                      aria-label={`${t("audioLab.speakerVoicesHeading")}: ${sp.label}`}
                      value={speakerVoices[sp.key] ?? sp.defaultVoice}
                      disabled={busy}
                      onChange={(e) => {
                        const chosen = e.target.value;
                        setSpeakerVoices((prev) => ({ ...prev, [sp.key]: chosen }));
                        setQuote(null);
                      }}
                    >
                      {projectVoices.length > 0 && (
                        <optgroup label={t("audioLab.projectVoicesGroup")}>
                          {projectVoices.map((v) => <option key={`p:${v.id}`} value={v.id}>{v.label}</option>)}
                        </optgroup>
                      )}
                      <optgroup label={t("audioLab.curatedVoicesGroup")}>
                        {curatedVoices.map((v) => <option key={`c:${v.id}`} value={v.id}>{v.label}</option>)}
                      </optgroup>
                    </select>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </>
      ) : (
        <label className={css.field}>
          <FieldCaption required={!needsAudio && !needsVideo}>{t("audioLab.promptLabel")}</FieldCaption>
          <textarea
            required={!needsAudio && !needsVideo}
            rows={3}
            maxLength={2500}
            value={prompt}
            disabled={busy}
            placeholder={t("audioLab.promptPlaceholder")}
            onChange={(e) => { setPrompt(e.target.value); setQuote(null); }}
          />
        </label>
      )}

      <div className={css.fieldRow}>
        <label className={css.field}>
          <FieldCaption>{t("outputTitleLabel")}</FieldCaption>
          <input placeholder={isId ? "mis. Suasana hutan" : "e.g. Forest ambience"} maxLength={120} value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} />
        </label>

        {(tool === "sfx" || tool === "music") && (
          <label className={css.field}>
            <FieldCaption>{t("audioLab.durationLabel")}</FieldCaption>
            <input placeholder={tool === "sfx" ? "6" : "30"}
              type="number"
              min={tool === "sfx" ? 1 : 10}
              max={tool === "sfx" ? 30 : 180}
              value={durationSec}
              disabled={busy}
              onChange={(e) => { setDurationSec(Number(e.target.value) || 8); setQuote(null); }}
            />
          </label>
        )}

        {(tool === "tts" || tool === "dialogue" || tool === "voice_design") && (
          <label className={css.field}>
            <FieldCaption>{t("languageLabel")}</FieldCaption>
            <select value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value as "en" | "id")}>
              <option value="en">{t("english")}</option>
              <option value="id">{t("indonesian")}</option>
            </select>
          </label>
        )}

        {tool === "stem_separation" && (
          <label className={css.field}>
            <FieldCaption>{isId ? "Mode Pemisahan Stem" : "Stem Separation Mode"}</FieldCaption>
            <select value={stemVariation} disabled={busy} onChange={(e) => { setStemVariation(e.target.value as typeof stemVariation); setQuote(null); }}>
              <option value="two_stems_v1">{isId ? "2 Stem (Vokal + Instrumental)" : "2 Stems (Vocals + Instrumental)"}</option>
              <option value="six_stems_v1">{isId ? "6 Stem (Vokal, Drum, Bass, Gitar, Piano, Lainnya)" : "6 Stems (Vocals, Drums, Bass, Guitar, Piano, Other)"}</option>
            </select>
          </label>
        )}

        {tool === "dubbing" && (
          <label className={css.field}>
            <FieldCaption>{t("audioLab.targetLanguage")}</FieldCaption>
            <select value={targetLang} disabled={busy} onChange={(e) => setTargetLang(e.target.value)}>
              <option value="en">{isId ? "Inggris (en)" : "English (en)"}</option>
              <option value="id">{isId ? "Indonesia (id)" : "Indonesian (id)"}</option>
              <option value="ja">{isId ? "Jepang (ja)" : "Japanese (ja)"}</option>
              <option value="ko">{isId ? "Korea (ko)" : "Korean (ko)"}</option>
              <option value="es">{isId ? "Spanyol (es)" : "Spanish (es)"}</option>
              <option value="fr">{isId ? "Prancis (fr)" : "French (fr)"}</option>
            </select>
          </label>
        )}
      </div>

      {tool === "music" && (
        <label className={css.checkRow}>
          <input type="checkbox" checked={instrumental} disabled={busy} onChange={(e) => setInstrumental(e.target.checked)} />
          <span>{t("audioLab.instrumentalOnly")}</span>
        </label>
      )}
      {tool === "sfx" && (
        <label className={css.checkRow}>
          <input type="checkbox" checked={loopSfx} disabled={busy} onChange={(e) => setLoopSfx(e.target.checked)} />
          <span>{t("audioLab.loopSfx")}</span>
        </label>
      )}

      {needsVideo && (
        <label className={css.field}>
          <FieldCaption required>{t("audioLab.sourceVideo")}</FieldCaption>
          {videos.length === 0 ? (
            <StudioHubEmpty
              embedded
              headingLevel={3}
              icon="video"
              title={t("audioLab.sourceVideo")}
              description={t("audioLab.noVideoHint")}
              action={<Link className={css.btn} href={`${path}/assets`}>{t("openInMedia")}</Link>}
            />
          ) : (
            <select required value={videoRefId} disabled={busy} onChange={(e) => { setVideoRefId(e.target.value); setQuote(null); }}>
              {videos.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
            </select>
          )}
        </label>
      )}

      {needsAudio && (
        <label className={css.field}>
          <FieldCaption required>{t("audioLab.sourceAudio")}</FieldCaption>
          {audios.length === 0 ? (
            <StudioHubEmpty
              embedded
              headingLevel={3}
              icon="audio"
              title={t("audioLab.sourceAudio")}
              description={t("audioLab.noAudioHint")}
              action={<Link className={css.btn} href={`${path}/assets`}>{t("openInMedia")}</Link>}
            />
          ) : (
            <select required value={audioRefId} disabled={busy} onChange={(e) => { setAudioRefId(e.target.value); setQuote(null); }}>
              {audios.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
            </select>
          )}
        </label>
      )}

      {provider === "live" && (
        <label className={css.checkRow}>
          <input type="checkbox" checked={consent} disabled={busy} required onChange={(e) => setConsent(e.target.checked)} />
          <FieldCaption required>{t("providerConsent")}</FieldCaption>
        </label>
      )}

      {error && <p className={css.errorText} role="alert">{error}</p>}

      <div className={css.actions}>
        <button
          type="submit"
          className={css.primaryBtn}
          disabled={busy || !consentSatisfied || (needsVideo && !videoRefId) || (needsAudio && !audioRefId)}
        >
          <Icon name="sparkles" size={15} />
          {t("estimateAndGenerate")}
        </button>
      </div>

      {quote && (
        <div className={css.quoteBox}>
          <dl className={css.quoteStats}>
            <div><dt>{t("costLabel")}</dt><dd>{quote.creditAmount}</dd></div>
            <div><dt>{t("availableLabel")}</dt><dd>{quote.availableCredits}</dd></div>
            <div><dt>{t("modelLabel")}</dt><dd>{quote.displayName ?? quote.modelCode}</dd></div>
          </dl>
          {!quote.canGenerate && <p className={css.errorText}>{t("insufficientCredits")}</p>}
          <div className={css.actions}>
            <button type="button" className={css.btn} disabled={busy} onClick={() => setQuote(null)}>{t("cancel")}</button>
            <button type="button" className={css.primaryBtn} disabled={busy || !quote.canGenerate} onClick={() => void confirmJob()}>
              <Icon name="check" size={14} />{t("confirmGenerate")}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
