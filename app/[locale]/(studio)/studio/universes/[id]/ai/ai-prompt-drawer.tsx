"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Icon } from "@/app/studio-icon";
import { MediaPreviewSkeleton } from "@/app/studio-skeletons";
import { useInputQuote } from "@/lib/ui/use-input-quote";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { LipSyncWarnings } from "@/app/lip-sync-warnings";
import { continuityWarning } from "@/modules/story/production";
import { terminalStatuses, type GenerationFeature } from "@/modules/generation/contracts";
import type { PlanLimits } from "@/modules/plans/catalog";
import { ModelPicker, type SelectableAiModel } from "./model-picker";
import { ReferenceGalleryPicker } from "./reference-gallery-picker";
import css from "./ai-studio.module.css";

const contextSourceSchema = z.object({
  kind: z.string(),
  id: z.string(),
  title: z.string(),
  reason: z.string().optional(),
});

const quoteSchema = z.object({
  data: z.object({
    quoteId: z.uuid(),
    expiresAt: z.string(),
    creditAmount: z.number(),
    availableCredits: z.number(),
    canGenerate: z.boolean(),
    warnings: z.array(continuityWarning).default([]),
    prompt: z.string(),
    negativePrompt: z.string().optional(),
    contextSources: z.array(contextSourceSchema).optional(),
    recommendedReferences: z.array(z.object({ assetId: z.string(), label: z.string() })).optional(),
    modelCode: z.string(),
    displayName: z.string().optional(),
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
  }),
});

const jobSchema = z.object({
  data: z.object({
    id: z.uuid(),
    status: z.enum(["QUEUED", "PROCESSING", "SAVING", "COMPLETED", "FAILED", "CANCELLED", "RECONCILIATION"]),
    modelCode: z.string(),
    assetId: z.uuid().nullable(),
    errorCode: z.string().nullable(),
    provider: z.enum(["mock", "elevenlabs", "vertex", "alibaba", "nexabot", "openrouter", "direct"]),
  }),
});

export type TrackedJob = z.infer<typeof jobSchema>["data"];
type MediaKind = "image" | "video" | "audio";

export type AiPromptWorkbenchProps = {
  universeId: string;
  path: string;
  planCode: string;
  limits: PlanLimits;
  provider: "mock" | "live";
  editable: boolean;
  images: Array<{ id: string; title: string }>;
  feature?: GenerationFeature;
  fixedKind?: MediaKind;
  initialKind?: MediaKind;
  initialPrompt?: string;
  externalPrompt?: string;
  initialTitle?: string;
  initialReference?: string;
  externalReferences?: string[];
  characterVersionId?: string;
  locationVersionId?: string;
  worldRecordId?: string;
  storyId?: string;
  sceneId?: string;
  defaultLanguage?: string;
  targetSlot?: string;
  autoPromptText?: string;
  compact?: boolean;
  inDialog?: boolean;
  promptExpandAvailable?: boolean;
  applyLabel?: string;
  onPromptChange?: (prompt: string) => void;
  onReferencesChange?: (references: string[]) => void;
  onReferenceLimitChange?: (limit: number) => void;
  onJobCreated?: (jobId: string) => void;
  onAssetApproved?: (assetId: string, kind: MediaKind) => Promise<void> | void;
  onSwitchToImage?: () => void;
};

