"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { continuityWarning } from "@/modules/story/production";
import { z } from "zod";
import styles from "@/app/workspace.module.css";
import dialogs from "@/app/dialog.module.css";
import type messages from "@/messages/en.json";
import { notifyError } from "@/lib/ui/toast";
import { requestError } from "../../../studio-actions";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { ModelPicker, type SelectableAiModel } from "../ai/model-picker";
import { ReferenceGalleryPicker } from "../ai/reference-gallery-picker";
import { QuotePreFlightPanel } from "./quote-preflight-panel";
import genCss from "./generate-image.module.css";

const quoteResponse = z.object({ data: z.object({
  quoteId: z.uuid(), expiresAt: z.string(), creditAmount: z.number(),
  availableCredits: z.number(), canGenerate: z.boolean(),
  warnings: z.array(continuityWarning), prompt: z.string(), modelCode: z.string(),
  negativePrompt: z.string().optional(),
  voiceProfileCode: z.string().optional(),
  durationSeconds: z.number().nullable().optional(),
  durationPlan: z.object({
    exceedsSingleClip: z.boolean(),
    maxSingleSeconds: z.number(),
    segmentsSeconds: z.array(z.number()),
    totalSeconds: z.number(),
  }).nullable().optional(),
  contextSources: z.array(z.object({
    kind: z.string(),
    id: z.string(),
    title: z.string(),
    reason: z.string().optional(),
  })).optional(),
  recommendedReferences: z.array(z.object({
    assetId: z.string(),
    slot: z.string().optional(),
    label: z.string(),
    reason: z.string(),
  })).optional(),
  bridgeDiagnosis: z.object({
    smoothnessScore: z.number(),
    severity: z.enum(["smooth", "notice", "jump_detected"]),
    fromSceneTitle: z.string(),
    toSceneTitle: z.string(),
    issues: z.array(z.object({ code: z.string(), messageEn: z.string(), messageId: z.string() })),
  }).nullable().optional(),
  reusableAsset: z.object({
    id: z.string(),
    title: z.string(),
    assetType: z.string(),
  }).nullable().optional(),
  tokenMetrics: z.object({
    estimatedPromptTokens: z.number(),
    referenceCount: z.number(),
    compactMode: z.boolean(),
  }).optional(),
}) });

type Quote = z.infer<typeof quoteResponse>["data"];
type AspectRatio = "1:1" | "16:9" | "9:16" | "4:3" | "3:4";

export type GeneratorOptions = {
  copy: typeof messages.generation;
  images: { id: string; title: string }[];
  audioReferences?: { id: string; title: string; durationMs: number }[];
  jobsPath: string;
  provider: "mock" | "live";
  universeId: string;
  premiumAvailable?: boolean;
  shotId?: string;
  initialReference?: string;
  previousTailFrameId?: string;
  defaultAspectRatio?: AspectRatio;
  shotDurationMs?: number;
  line?: { id: string; text: string; spokenLanguage: string; voiceProfileCode: string; voiceProfileVersion: number };
  initialPrompt?: string;
};
export function GenerateImage({
  copy,
  images,
  audioReferences = [],
  jobsPath,
  provider,
  universeId,
  shotId,
  initialReference = "",
  previousTailFrameId,
  defaultAspectRatio,
  shotDurationMs,
  line,
  initialPrompt,
}: GeneratorOptions) {
  const isId = useLocale() === "id";
  const studio = useTranslations("production");
  const router = useRouter();
  const t = useTranslations("dialogs");
  const sectionRef = useRef<HTMLElement>(null);
  const [quote, setQuote] = useState<(Quote & { key: string }) | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState(line?.text ?? initialPrompt ?? "");
  const [negativePrompt, setNegativePrompt] = useState("");
  const [nativeAudio, setNativeAudio] = useState(false);
  const [audioMode, setAudioMode] = useState<"diegetic_only" | "diegetic_and_dialogue" | "full_score">("diegetic_only");
  const [videoInputMode, setVideoInputMode] = useState<"start_frame" | "start_end_frame" | "reference_ingredients" | "multi_angle_sequence" | "text_only">("start_frame");
  const [referenceRoles, setReferenceRoles] = useState<Record<string, "start_frame" | "character_face" | "character_wardrobe" | "location_bg" | "prop_detail" | "style_anchor" | "segment_anchor">>({});
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(defaultAspectRatio ?? (shotId ? "16:9" : "1:1"));
  const [durationSeconds, setDurationSeconds] = useState<number>(
    shotDurationMs ? Math.max(2, Math.min(12, Math.round(shotDurationMs / 1000))) : 5,
  );
  const [references, setReferences] = useState<string[]>(() => (initialReference ? [initialReference] : []));
  const [endReferenceId, setEndReferenceId] = useState<string>("");
  const [audioReferenceId, setAudioReferenceId] = useState("");
  const [availableModels, setAvailableModels] = useState<SelectableAiModel[]>([]);
  const [kind, setKind] = useState<"image" | "video" | "audio">(line ? "audio" : "image");
  const [selectedModelCode, setSelectedModelCode] = useState<string>(
    line ? (line.spokenLanguage.toLowerCase().startsWith("id") ? "voice-id" : "voice-en")
      : initialReference ? "image-reference" : "image-wan-standard",
  );
  const [selectedModel, setSelectedModel] = useState<SelectableAiModel | undefined>(undefined);
  const [language, setLanguage] = useState<"en" | "id">(line?.spokenLanguage.toLowerCase().startsWith("id") ? "id" : "en");
  const [autoReferences, setAutoReferences] = useState(Boolean(shotId));
  const [providerConsent, setProviderConsent] = useState(false);
  const needsAcknowledgment = quote?.warnings.some((warning) => !warning.acknowledged);
  const durationSpec = selectedModel?.capabilities?.durationSpec;
  const maxModelSeconds = durationSpec?.mode === "enum"
    ? Math.max(...(durationSpec.allowedSeconds ?? [durationSpec.defaultSeconds]))
    : (durationSpec?.maxSeconds ?? selectedModel?.durationSeconds ?? 10);
  const needsAudioReference = kind === "video" && Boolean(selectedModel?.capabilities?.requiresAudioInput);
  const isVertexVeo = selectedModel?.capabilities?.operation === "vertex_veo";
  const supportsEndFrame = Boolean(
    kind === "video"
    && selectedModel?.capabilities?.endFrameParam
    && !needsAudioReference
    && !(isVertexVeo && videoInputMode === "reference_ingredients"),
  );

  useEffect(() => {
    if (!shotId) return;
    const onUpgrade = (event: Event) => {
      const detail = (event as CustomEvent<{ shotId?: string; prompt?: string; startFrameId?: string }>).detail;
      if (!detail || detail.shotId !== shotId) return;
      setKind("video");
      setQuote(null);
      if (detail.prompt) setPrompt(detail.prompt);
      if (detail.startFrameId && images.some((img) => img.id === detail.startFrameId)) {
        setAutoReferences(false);
        setReferences([detail.startFrameId]);
      }
      const prodModel =
        availableModels.find((m) => m.kind === "video" && m.code === "video-wan-standard" && m.allowedByPlan !== false)
        ?? availableModels.find((m) => m.kind === "video" && m.code === "video-omni-flash" && m.allowedByPlan !== false)
        ?? availableModels.find((m) => m.kind === "video" && m.code !== "video-preview-4s" && m.allowedByPlan !== false)
        ?? availableModels.find((m) => m.kind === "video" && m.allowedByPlan !== false);
      setSelectedModelCode(prodModel?.code ?? "");
      setSelectedModel(prodModel);
      sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    };
    window.addEventListener("kisalora:upgrade-shot-production", onUpgrade);
    return () => window.removeEventListener("kisalora:upgrade-shot-production", onUpgrade);
  }, [shotId, availableModels, images]);

  function resetQuote() {
    setQuote(null);
    setAcknowledged(false);
    setQuoteError("");
  }

  async function estimate(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    resetQuote();
    try {
      const response = await fetch(line ? `/api/v1/dialogue/${line.id}/generate-audio` : "/api/v1/generation/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(line ? { quoteOnly: true, ...(provider === "live" && providerConsent ? { providerProcessingAccepted: true } : {}) } : {
          universeId, shotId,
          kind,
          ...(provider === "live" && providerConsent ? { providerProcessingAccepted: true } : {}),
          parameters: kind === "audio"
            ? { text: prompt, language }
            : {
                prompt,
                aspectRatio,
                ...(negativePrompt.trim() ? { negativePrompt: negativePrompt.trim() } : {}),
                ...(kind === "video" ? {
                  durationSeconds,
                  videoInputMode: supportsEndFrame && endReferenceId ? "start_end_frame" : videoInputMode,
                  generateAudio: nativeAudio && Boolean(selectedModel?.capabilities?.supportsNativeAudio),
                  ...(nativeAudio && selectedModel?.capabilities?.supportsNativeAudio ? { audioMode } : {}),
                  ...(references.length > 0 ? {
                    referenceRoles: references.slice(0, selectedModel?.maxReferences ?? 1).map((assetId, idx) => ({
                      assetId,
                      role: referenceRoles[assetId] ?? (idx === 0 && videoInputMode !== "reference_ingredients" ? "start_frame" : "character_face"),
                      label: images.find((img) => img.id === assetId)?.title,
                    })),
                  } : {}),
                  ...(supportsEndFrame && endReferenceId ? { endReferenceId } : {}),
                  ...(needsAudioReference && audioReferenceId ? { audioReferenceId } : {}),
                } : {}),
              },
          modelCode: selectedModelCode,
          ...(autoReferences && kind !== "audio" ? { referenceSelection: "auto" } : {}),
          referenceVersionIds: (kind === "image" || kind === "video")
            ? references.slice(0, selectedModel?.maxReferences ?? (kind === "video" ? 1 : 6))
            : [],
        }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        notifyError(code === "DIALOGUE_OUT_OF_RANGE" ? copy.warnings.dialogueTiming
          : code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED" ? copy.providerDisabled
          : code === "CONTENT_POLICY_VIOLATION" ? copy.contentPolicyViolation
            : code === "MODERATION_UNAVAILABLE" ? copy.moderationUnavailable
              : code === "UNSUPPORTED_VOICE" ? copy.unsupportedVoice
                : code === "VOICE_VERSION_UNAVAILABLE" || code === "UNSUPPORTED_VOICE_LANGUAGE" ? copy.voiceUnavailable : copy.failed);
        return;
      }
      const { data } = quoteResponse.parse(await response.json());
      setQuote({ ...data, key: crypto.randomUUID() });
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  async function generate() {
    if (!quote?.canGenerate || busy || (needsAcknowledgment && !acknowledged)) return;
    setBusy(true);
    setQuoteError("");
    try {
      const response = await fetch("/api/v1/generation/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": quote.key },
        body: JSON.stringify({ quoteId: quote.quoteId, acknowledgedWarningIds: acknowledged ? quote.warnings.map(({ id }) => id) : [] }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        if (code === "QUOTE_EXPIRED") {
          setQuoteError(copy.expired);
          setQuote(null);
        } else if (code === "JOB_LIMIT_REACHED") {
          setQuoteError(copy.jobLimit);
        } else if (code === "INSUFFICIENT_CREDITS") {
          setQuoteError(copy.insufficient);
        } else if (code === "STORAGE_QUOTA_EXCEEDED") {
          setQuoteError(copy.storageLimit);
        } else if (code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED") {
          setQuoteError(copy.providerDisabled);
        } else if (code === "CONTENT_POLICY_VIOLATION") {
          setQuoteError(copy.contentPolicyViolation);
        } else if (code === "MODERATION_UNAVAILABLE") {
          setQuoteError(copy.moderationUnavailable);
        } else if (code === "UNSUPPORTED_VOICE") {
          setQuoteError(copy.unsupportedVoice);
        } else {
          setQuoteError(copy.failed);
        }
        return;
      }
      resetQuote();
      if (!shotId) router.push(jobsPath);
      router.refresh();
    } catch {
      setQuoteError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  const needsReference = (selectedModel?.minReferences ?? (kind === "video" ? 1 : 0)) > 0;
  const maxAllowedRefs = kind === "video"
    ? Math.max(1, selectedModel?.maxReferences ?? 1)
    : (selectedModel?.maxReferences ?? 0) > 0
      ? selectedModel!.maxReferences!
      : Math.max(
          availableModels
            .filter((m) => m.allowedByPlan !== false)
            .reduce((best, m) => Math.max(best, m.maxReferences ?? 0), 0),
          6,
        );
  return (
    <section ref={sectionRef} className={`${styles.panel} ${styles.section}`}>
      <h2 className={styles.cardTitle}>{line ? studio("voiceGenerate") : shotId ? studio("production") : copy.title}</h2>
      <p className={styles.cardText}>{copy.simulation}</p>
      <form className={styles.form} onSubmit={estimate}>
        <label><FieldCaption required>{copy.output}</FieldCaption>
          <select disabled={busy || !!line} required value={kind} onChange={(event) => {
            const nextKind = event.target.value as "image" | "video" | "audio";
            setQuote(null);
            setReferences(initialReference ? [initialReference] : []);
            setKind(nextKind);
            setSelectedModelCode(
              nextKind === "audio" ? (language === "id" ? "voice-id" : "voice-en")
                : nextKind === "video" ? "video-preview-4s"
                  : initialReference ? "image-reference" : "image-draft",
            );
          }}>
            <option value="image">{copy.image}</option>
            <option value="video">{copy.video}</option>
            <option value="audio">{copy.voice}</option>
          </select>
        </label>
        <ModelPicker universeId={universeId}
          kind={kind}
          value={selectedModelCode}
          languageFilter={kind === "audio" ? language : undefined}
          disabled={busy || !!line}
          allowAudioInput={audioReferences.length > 0}
          onModelsLoaded={setAvailableModels}
          onChange={(code, model) => {
            setSelectedModelCode(code);
            setSelectedModel(model);
            const nextSpec = model?.capabilities?.durationSpec;
            if (nextSpec) {
              setDurationSeconds(nextSpec.defaultSeconds);
            } else if (model?.durationSeconds) {
              setDurationSeconds(model.durationSeconds);
            }
            setQuote(null);
          }}
        />
        {kind !== "audio" && (
          <div className={`${genCss.paramGrid} ${kind === "video" ? genCss.paramGridTwo : ""}`}>
            <label><FieldCaption>{isId ? "Rasio Aspek" : "Aspect Ratio"}</FieldCaption>
              <select disabled={busy} value={aspectRatio} onChange={(e) => { setAspectRatio(e.target.value as AspectRatio); setQuote(null); }}>
                <option value="16:9">{isId ? "16:9 (Layar Lebar)" : "16:9 (Widescreen)"}</option>
                <option value="9:16">{isId ? "9:16 (Vertikal)" : "9:16 (Vertical)"}</option>
                <option value="1:1">{isId ? "1:1 (Persegi)" : "1:1 (Square)"}</option>
                <option value="4:3">{isId ? "4:3 (Klasik)" : "4:3 (Classic)"}</option>
                <option value="3:4">{isId ? "3:4 (Potret)" : "3:4 (Portrait)"}</option>
              </select>
            </label>
            {kind === "video" && !needsAudioReference && (
              <label><FieldCaption>{isId ? "Durasi Video" : "Video Duration"}</FieldCaption>
                {durationSpec?.mode === "enum" && durationSpec.allowedSeconds?.length ? (
                  <div className={genCss.durationRow}>
                    {durationSpec.allowedSeconds.map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        className={`${styles.secondary} ${durationSeconds === sec ? genCss.durationBtnActive : ""}`}
                        aria-pressed={durationSeconds === sec}
                        disabled={busy}
                        onClick={() => { setDurationSeconds(sec); setQuote(null); }}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                ) : (
                  <input placeholder="5"
                    type="number"
                    min={durationSpec?.minSeconds ?? 3}
                    max={maxModelSeconds}
                    step={1}
                    disabled={busy}
                    value={durationSeconds}
                    onChange={(e) => { setDurationSeconds(Number(e.target.value) || 5); setQuote(null); }}
                  />
                )}
              </label>
            )}
          </div>
        )}
        {needsAudioReference && <label>
          <FieldCaption required>{copy.sourceAudio}</FieldCaption>
          <select required value={audioReferenceId} disabled={busy} onChange={(event) => { setAudioReferenceId(event.target.value); resetQuote(); }}>
            <option value="">{copy.chooseAudio}</option>
            {audioReferences.map((audio) => <option key={audio.id} value={audio.id}>{audio.title} · {(audio.durationMs / 1000).toFixed(1)}s</option>)}
          </select>
        </label>}
        {kind === "video" && !needsAudioReference && shotDurationMs && shotDurationMs / 1000 > maxModelSeconds && (
          <p className={styles.cardText} role="note">
            {isId
              ? `Target shot ${(shotDurationMs / 1000).toFixed(1)}d melebihi batas model (${maxModelSeconds}d). Pecah menjadi beberapa beat dan gunakan keyframe baru saat komposisi berubah.`
              : `Shot target ${(shotDurationMs / 1000).toFixed(1)}s exceeds this model's ${maxModelSeconds}s max. Split into beats and refresh the keyframe when the composition changes.`}
          </p>
        )}
        {kind === "video" && !needsAudioReference && (
          <label><FieldCaption>{isId ? "Mode Input Video" : "Video Input Mode"}</FieldCaption>
            <select disabled={busy} value={videoInputMode} onChange={(e) => {
              const nextMode = e.target.value as typeof videoInputMode;
              setVideoInputMode(nextMode);
              if (isVertexVeo && nextMode === "reference_ingredients") setEndReferenceId("");
              resetQuote();
            }}>
              <option value="start_frame">{isId ? "Start Frame (Animasi Keyframe · Anti-Duplikat)" : "Start Frame (Animate Keyframe · Anti-Duplicate)"}</option>
              <option value="start_end_frame">{isId ? "Start + End Frame (Bridge / Interpolasi)" : "Start + End Frame (Bridge / Interpolation)"}</option>
              <option value="reference_ingredients">{isId ? "Reference Ingredients (Multi-Ref / Wan R2V)" : "Reference Ingredients (Multi-Ref / Wan R2V)"}</option>
              <option value="multi_angle_sequence">{isId ? "Multi-Angle Sequence (Urutan Cut)" : "Multi-Angle Sequence (Cut Sequence)"}</option>
              <option value="text_only">{isId ? "Text Only (Tanpa Frame Awal)" : "Text Only (No Start Frame)"}</option>
            </select>
          </label>
        )}
        {kind === "video" && selectedModel?.capabilities?.supportsNativeAudio && (
          <>
            <label className={styles.checkRow}>
              <input type="checkbox" checked={nativeAudio} disabled={busy} onChange={(event) => { setNativeAudio(event.target.checked); resetQuote(); }} />
              {copy.nativeAudio}
            </label>
            {nativeAudio && (
              <label><FieldCaption>{isId ? "Mode Audio Video" : "Video Audio Mode"}</FieldCaption>
                <select disabled={busy} value={audioMode} onChange={(e) => { setAudioMode(e.target.value as typeof audioMode); resetQuote(); }}>
                  <option value="diegetic_only">{isId ? "Diegetic Foley Bersih (Tanpa Musik AI · Disarankan)" : "Clean Diegetic Foley Only (No AI Music · Recommended)"}</option>
                  <option value="diegetic_and_dialogue">{isId ? "Foley + Dialog Tertulis (Tanpa Musik AI)" : "Diegetic Foley + Scripted Dialogue (No AI Music)"}</option>
                  <option value="full_score">{isId ? "Audio Penuh (Izinkan Musik/Score)" : "Full Audio (Allow Music/Score)"}</option>
                </select>
              </label>
            )}
          </>
        )}
        {kind === "audio" && (
          <label><FieldCaption required>{copy.language}</FieldCaption>
            <select disabled={busy || !!line} required value={language} onChange={(event) => {
              setQuote(null);
              setLanguage(event.target.value as "en" | "id");
            }}>
              <option value="en">{copy.english}</option>
              <option value="id">{copy.indonesian}</option>
            </select>
          </label>
        )}
        <label><FieldCaption required>{kind === "audio" ? copy.voiceText : copy.prompt}</FieldCaption>
          <textarea disabled={busy || !!line} placeholder={kind === "audio" ? copy.voiceTextPlaceholder : copy.promptPlaceholder} required maxLength={kind === "audio" ? 4000 : 2000} value={prompt} onChange={(event) => {
            setQuote(null);
            setPrompt(event.target.value);
          }} />
        </label>
        {kind !== "audio" && (
          <details>
            <summary className={genCss.negativeSummary}>
              <FieldCaption>{isId ? "Prompt negatif" : "Negative prompt"}</FieldCaption>
            </summary>
            <textarea
              disabled={busy}
              maxLength={800}
              aria-label={isId ? "Prompt negatif" : "Negative prompt"}
              placeholder={isId ? "Hal yang dihindari: wajah berubah, kostum salah, buram..." : "Things to avoid: face drift, wrong outfit, blur..."}
              value={negativePrompt}
              onChange={(event) => { setQuote(null); setNegativePrompt(event.target.value); }}
              className={genCss.negativeInput}
            />
          </details>
        )}
        {(kind === "video" || (kind === "image" && images.length > 0)) && (
          <>
            {previousTailFrameId && (
              <div className={genCss.relayRow}>
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={busy}
                  onClick={() => {
                    setQuote(null);
                    setAutoReferences(false);
                    setReferences((prev) =>
                      prev.includes(previousTailFrameId) ? prev : [previousTailFrameId, ...prev].slice(0, maxAllowedRefs),
                    );
                  }}
                >
                  <Icon name="link" size={14} />
                  {isId ? "Relay Frame Terakhir Shot Sebelumnya" : "Relay Previous Shot Last Frame"}
                </button>
              </div>
            )}
            <ReferenceGalleryPicker
              label={copy.reference}
              images={images}
              selectedIds={references}
              max={maxAllowedRefs}
              required={needsReference && !autoReferences}
              disabled={busy}
              compact
              onChange={(nextRefs) => {
                setQuote(null);
                setAutoReferences(false);
                setReferences(nextRefs);
                if (nextRefs.length > 0 && kind === "image" && (selectedModel?.maxReferences ?? 0) === 0) {
                  // Prefer staying on the same provider to avoid cross-engine style/grain drift
                  const sameProviderRef = availableModels.find(
                    (m) => m.allowedByPlan !== false && m.provider === selectedModel?.provider && (m.maxReferences ?? 0) > 0,
                  );
                  const refCapable = sameProviderRef ?? availableModels.find((m) => m.allowedByPlan !== false && (m.maxReferences ?? 0) > 0);
                  if (refCapable) {
                    setSelectedModelCode(refCapable.code);
                    setSelectedModel(refCapable);
                  }
                }
              }}
            />
            {kind === "video" && references.length > 1 && (
              <div style={{ display: "grid", gap: 6, marginTop: 6 }}>
                {references.slice(0, maxAllowedRefs).map((refId, idx) => {
                  const title = images.find((img) => img.id === refId)?.title ?? refId.slice(0, 8);
                  const currentRole = referenceRoles[refId] ?? (idx === 0 && videoInputMode !== "reference_ingredients" ? "start_frame" : "character_face");
                  return (
                    <label key={refId} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                      <span>{`Image ${idx + 1}: ${title}`}</span>
                      <select
                        disabled={busy}
                        value={currentRole}
                        onChange={(e) => {
                          setReferenceRoles((prev) => ({
                            ...prev,
                            [refId]: e.target.value as typeof currentRole,
                          }));
                          resetQuote();
                        }}
                      >
                        <option value="start_frame">{isId ? "Frame Awal (Start Frame)" : "Start Frame"}</option>
                        <option value="character_face">{isId ? "Wajah Karakter (Face-Only)" : "Character Face (Face-Only)"}</option>
                        <option value="character_wardrobe">{isId ? "Kostum / Body Sheet" : "Character Wardrobe Sheet"}</option>
                        <option value="location_bg">{isId ? "Latar Lokasi" : "Location Background"}</option>
                        <option value="prop_detail">{isId ? "Detail Properti" : "Prop Detail"}</option>
                        <option value="style_anchor">{isId ? "Style Anchor" : "Style Anchor"}</option>
                        <option value="segment_anchor">{isId ? "Anchor Cut Multi-Angle" : "Multi-Angle Cut Anchor"}</option>
                      </select>
                    </label>
                  );
                })}
              </div>
            )}
            {supportsEndFrame && images.length > 0 && (
              <label><FieldCaption>{isId ? "Frame Akhir, komposisi kompatibel" : "End Frame, compatible composition"}</FieldCaption>
                <select disabled={busy} value={endReferenceId} onChange={(e) => { setEndReferenceId(e.target.value); setQuote(null); }}>
                  <option value="">{isId ? "Tanpa frame akhir (bebas)" : "None (unconstrained ending)"}</option>
                  {images.map((img) => (
                    <option key={img.id} value={img.id}>{img.title}</option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
        {kind !== "audio" && shotId && <label className={styles.checkRow}><input type="checkbox" checked={autoReferences} onChange={(event) => { setAutoReferences(event.target.checked); resetQuote(); }} />
          {isId ? "Pilih referensi otomatis dari shot dan karakter" : "Automatically select shot and character references"}
        </label>}
        {kind === "audio" && <p className={styles.cardText}>{line ? `${line.voiceProfileCode} · v${line.voiceProfileVersion}` : studio("voiceHelp")}</p>}
        {provider === "live" && (
          <label className={styles.checkRow}>
            <input checked={providerConsent} disabled={busy} required type="checkbox" onChange={(event) => {
              setQuote(null);
              setProviderConsent(event.target.checked);
            }} />
            <FieldCaption required>{copy.providerConsent}</FieldCaption>
          </label>
        )}
        <div className={styles.actions}>
          <button className={styles.secondary} disabled={busy || (!line && !selectedModel) || (needsAudioReference && !audioReferenceId) || (needsReference && references.length === 0 && !autoReferences)} type="submit">{copy.estimate}</button>
        </div>
        {busy && !quote && <p role="status">{copy.working}</p>}
      </form>
      <StudioActionDialog open={Boolean(quote)} title={copy.confirm} busy={busy} onClose={resetQuote}>
        {quote && (
          <>
            <dl className={dialogs.stats}>
              <div><dt>{copy.cost}</dt><dd>{quote.creditAmount}</dd></div>
              <div><dt>{copy.available}</dt><dd>{quote.availableCredits}</dd></div>
              <div><dt>{studio("quote")}</dt><dd>{quote.modelCode}</dd></div>
              {line && quote.voiceProfileCode && <div><dt>{studio("useVoice")}</dt><dd>{quote.voiceProfileCode}</dd></div>}
              {quote.canGenerate && <div><dt>{studio("afterCost")}</dt><dd>{quote.availableCredits - quote.creditAmount}</dd></div>}
            </dl>
            <QuotePreFlightPanel
              prompt={quote.prompt}
              negativePrompt={quote.negativePrompt}
              contextSources={quote.contextSources}
              recommendedReferences={quote.recommendedReferences}
              bridgeDiagnosis={quote.bridgeDiagnosis}
              durationSeconds={quote.durationSeconds}
              durationPlan={quote.durationPlan}
              reusableAsset={quote.reusableAsset}
              tokenMetrics={quote.tokenMetrics}
              promptLabel={studio("prompt")}
            />
            {!quote.canGenerate && <p className={dialogs.error}>{copy.insufficient}</p>}
            {quote.warnings.length > 0 && <ul className={dialogs.warnings}>
              {quote.warnings.map(({ id, code, before, after }) => <li key={id}>
                {code === "archivedMedia" || code === "staleProp" ? studio(code) : copy.warnings[code]} {before && after ? `${before} → ${after}` : ""}
              </li>)}
            </ul>}
            {needsAcknowledgment && <label className={dialogs.check}>
              <input type="checkbox" checked={acknowledged} disabled={busy} onChange={(event) => setAcknowledged(event.target.checked)} />
              <FieldCaption required>{copy.acknowledge}</FieldCaption>
            </label>}
          </>
        )}
        {quoteError && <p className={dialogs.error} role="alert">{quoteError}</p>}
        <div className={dialogs.actions}>
          <button autoFocus className={styles.secondary} disabled={busy} type="button" onClick={resetQuote}>
            {t("cancel")}
          </button>
          <button className={styles.primary} disabled={busy || !quote?.canGenerate || (needsAcknowledgment && !acknowledged)}
            type="button" onClick={generate}>
            {busy ? copy.working : copy.confirm}
          </button>
        </div>
      </StudioActionDialog>
    </section>
  );
}