export function AiPromptWorkbench({
  universeId,
  path,
  planCode,
  limits,
  provider,
  editable,
  images,
  feature = "general",
  fixedKind,
  initialKind = "image",
  initialPrompt = "",
  externalPrompt,
  initialTitle = "",
  initialReference = "",
  externalReferences,
  characterVersionId,
  locationVersionId,
  worldRecordId,
  storyId,
  sceneId,
  defaultLanguage,
  targetSlot,
  autoPromptText,
  compact = false,
  inDialog = false,
  promptExpandAvailable = true,
  applyLabel,
  onPromptChange,
  onReferencesChange,
  onReferenceLimitChange,
  onJobCreated,
  onAssetApproved,
  onSwitchToImage,
}: AiPromptWorkbenchProps) {
  const locale = useLocale();
  const isId = locale === "id";
  const t = useTranslations("aiStudio");
  const generation = useTranslations("generation");
  const router = useRouter();
  const [kind, setKind] = useState<MediaKind>(fixedKind ?? initialKind);
  const [prompt, setPrompt] = useState(externalPrompt ?? initialPrompt);
  const [title, setTitle] = useState(initialTitle);
  const [references, setReferences] = useState<string[]>(() => (
    externalReferences ?? (initialReference ? [initialReference] : [])
  ));
  const [prevExternalPrompt, setPrevExternalPrompt] = useState(externalPrompt);
  const externalRefsKey = externalReferences ? externalReferences.join(",") : null;
  const [prevExternalRefsKey, setPrevExternalRefsKey] = useState(externalRefsKey);
  const [availableModels, setAvailableModels] = useState<SelectableAiModel[]>([]);
  const [selectedModelCode, setSelectedModelCode] = useState<string>(
    (fixedKind ?? initialKind) === "audio"
      ? locale === "id" ? "voice-id" : "voice-en"
      : (fixedKind ?? initialKind) === "video"
        ? "video-preview-4s"
        : (externalReferences?.length || initialReference) ? "image-reference" : "image-wan-standard",
  );
  const selectedModel = availableModels.find((model) => model.code === selectedModelCode);

  if (externalPrompt !== undefined && externalPrompt !== prevExternalPrompt) {
    setPrevExternalPrompt(externalPrompt);
    if (externalPrompt !== prompt) {
      setPrompt(externalPrompt);
    }
  }

  if (externalRefsKey !== null && externalRefsKey !== prevExternalRefsKey) {
    setPrevExternalRefsKey(externalRefsKey);
    const nextRefs = externalReferences ?? [];
    if (nextRefs.join(",") !== references.join(",")) {
      setReferences(nextRefs);
      if (nextRefs.length > 0 && (fixedKind ?? kind) === "image" && (selectedModel?.maxReferences ?? 0) === 0) {
        const refCapable = availableModels.find(
          (m) => m.allowedByPlan !== false && (m.maxReferences ?? 0) >= nextRefs.length,
        ) ?? availableModels.find((m) => m.allowedByPlan !== false && (m.maxReferences ?? 0) > 0);
        if (refCapable) {
          setSelectedModelCode(refCapable.code);
        }
      }
    }
  }
  const initialCreativeLang: "en" | "id" = (defaultLanguage ?? locale).toLowerCase().startsWith("id") ? "id" : "en";
  const [aspectRatio, setAspectRatio] = useState<"1:1" | "16:9" | "9:16" | "4:3" | "3:4">("16:9");
  const [locationMultiAngle, setLocationMultiAngle] = useState(false);
  const [grayClayStep, setGrayClayStep] = useState<"" | "clay" | "textured">("");
  const [expandingPrompt, setExpandingPrompt] = useState(false);
  const [durationSeconds, setDurationSeconds] = useState<number>(4);
  const [resolution, setResolution] = useState<"480p" | "720p" | "1080p" | "1K" | "2K" | "4K" | "">("");
  const [nativeAudio, setNativeAudio] = useState(false);
  const [audioMode, setAudioMode] = useState<"diegetic_only" | "diegetic_and_dialogue" | "full_score">("diegetic_only");
  const [videoInputMode, setVideoInputMode] = useState<"start_frame" | "start_end_frame" | "reference_ingredients" | "multi_angle_sequence" | "text_only">("start_frame");
  const [acknowledgedQuoteId, setAcknowledgedQuoteId] = useState<string | null>(null);
  const [language, setLanguage] = useState<"en" | "id">(initialCreativeLang);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activeJob, setActiveJob] = useState<TrackedJob | null>(null);
  const [approving, setApproving] = useState(false);
  const [approvedIds, setApprovedIds] = useState<Set<string>>(() => new Set());

  const activeKind = fixedKind ?? kind;
  const referenceLimit = activeKind === "audio" ? 0 : selectedModel?.maxReferences ?? (activeKind === "video" ? 1 : 6);
  const tooManyReferences = activeKind !== "audio" && references.length > referenceLimit;
  const allowedRatios = selectedModel?.capabilities?.supportedAspectRatios ?? ["16:9", "9:16", "1:1", "4:3", "3:4"];
  useEffect(() => { onReferenceLimitChange?.(referenceLimit); }, [onReferenceLimitChange, referenceLimit]);
  const [quote, setQuote] = useInputQuote<z.infer<typeof quoteSchema>["data"] & { key: string }>(JSON.stringify({
    universeId, activeKind, selectedModelCode, prompt, title, references, aspectRatio, locationMultiAngle, grayClayStep, durationSeconds, resolution, nativeAudio, audioMode, videoInputMode,
    language, provider, consent, feature, characterVersionId, locationVersionId, worldRecordId, storyId,
    sceneId, targetSlot, modelReferenceLimit: selectedModel?.maxReferences, supportedRatios: allowedRatios, editable,
  }));
  const consentSatisfied = provider !== "live" || consent;
  const [autoBusy, setAutoBusy] = useState(false);

  async function expandPromptForModel() {
    if (expandingPrompt || busy || !prompt.trim() || !selectedModelCode || activeKind === "audio") return;
    setExpandingPrompt(true);
    try {
      const res = await fetch("/api/v1/generation/expand-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelCode: selectedModelCode,
          kind: activeKind,
          brief: prompt.trim(),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = body?.error?.code;
        notifyError(
          code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? t("providerDisabled")
            : (isId ? "Gagal mengoptimalkan prompt untuk model ini." : "Failed to expand prompt for this model."),
        );
        return;
      }
      const json = (await res.json()) as { data?: { expandedPrompt?: string; family?: string } };
      if (json.data?.expandedPrompt) {
        updatePrompt(json.data.expandedPrompt);
        notifySuccess(
          isId
            ? `Prompt dioptimalkan untuk grammar ${json.data.family ?? selectedModelCode}!`
            : `Prompt adapted for ${json.data.family ?? selectedModelCode} grammar!`,
        );
      }
    } finally {
      setExpandingPrompt(false);
    }
  }

  async function applySmartAuto() {
    if (autoBusy || busy) return;
    setAutoBusy(true);
    try {
      const surface = activeKind === "video" ? "video" : activeKind === "audio" ? "audio_tts" : "image";
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/smart-auto`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ surface, intentText: prompt.trim(), locale: isId ? "id" : "en" }),
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        data?: {
          modelCode?: string | null;
          aspectRatio?: string;
          durationSec?: number;
          suggestedPrompt?: string;
          rationale?: string;
        };
      };
      const rec = json.data;
      if (!rec) return;
      if (rec.modelCode) setSelectedModelCode(rec.modelCode);
      if (rec.aspectRatio && allowedRatios.includes(rec.aspectRatio as typeof aspectRatio)) {
        setAspectRatio(rec.aspectRatio as typeof aspectRatio);
      }
      if (rec.durationSec && activeKind === "video") setDurationSeconds(rec.durationSec);
      if (rec.suggestedPrompt && !prompt.trim()) updatePrompt(rec.suggestedPrompt);
      if (rec.rationale) notifySuccess(rec.rationale);
    } finally {
      setAutoBusy(false);
    }
  }
  const pendingWarnings = quote?.warnings.filter((warning) => !warning.acknowledged) ?? [];
  const warningsAccepted = pendingWarnings.length === 0 || acknowledgedQuoteId === quote?.quoteId;

  const featureAllowed = (() => {
    if (activeKind === "image") {
      if (!limits.aiImageGeneration) return false;
      if (feature === "character" && !limits.aiCharacterStudio) return false;
      if ((feature === "world" || feature === "place") && !limits.aiWorldStudio) return false;
      return true;
    }
    if (activeKind === "audio") return limits.aiVoiceGeneration;
    if (activeKind === "video") return limits.standardVideo;
    return true;
  })();

  const activeJobId = activeJob?.id ?? null;
  const activeJobStatus = activeJob?.status ?? null;

  useEffect(() => {
    if (!activeJobId || !activeJobStatus || terminalStatuses.has(activeJobStatus)) return;
    const controller = new AbortController();
    let timer: number | undefined;

    async function poll() {
      try {
        const res = await fetch(`/api/v1/generation/jobs/${activeJobId}`, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!res.ok) {
          timer = window.setTimeout(() => void poll(), 2000);
          return;
        }
        const parsed = jobSchema.safeParse(await res.json());
        if (controller.signal.aborted) return;
        if (!parsed.success) {
          timer = window.setTimeout(() => void poll(), 2000);
          return;
        }
        setActiveJob(parsed.data.data);
        if (parsed.data.data.status === "COMPLETED") {
          notifySuccess(t("jobCompleted"));
          router.refresh();
          return;
        }
        if (parsed.data.data.status === "FAILED") {
          notifyError(t("requestFailed"));
          return;
        }
        if (terminalStatuses.has(parsed.data.data.status)) {
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      timer = window.setTimeout(() => void poll(), 2000);
    }

    timer = window.setTimeout(() => void poll(), 2000);
    return () => {
      controller.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [activeJobId, activeJobStatus, router, t]);

  function updatePrompt(next: string) {
    setPrompt(next);
    setQuote(null);
    setError("");
    onPromptChange?.(next);
  }

  function updateReferences(nextRefs: string[]) {
    setReferences(nextRefs);
    setQuote(null);
    setError("");
    onReferencesChange?.(nextRefs);
    if (nextRefs.length > 0 && activeKind === "image" && (selectedModel?.maxReferences ?? 0) === 0) {
      // Stay within the same provider first to prevent cross-engine style/palette drift
      const sameProvider = availableModels.find(
        (m) => m.allowedByPlan !== false && m.provider === selectedModel?.provider && (m.maxReferences ?? 0) >= nextRefs.length,
      ) ?? availableModels.find(
        (m) => m.allowedByPlan !== false && m.provider === selectedModel?.provider && (m.maxReferences ?? 0) > 0,
      );
      const refCapable = sameProvider ?? availableModels.find(
        (m) => m.allowedByPlan !== false && (m.maxReferences ?? 0) >= nextRefs.length,
      ) ?? availableModels.find((m) => m.allowedByPlan !== false && (m.maxReferences ?? 0) > 0);
      if (refCapable) {
        setSelectedModelCode(refCapable.code);
      }
    }
  }

  const hasEntityContext = Boolean(characterVersionId || locationVersionId || worldRecordId || storyId || sceneId || targetSlot);

  async function requestQuote(event: FormEvent) {
    event.preventDefault();
    if (busy || !editable || !consentSatisfied || tooManyReferences || !selectedModel || (!prompt.trim() && !hasEntityContext)) return;
    setBusy(true);
    setError("");
    setQuote(null);
    try {
      const modelCode = selectedModelCode || selectedModel.code;

      const parameters = activeKind === "audio"
        ? { text: prompt.trim(), language, feature, ...(title.trim() ? { title: title.trim() } : {}) }
        : {
            ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
            feature,
            aspectRatio: locationMultiAngle ? "16:9" : (allowedRatios.includes(aspectRatio) ? aspectRatio : allowedRatios[0]),
            ...(resolution ? { resolution } : {}),
            ...(locationMultiAngle && feature === "place" && activeKind === "image" ? { locationMultiAngle: true } : {}),
            ...(grayClayStep && feature === "place" && activeKind === "image" ? { grayClayStep } : {}),
            ...(activeKind === "video" ? {
              durationSeconds,
              videoInputMode,
              generateAudio: nativeAudio && Boolean(selectedModel?.capabilities?.supportsNativeAudio),
              ...(nativeAudio && selectedModel?.capabilities?.supportsNativeAudio ? { audioMode } : {}),
            } : {}),
            ...(title.trim() ? { title: title.trim() } : {}),
            ...(characterVersionId ? { characterVersionId } : {}),
            ...(locationVersionId ? { locationVersionId } : {}),
            ...(worldRecordId ? { worldRecordId } : {}),
            ...(storyId ? { storyId } : {}),
            ...(sceneId ? { sceneId } : {}),
            ...(targetSlot ? { targetSlot } : {}),
          };

      const maxAllowedRefs = activeKind === "audio"
        ? 0
        : selectedModel?.maxReferences ?? (activeKind === "video" ? 1 : 6);
      const effectiveRefs = maxAllowedRefs > 0 ? references : [];

      const response = await fetch("/api/v1/generation/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          universeId,
          kind: activeKind,
          modelCode,
          ...(provider === "live" && consent ? { providerProcessingAccepted: true } : {}),
          parameters,
          ...(hasEntityContext && !effectiveRefs.length && activeKind !== "audio" ? { referenceSelection: "auto" } : {}),
          referenceVersionIds: effectiveRefs,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
        const code = body?.error?.code;
        if (code === "PLAN_LIMIT_REACHED") {
          setError(t("lockedBody", { plan: planCode }));
        } else if (code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED") {
          setError(t("providerDisabled"));
        } else if (code === "CONTENT_POLICY_VIOLATION") {
          setError(t("contentPolicyViolation"));
        } else if (code === "MODERATION_UNAVAILABLE") {
          setError(t("moderationUnavailable"));
        } else if (code === "UNSUPPORTED_VOICE") {
          setError(t("unsupportedVoice"));
        } else {
          setError(body?.error?.message || t("requestFailed"));
        }
        return;
      }
      const parsed = quoteSchema.parse(await response.json());
      setQuote({ ...parsed.data, key: crypto.randomUUID() });
    } catch {
      setError(t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function confirmGeneration() {
    if (!quote || !quote.canGenerate || busy || !editable || !consentSatisfied || !warningsAccepted) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/generation/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": quote.key },
        body: JSON.stringify({ quoteId: quote.quoteId, acknowledgedWarningIds: pendingWarnings.map((warning) => warning.id) }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
        const code = body?.error?.code;
        if (code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED") {
          setError(t("providerDisabled"));
        } else if (code === "CONTENT_POLICY_VIOLATION") {
          setError(t("contentPolicyViolation"));
        } else if (code === "MODERATION_UNAVAILABLE") {
          setError(t("moderationUnavailable"));
        } else if (code === "UNSUPPORTED_VOICE") {
          setError(t("unsupportedVoice"));
        } else {
          setError(body?.error?.message || t("requestFailed"));
        }
        return;
      }
      const json = (await response.json()) as { data: { jobId: string; status: TrackedJob["status"] } };
      setActiveJob({
        id: json.data.jobId,
        status: json.data.status,
        modelCode: quote.modelCode,
        assetId: null,
        errorCode: null,
        provider: provider === "mock" ? "mock" : ((selectedModel?.provider as TrackedJob["provider"]) ?? "alibaba"),
      });
      setQuote(null);
      notifySuccess(t("jobSubmitted"));
      onJobCreated?.(json.data.jobId);
      router.refresh();
    } catch {
      setError(t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function approveAndApply(assetId: string) {
    if (approving) return;
    setApproving(true);
    try {
      if (!approvedIds.has(assetId)) {
        const res = await fetch(`/api/v1/asset-versions/${assetId}/approve`, { method: "POST" });
        if (!res.ok) {
          notifyError(t("approveFailed"));
          return;
        }
        setApprovedIds((prev) => new Set(prev).add(assetId));
      }
      if (onAssetApproved) {
        await onAssetApproved(assetId, activeKind);
      } else {
        notifySuccess(t("approvedBadge"));
      }
      router.refresh();
    } finally {
      setApproving(false);
    }
  }

  if (!editable) {
    return <p className={css.muted}>{t("readOnlyNotice")}</p>;
  }

  if (!featureAllowed) {
    return (
      <div className={css.lockedBox}>
        <h3><Icon name="lock" size={16} />{t("lockedTitle")}</h3>
        <p className={css.muted}>{t("lockedBody", { plan: planCode })}</p>
        <Link className={css.btn} href={`/${locale}/studio/billing`}>
          <Icon name="sparkles" size={15} />{t("openBilling")}
        </Link>
      </div>
    );
  }

  const minRefs = selectedModel?.minReferences ?? (activeKind === "video" ? 1 : 0);
  const allowedMaxRefs = availableModels
    .filter((m) => m.allowedByPlan !== false)
    .reduce((best, m) => Math.max(best, m.maxReferences ?? 0), 0);
  const pickerMaxRefs = activeKind === "video"
    ? Math.max(1, selectedModel?.maxReferences ?? 1)
    : (selectedModel?.maxReferences ?? 0) > 0
      ? selectedModel!.maxReferences!
      : Math.max(allowedMaxRefs, 6);
  const needsReference = minRefs > 0;
  const mediaSrc = activeJob?.assetId ? `/api/v1/assets/${activeJob.assetId}/content` : null;

  return (
    <div className={compact ? css.compactWorkbench : css.formGrid}>
      <form className={compact ? css.formGrid : inDialog ? css.dialogForm : css.card} onSubmit={requestQuote}>
        {!fixedKind && (
          <div className={css.tabs} role="group">
            {(["image", "video", "audio"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className={css.tab}
                aria-pressed={activeKind === mode}
                onClick={() => {
                  setKind(mode);
                  setQuote(null);
                  setError("");
                  setSelectedModelCode("");
                  setResolution("");
                }}
              >
                <Icon name={mode === "image" ? "image" : mode === "video" ? "film" : "mic"} size={14} />
                {t(`tabs.${mode === "audio" ? "voice" : mode}`)}
              </button>
            ))}
          </div>
        )}

        <ModelPicker universeId={universeId}
          kind={activeKind}
          value={selectedModelCode}
          languageFilter={activeKind === "audio" ? language : undefined}
          disabled={busy}
          onModelsLoaded={setAvailableModels}
          onChange={(code, model) => {
            setSelectedModelCode(code);
            setResolution("");
            const nextSpec = model?.capabilities?.durationSpec;
            if (code === "video-happywan-draft" && planCode === "explorer") {
              setDurationSeconds(3);
            } else if (nextSpec) {
              setDurationSeconds(nextSpec.defaultSeconds);
            } else if (model?.durationSeconds) {
              setDurationSeconds(model.durationSeconds);
            }
            setQuote(null);
            const ratios = model?.capabilities?.supportedAspectRatios;
            if (ratios?.length && !ratios.includes(aspectRatio)) setAspectRatio(ratios[0]);
          }}
        />

        <div className={`${css.actions} ${css.actionsStart}`}>
          <button
            type="button"
            className={css.chip}
            disabled={busy || autoBusy}
            onClick={() => void applySmartAuto()}
          >
            <Icon name="sparkles" size={13} />
            {autoBusy ? t("smartAutoLoading") : t("smartAutoButton")}
          </button>
          {autoPromptText && (
            <button type="button" className={css.chip} onClick={() => updatePrompt(autoPromptText)}>
              <Icon name="sparkles" size={13} />{t("autoPrompt")}
            </button>
          )}
          {activeKind !== "audio" && promptExpandAvailable && (
            <button
              type="button"
              className={css.chip}
              disabled={busy || expandingPrompt || !prompt.trim() || !selectedModel}
              onClick={() => void expandPromptForModel()}
            >
              <Icon name="sparkles" size={13} />
              {expandingPrompt
                ? (isId ? "Mengadaptasi..." : "Adapting...")
                : (isId ? "Adaptasi Grammar Model" : "Expand for Model Skill")}
            </button>
          )}
        </div>

        <label className={css.field}>
          <FieldCaption required={activeKind === "audio" || !hasEntityContext}>
            {activeKind === "audio" ? t("voiceTextLabel") : t("promptLabel")}
          </FieldCaption>
          <textarea
            required={activeKind === "audio" || !hasEntityContext}
            disabled={busy || !selectedModel}
            maxLength={activeKind === "audio" ? 4000 : 2000}
            placeholder={activeKind === "audio" ? t("voiceTextPlaceholder") : t("promptPlaceholder")}
            value={prompt}
            onChange={(e) => updatePrompt(e.target.value)}
          />
        </label>

        <div className={css.fieldRow}>
          {!compact && (
            <label className={css.field}>
              <FieldCaption>{t("outputTitleLabel")}</FieldCaption>
              <input
                maxLength={120}
                disabled={busy || !selectedModel}
                placeholder={t("outputTitlePlaceholder")}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
          )}

          {(activeKind === "image" || activeKind === "video") && (
            <label className={css.field}>
              <FieldCaption>{isId ? "Rasio Aspek" : "Aspect Ratio"}</FieldCaption>
              <select value={allowedRatios.includes(aspectRatio) ? aspectRatio : allowedRatios[0]} disabled={busy} onChange={(e) => { setAspectRatio(e.target.value as typeof aspectRatio); setQuote(null); }}>
                {allowedRatios.map((ratio) => <option key={ratio} value={ratio}>{ratio}</option>)}
              </select>
            </label>
          )}

          {activeKind === "image" && selectedModel?.capabilities?.resolutionPricing && Object.keys(selectedModel.capabilities.resolutionPricing).length > 1 && (
            <label className={css.field}>
              <FieldCaption>{isId ? "Resolusi" : "Resolution"}</FieldCaption>
              <select
                value={resolution || Object.keys(selectedModel.capabilities.resolutionPricing)[0] || "1K"}
                disabled={busy}
                onChange={(e) => { setResolution(e.target.value as typeof resolution); setQuote(null); }}
              >
                {Object.entries(selectedModel.capabilities.resolutionPricing).map(([tier, tierPricing]) => (
                  <option key={tier} value={tier}>
                    {tier} ({(tierPricing as { credits?: number }).credits ?? selectedModel.credits} cr)
                  </option>
                ))}
              </select>
            </label>
          )}

          {activeKind === "video" && selectedModel?.capabilities?.videoRateByResolution && Object.keys(selectedModel.capabilities.videoRateByResolution).length > 1 && (
            <label className={css.field}>
              <FieldCaption>{isId ? "Resolusi" : "Resolution"}</FieldCaption>
              <select
                value={resolution || Object.keys(selectedModel.capabilities.videoRateByResolution)[0] || "720p"}
                disabled={busy}
                onChange={(e) => { setResolution(e.target.value as typeof resolution); setQuote(null); }}
              >
                {Object.keys(selectedModel.capabilities.videoRateByResolution).map((res) => (
                  <option key={res} value={res}>{res}</option>
                ))}
              </select>
            </label>
          )}

          {activeKind === "video" && (
            <label className={css.field}>
              <FieldCaption>{isId ? "Durasi (dtk)" : "Duration (s)"}</FieldCaption>
              {selectedModel?.capabilities?.durationSpec?.mode === "enum" && selectedModel.capabilities.durationSpec.allowedSeconds?.length ? (
                <select value={durationSeconds} disabled={busy} onChange={(e) => { setDurationSeconds(Number(e.target.value)); setQuote(null); }}>
                  {selectedModel.capabilities.durationSpec.allowedSeconds.map((s) => (
                    <option key={s} value={s}>{s}s</option>
                  ))}
                </select>
              ) : (
                <input placeholder="5"
                  type="number"
                  min={selectedModel?.capabilities?.durationSpec?.minSeconds ?? 3}
                  max={selectedModel?.capabilities?.durationSpec?.maxSeconds ?? selectedModel?.durationSeconds ?? 10}
                  value={durationSeconds}
                  disabled={busy}
                  onChange={(e) => { setDurationSeconds(Number(e.target.value) || 5); setQuote(null); }}
                />
              )}
            </label>
          )}

          {activeKind === "video" && (
            <label className={css.field}>
              <FieldCaption>{isId ? "Mode Input Video" : "Video Input Mode"}</FieldCaption>
              <select value={videoInputMode} disabled={busy} onChange={(e) => { setVideoInputMode(e.target.value as typeof videoInputMode); setQuote(null); }}>
                <option value="start_frame">{isId ? "Start Frame (Anti-Duplikat)" : "Start Frame (Anti-Duplicate)"}</option>
                <option value="start_end_frame">{isId ? "Start + End Frame" : "Start + End Frame"}</option>
                <option value="reference_ingredients">{isId ? "Reference Ingredients (Multi-Ref / R2V)" : "Reference Ingredients (Multi-Ref / R2V)"}</option>
                <option value="multi_angle_sequence">{isId ? "Multi-Angle Sequence" : "Multi-Angle Sequence"}</option>
                <option value="text_only">{isId ? "Text Only" : "Text Only"}</option>
              </select>
            </label>
          )}

          {activeKind === "video" && selectedModel?.capabilities?.supportsNativeAudio && (
            <>
              <label className={`${css.checkRow} ${css.spanFull}`}>
                <input type="checkbox" checked={nativeAudio} disabled={busy} onChange={(event) => { setNativeAudio(event.target.checked); setQuote(null); }} />
                <span>{generation("nativeAudio")}</span>
              </label>
              {nativeAudio && (
                <label className={`${css.field} ${css.spanFull}`}>
                  <FieldCaption>{isId ? "Mode Audio Video" : "Video Audio Mode"}</FieldCaption>
                  <select value={audioMode} disabled={busy} onChange={(e) => { setAudioMode(e.target.value as typeof audioMode); setQuote(null); }}>
                    <option value="diegetic_only">{isId ? "Diegetic Foley Bersih (Tanpa Musik AI · Disarankan)" : "Clean Diegetic Foley Only (No AI Music · Recommended)"}</option>
                    <option value="diegetic_and_dialogue">{isId ? "Foley + Dialog Tertulis (Tanpa Musik AI)" : "Diegetic Foley + Scripted Dialogue (No AI Music)"}</option>
                    <option value="full_score">{isId ? "Audio Penuh (Izinkan Musik)" : "Full Audio (Allow Music)"}</option>
                  </select>
                </label>
              )}
            </>
          )}
          {activeKind === "image" && feature === "place" && (
            <>
              <label className={`${css.checkRow} ${css.spanFull}`}>
                <input
                  type="checkbox"
                  checked={locationMultiAngle}
                  disabled={busy}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setLocationMultiAngle(checked);
                    if (checked) setAspectRatio("16:9");
                    setQuote(null);
                  }}
                />
                <span>
                  {isId
                    ? "Multi-Angle Location Sheet (1 Gambar 16:9: Wide + Interior + Pencahayaan)"
                    : "Multi-Angle Location Sheet (1 Image 16:9: Wide + Interior + Lighting)"}
                </span>
              </label>
              <label className={`${css.field} ${css.spanFull}`}>
                <FieldCaption>{isId ? "Alur Gray-Clay → Tekstur (Anti-Plastik)" : "Gray-Clay → Swatch Workflow (Anti-Plastic)"}</FieldCaption>
                <select
                  value={grayClayStep}
                  disabled={busy}
                  onChange={(e) => {
                    setGrayClayStep(e.target.value as "" | "clay" | "textured");
                    setQuote(null);
                  }}
                >
                  <option value="">{isId ? "Langsung Render Penuh" : "Direct Full Render"}</option>
                  <option value="clay">{isId ? "Tahap 1: Layout Gray-Clay 3/4 Polos (Kunci Ruang 3D)" : "Step 1: Pure Gray-Clay 3/4 Layout (Lock 3D Space)"}</option>
                  <option value="textured">{isId ? "Tahap 2: Terapkan Tekstur Material dari Referensi Clay" : "Step 2: Apply Material Swatches over Gray-Clay Ref"}</option>
                </select>
              </label>
            </>
          )}
          {activeKind === "audio" && (
            <label className={css.field}>
              <FieldCaption required>{t("languageLabel")}</FieldCaption>
              <select required value={language} disabled={busy} onChange={(e) => { setLanguage(e.target.value as "en" | "id"); setQuote(null); }}>
                <option value="id">{t("indonesian")}</option>
                <option value="en">{t("english")}</option>
              </select>
            </label>
          )}
        </div>

        {activeKind !== "audio" && (
          <ReferenceGalleryPicker
            label={t("referenceLabel")}
            images={images}
            selectedIds={references}
            max={pickerMaxRefs}
            required={needsReference}
            disabled={busy}
            compact={compact}
            hint={
              activeKind === "image" && (selectedModel?.maxReferences ?? 0) === 0
                ? isId
                  ? "Memilih gambar referensi akan otomatis beralih ke model gambar yang mendukung referensi."
                  : "Selecting reference images will automatically switch to a reference-capable image model."
                : undefined
            }
            onChange={updateReferences}
          />
        )}

        {activeKind === "video" && images.length === 0 && (
          <div className={css.lockedBox}>
            <p className={css.muted}>{t("videoReferenceHint")}</p>
            {onSwitchToImage && (
              <button type="button" className={css.btn} onClick={onSwitchToImage}>
                <Icon name="image" size={14} />{t("goToImageTab")}
              </button>
            )}
          </div>
        )}

        {provider === "live" && (
          <label className={css.checkRow}>
            <input type="checkbox" checked={consent} disabled={busy} required onChange={(e) => setConsent(e.target.checked)} />
            <FieldCaption required>{t("providerConsent")}</FieldCaption>
          </label>
        )}

        {activeKind === "video" && <p className={css.muted}><Link href={`${path}/stories`}>{t("lipSyncSeparate")}</Link></p>}
        {tooManyReferences && <p role="alert" className={css.errorText}>{t("referenceLimitExceeded", { max: referenceLimit })}</p>}
        {error && <p className={css.errorText} role="alert">{error}</p>}

        <div className={css.actions}>
          <button
            type="submit"
            className={css.primaryBtn}
            disabled={busy || !consentSatisfied || tooManyReferences || !selectedModel || (!prompt.trim() && !hasEntityContext) || (needsReference && references.length === 0 && !hasEntityContext)}
          >
            <Icon name="sparkles" size={15} />
            {t("estimateAndGenerate")}
          </button>
        </div>

        {quote && (
          <div className={css.quoteBox}>
            {quote.reusableAsset && (
              <div role="status" className={css.reuseBox}>
                <strong>
                  {isId
                    ? "Aset identik sudah ada — pakai ulang 0 kredit!"
                    : "Identical approved asset already exists — reuse for 0 credits!"}
                </strong>
                {" · "}
                <Link href={`${path}/assets?asset=${quote.reusableAsset.id}`}>
                  {quote.reusableAsset.title}
                </Link>
              </div>
            )}
            <dl className={css.quoteStats}>
              <div><dt>{t("costLabel")}</dt><dd>{quote.creditAmount}</dd></div>
              <div><dt>{t("availableLabel")}</dt><dd>{quote.availableCredits}</dd></div>
              <div><dt>{t("modelLabel")}</dt><dd>{quote.displayName ?? quote.modelCode}</dd></div>
              {quote.canGenerate && (
                <div><dt>{t("afterLabel")}</dt><dd>{quote.availableCredits - quote.creditAmount}</dd></div>
              )}
            </dl>
            {quote.tokenMetrics && (
              <p className={css.tokenNote}>
                {isId
                  ? `Hemat Token v5 · ~${quote.tokenMetrics.estimatedPromptTokens} token · ${quote.tokenMetrics.referenceCount} ref`
                  : `Compact Token Engine v5 · ~${quote.tokenMetrics.estimatedPromptTokens} tokens · ${quote.tokenMetrics.referenceCount} ref`}
              </p>
            )}
            {quote.recommendedReferences?.length ? <p>{isId ? "Referensi yang digunakan" : "References used"} · {quote.recommendedReferences.map((ref) => ref.label).join(" · ")}</p> : null}
            {quote.contextSources && quote.contextSources.length > 0 && (
              <div className={css.sourceList} aria-label="RAG Context">
                {quote.contextSources.map((src) => (
                  <span key={`${src.kind}:${src.id}`}>
                    {`${src.kind}: ${src.title}`}
                  </span>
                ))}
              </div>
            )}
            <LipSyncWarnings warnings={quote.warnings} checked={warningsAccepted} onChange={(checked) => setAcknowledgedQuoteId(checked ? quote.quoteId : null)} />
            {!quote.canGenerate && <p className={css.errorText}>{t("insufficientCredits")}</p>}
            <div className={css.actions}>
              <button type="button" className={css.btn} disabled={busy} onClick={() => setQuote(null)}>
                {t("cancel")}
              </button>
              <button
                type="button"
                className={css.primaryBtn}
                disabled={busy || !quote.canGenerate || !consentSatisfied || !editable || !warningsAccepted}
                onClick={confirmGeneration}
              >
                <Icon name="sparkles" size={14} />{t("confirmGenerate")}
              </button>
            </div>
          </div>
        )}
      </form>

      {activeJob && (
        <div className={css.jobCard}>
          <div className={css.jobHead}>
            <strong>{activeJob.modelCode}</strong>
            <div className={css.actions}>
              {activeJob.provider === "mock" && (
                <span className={css.muted}>{t("providerMock")}</span>
              )}
              <span className={activeJob.status === "COMPLETED" ? css.statusDone : css.statusActive}>
                {t(`status.${activeJob.status}`)}
              </span>
            </div>
          </div>
          {!terminalStatuses.has(activeJob.status) && (
            <div className={css.jobMedia}>
              <MediaPreviewSkeleton
                kind={activeKind}
                label={t(`status.${activeJob.status}`)}
              />
            </div>
          )}
          {mediaSrc && activeJob.status === "COMPLETED" && (
            <div className={css.jobMedia}>
              {activeKind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={mediaSrc} alt={title || prompt} />
              ) : activeKind === "video" ? (
                <video controls preload="metadata" src={mediaSrc} />
              ) : (
                <audio controls src={mediaSrc} />
              )}
            </div>
          )}
          {activeJob.assetId && activeJob.status === "COMPLETED" && (
            <div className={css.actions}>
              <Link className={css.btn} href={`${path}/assets?asset=${activeJob.assetId}`}>
                {t("openInMedia")}
              </Link>
              <button
                type="button"
                className={css.primaryBtn}
                disabled={approving}
                onClick={() => approveAndApply(activeJob.assetId!)}
              >
                <Icon name="check" size={14} />
                {applyLabel ?? (approvedIds.has(activeJob.assetId) ? t("approvedBadge") : t("approveMedia"))}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AiPromptDialog({
  open,
  title,
  onClose,
  ...workbenchProps
}: AiPromptWorkbenchProps & { open: boolean; title: string; onClose: () => void }) {
  return (
    <StudioActionDialog
      open={open}
      wide
      title={title}
      onClose={onClose}
    >
      <div className={css.drawerBody}>
        <AiPromptWorkbench {...workbenchProps} inDialog />
      </div>
    </StudioActionDialog>
  );
}
