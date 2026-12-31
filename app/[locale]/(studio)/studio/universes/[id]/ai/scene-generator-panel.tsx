"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { ListRowsSkeleton } from "@/app/studio-skeletons";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  CAMERA_ANGLE_CATALOG,
  cameraAngleModes,
  type CameraAngleMode,
  type CameraAnglePreset,
} from "@/modules/story/camera-angles";
import {
  scenePacings,
  sceneTones,
  sceneResultSchema,
  sceneBlueprintSchema,
  type SceneBlueprint,
  type ScenePacing,
  type SceneTone,
} from "@/modules/generation/scene-contracts";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { studioPath } from "@/modules/universe/preferences";
import { ModelPicker, type SelectableAiModel } from "./model-picker";
import css from "./ai-studio.module.css";

const JOB_STATUS_KEYS = [
  "QUEUED",
  "PROCESSING",
  "SAVING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
  "RECONCILIATION",
] as const;
type JobStatusKey = (typeof JOB_STATUS_KEYS)[number];
const knownJobStatuses: ReadonlySet<string> = new Set(JOB_STATUS_KEYS);

function isJobStatusKey(status: string): status is JobStatusKey {
  return knownJobStatuses.has(status);
}

export type SceneGeneratorProps = {
  path: string;
  planCode: string;
  enabled: boolean;
  editable: boolean;
  creativeConfig?: NormalizedCreativeConfig;
  defaultLanguage?: string;
  stories: Array<{ value: string; label: string }>;
  locations: Array<{ value: string; label: string }>;
  characters: Array<{ value: string; label: string }>;
  initialStoryId?: string;
  inDialog?: boolean;
  externalPrompt?: string;
  onPromptChange?: (prompt: string) => void;
  onCommitted?: (result: { sceneId: string; storyId: string; title: string; shotCount: number }) => void;
};

const builtinToneSet = new Set<string>(sceneTones);

export function SceneGeneratorPanel({
  path,
  planCode,
  enabled,
  editable,
  creativeConfig,
  defaultLanguage,
  stories,
  locations,
  characters,
  initialStoryId,
  inDialog = false,
  externalPrompt,
  onPromptChange,
  onCommitted,
}: SceneGeneratorProps) {
  const locale = useLocale();
  const t = useTranslations("aiStudio");
  const router = useRouter();
  const [storyId, setStoryId] = useState(initialStoryId || stories[0]?.value || "");
  const [prompt, setPrompt] = useState(externalPrompt ?? "");
  const [prevExternalPrompt, setPrevExternalPrompt] = useState(externalPrompt);

  if (externalPrompt !== undefined && externalPrompt !== prevExternalPrompt) {
    setPrevExternalPrompt(externalPrompt);
    if (externalPrompt !== prompt) setPrompt(externalPrompt);
  }
  const [locationVersionId, setLocationVersionId] = useState("");
  const [selectedChars, setSelectedChars] = useState<string[]>([]);
  const [shotCount, setShotCount] = useState(4);
  const [tone, setTone] = useState<SceneTone>("cinematic");
  const [customTone, setCustomTone] = useState("");
  const [pacing, setPacing] = useState<ScenePacing>("balanced");
  const normalizedDefaultLang = (defaultLanguage ?? locale).toLowerCase();
  const [language, setLanguage] = useState<string>(
    normalizedDefaultLang.startsWith("id") ? "id" : normalizedDefaultLang.startsWith("en") ? "en" : "other",
  );
  const [customLanguage, setCustomLanguage] = useState(
    !normalizedDefaultLang.startsWith("id") && !normalizedDefaultLang.startsWith("en") ? (defaultLanguage ?? "") : "",
  );
  const customToneOptions = (creativeConfig?.sceneTones ?? []).filter((item) => !builtinToneSet.has(item.slug));
  const [modelCode, setModelCode] = useState("llm-qwen-flash");
  const [availableLlmModels, setAvailableLlmModels] = useState<SelectableAiModel[]>([]);
  const [llmModelsLoaded, setLlmModelsLoaded] = useState(false);
  const [cameraAngleMode, setCameraAngleMode] = useState<CameraAngleMode>("auto");
  const [cameraAngle, setCameraAngle] = useState<CameraAnglePreset>("establishing");
  const [includeDialogue, setIncludeDialogue] = useState(true);
  const [busy, setBusy] = useState(false);
  const [contextChanged, setContextChanged] = useState(false);
  const [acceptContextChange, setAcceptContextChange] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [provider, setProvider] = useState<"mock" | "llm" | null>(null);
  const [blueprint, setBlueprint] = useState<SceneBlueprint | null>(null);
  const [consent, setConsent] = useState(false);
  const [job, setJob] = useState<{ id: string; storyId: string } | null>(null);
  const [quote, setQuote] = useState<{ quoteId: string; creditAmount: number; availableCredits: number; canGenerate: boolean; key: string; storyId: string; fingerprint: string } | null>(null);
  const [history, setHistory] = useState<Array<{ id: string; status: string }>>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [saved, setSaved] = useState<{ sceneId: string; storyId: string; count: number } | null>(null);

  const formFingerprint = JSON.stringify({ storyId, prompt, modelCode, shotCount, tone, customTone, pacing, language,
    customLanguage, locationVersionId, selectedChars, includeDialogue, consent });
  useEffect(() => {
    if (!storyId || !enabled || !editable) return;
    let active = true;
    const timer = window.setTimeout(() => {
      if (active) setHistoryLoading(true);
    }, 0);
    void fetch(`/api/v1/generation/jobs?storyId=${storyId}`)
      .then((response) => response.json())
      .then((json) => {
        if (!active) return;
        const items = (json.data?.items ?? json.data ?? []) as Array<{ id: string; feature: string; status: string }>;
        if (Array.isArray(items)) setHistory(items.filter((item) => item.feature === "scene"));
      })
      .catch(() => undefined)
      .finally(() => {
        window.clearTimeout(timer);
        if (active) setHistoryLoading(false);
      });
    return () => { active = false; window.clearTimeout(timer); };
  }, [storyId, enabled, editable, saved]);

  useEffect(() => {
    if (!job || job.storyId !== storyId) return;
    let active = true;
    async function poll() {
      if (!job) return;
      try {
        const response = await fetch(`/api/v1/generation/jobs/${job.id}`, { cache: "no-store" });
        if (!response.ok || !active) return;
        const { data } = await response.json();
        if (!active) return;
        if (data.status === "COMPLETED") {
          const parsed = sceneResultSchema.safeParse(data.result);
          if (parsed.success && parsed.data.storyId === storyId) {
            if (parsed.data.applied) {
              const applied = parsed.data.applied;
              setSaved({ sceneId: applied.sceneId, storyId, count: applied.shotIds.length });
              setBlueprint(null);
            } else {
              setProvider(parsed.data.provider);
              setWarnings(parsed.data.qualityWarnings ?? []);
              setBlueprint(parsed.data.blueprint);
            }
          }
          setBusy(false);
          window.clearInterval(timer);
        } else if (["FAILED", "CANCELLED", "RECONCILIATION"].includes(data.status)) {
          setBusy(false);
          setError(t("scene.errorFailed"));
          window.clearInterval(timer);
        }
      } catch { /* Retry status lookup. */ }
    }
    const timer = window.setInterval(() => void poll(), 1500);
    void poll();
    return () => { active = false; window.clearInterval(timer); };
  }, [job, storyId, t]);

  if (!enabled) {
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

  if (!editable) {
    return <p className={css.muted}>{t("readOnlyNotice")}</p>;
  }

  if (!stories.length) {
    return (
      <StudioHubEmpty
        embedded={inDialog}
        icon="film"
        title={t("scene.heading")}
        description={t("scene.noEpisodes")}
        action={
          <Link className={css.primaryBtn} href={`${path}/stories`}>
            <Icon name="plus" size={15} />{t("scene.createEpisodeLink")}
          </Link>
        }
      />
    );
  }

  function toggleChar(versionId: string) {
    setSelectedChars((prev) =>
      prev.includes(versionId)
        ? prev.filter((item) => item !== versionId)
        : prev.length < 6 ? [...prev, versionId] : prev,
    );
  }

  async function draftScene(event: FormEvent) {
    event.preventDefault();
    if (busy || !storyId || prompt.trim().length < 5) return;
    setQuote(null);
    setBusy(true);
    setError("");
    setSaved(null);
    try {
      const response = await fetch(`/api/v1/stories/${storyId}/generate-scene/quote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: prompt.trim(),
          modelCode,
          shotCount,
          tone: tone === "__custom__" ? (customTone.trim() || "cinematic") : tone,
          pacing,
          language: language === "other" ? (customLanguage.trim() || "en") : language,
          locationVersionId: locationVersionId || null,
          characterVersionIds: selectedChars,
          cameraAngleMode,
          cameraAngle: cameraAngleMode === "manual" ? cameraAngle : null,
          includeDialogue,
          ...(consent ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = body?.error?.code;
        const msg = code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED" ? t("providerDisabled") : t("scene.errorFailed");
        setError(msg);
        notifyError(msg);
        return;
      }
      const json = (await response.json()) as { data: { quoteId: string; creditAmount: number; availableCredits: number; canGenerate: boolean } };
      setQuote({ ...json.data, key: crypto.randomUUID(), storyId, fingerprint: formFingerprint });
    } catch {
      setError(t("scene.errorFailed"));
      notifyError(t("scene.errorFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function confirmPreview() {
    if (!quote?.canGenerate || quote.storyId !== storyId || quote.fingerprint !== formFingerprint || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/stories/${storyId}/generate-scene/preview`, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": quote.key },
        body: JSON.stringify({ quoteId: quote.quoteId }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = body?.error?.code;
        setError(code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED" ? t("providerDisabled") : t("scene.errorFailed"));
        setBusy(false);
        return;
      }
      const { data } = await response.json() as { data: { jobId: string; status: string } };
      setBlueprint(null);
      setJob({ id: data.jobId, storyId });
      setHistory((items) => [{ id: data.jobId, status: data.status ?? "QUEUED" }, ...items]);
      setQuote(null);
    } catch {
      setError(t("scene.errorFailed"));
      setBusy(false);
    }
  }

  async function commitScene() {
    if (!blueprint || committing || !job || job.storyId !== storyId) return;
    setCommitting(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/stories/${storyId}/generate-scene/commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blueprint, jobId: job.id, ...(acceptContextChange ? { acceptContextChange: true } : {}) }),
      });
      if (!response.ok) {
        if (response.status === 409) { setContextChanged(true); setAcceptContextChange(false); }
        setError(t("scene.errorFailed"));
        notifyError(t("scene.errorFailed"));
        return;
      }
      const json = (await response.json()) as {
        data: { sceneId: string; shotIds: string[]; title: string };
      };
      const result = {
        sceneId: json.data.sceneId,
        storyId,
        title: json.data.title,
        shotCount: json.data.shotIds.length,
      };
      setSaved({ sceneId: result.sceneId, storyId, count: result.shotCount });
      setBlueprint(null);
      setContextChanged(false);
      setAcceptContextChange(false);
      notifySuccess(t("scene.savedSuccess", { count: result.shotCount }));
      onCommitted?.(result);
      router.refresh();
    } catch {
      setError(t("scene.errorFailed"));
      notifyError(t("scene.errorFailed"));
    } finally {
      setCommitting(false);
    }
  }

  return (
    <div className={css.formGrid}>
      <form className={inDialog ? css.dialogForm : css.card} onSubmit={draftScene}>
        {!inDialog && <>
          <div className={css.cardHead}>
            <h2><Icon name="sparkles" size={16} />{t("scene.heading")}</h2>
          </div>
          <p className={css.muted}>{t("scene.description")}</p>
        </>}

        <ModelPicker universeId={path.split("/").filter(Boolean).at(-1)}
          kind="llm"
          value={modelCode}
          disabled={busy}
          onModelsLoaded={(list) => {
            setAvailableLlmModels(list);
            setLlmModelsLoaded(true);
          }}
          onChange={(code) => setModelCode(code)}
        />

        <div className={css.fieldRow}>
          {!initialStoryId && (
            <label className={css.field}>
              <FieldCaption required>{t("scene.episodeLabel")}</FieldCaption>
              <select value={storyId} disabled={busy} required onChange={(e) => { setStoryId(e.target.value); setBlueprint(null); setJob(null); setQuote(null); setSaved(null); }}>
                {stories.map((item) => (
                  <option key={item.value} value={item.value}>{item.label}</option>
                ))}
              </select>
            </label>
          )}
          <label className={css.field}>
            <FieldCaption>{t("scene.locationLabel")}</FieldCaption>
            <select value={locationVersionId} disabled={busy} onChange={(e) => setLocationVersionId(e.target.value)}>
              <option value="">{t("scene.noLocation")}</option>
              {locations.map((loc) => (
                <option key={loc.value} value={loc.value}>{loc.label}</option>
              ))}
            </select>
          </label>
          <label className={css.field}>
            <FieldCaption required>{t("scene.languageLabel")}</FieldCaption>
            <select required value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value)}>
              <option value="id">{t("indonesian")}</option>
              <option value="en">{t("english")}</option>
              <option value="other">{t("scene.otherLanguage")}</option>
            </select>
            {language === "other" && (
              <input
                value={customLanguage}
                maxLength={35}
                required
                disabled={busy}
                placeholder="ja, ko, es, fr..."
                aria-label={t("scene.otherLanguage")}
                onChange={(e) => setCustomLanguage(e.target.value)}
              />
            )}
          </label>
        </div>

        <label className={css.field}>
          <FieldCaption required>{t("scene.promptLabel")}</FieldCaption>
          <textarea
            required
            minLength={5}
            maxLength={2000}
            disabled={busy}
            value={prompt}
            placeholder={t("scene.promptPlaceholder")}
            onChange={(e) => {
              setPrompt(e.target.value);
              onPromptChange?.(e.target.value);
            }}
          />
        </label>

        {characters.length > 0 && (
          <div className={css.field}>
            <FieldCaption>{t("scene.castLabel")}</FieldCaption>
            <div className={css.presetRow}>
              {characters.map((char) => (
                <button
                  key={char.value}
                  type="button"
                  className={css.chip}
                  aria-pressed={selectedChars.includes(char.value)}
                  onClick={() => toggleChar(char.value)}
                >
                  <Icon name="user" size={12} />{char.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className={css.fieldRow}>
          <label className={css.field}>
            <FieldCaption required>{t("scene.shotCountLabel")}</FieldCaption>
            <input placeholder="4"
              type="number"
              min={2}
              max={10}
              required
              disabled={busy}
              value={shotCount}
              onChange={(e) => setShotCount(Math.max(2, Math.min(10, Number(e.target.value) || 4)))}
            />
          </label>
          <label className={css.field}>
            <FieldCaption required>{t("scene.toneLabel")}</FieldCaption>
            <select required value={tone} disabled={busy} onChange={(e) => setTone(e.target.value)}>
              {sceneTones.map((item) => (
                <option key={item} value={item}>{t(`scene.tones.${item}`)}</option>
              ))}
              {customToneOptions.map((item) => (
                <option key={item.slug} value={item.slug}>{item.label}</option>
              ))}
              <option value="__custom__">+ {t("scene.customToneOption")}</option>
            </select>
            {tone === "__custom__" && (
              <input
                value={customTone}
                maxLength={48}
                required
                disabled={busy}
                placeholder={t("scene.customTonePlaceholder")}
                aria-label={t("scene.customToneOption")}
                onChange={(e) => setCustomTone(e.target.value)}
              />
            )}
          </label>
          <label className={css.field}>
            <FieldCaption required>{t("scene.pacingLabel")}</FieldCaption>
            <select required value={pacing} disabled={busy} onChange={(e) => setPacing(e.target.value as ScenePacing)}>
              {scenePacings.map((item) => (
                <option key={item} value={item}>{t(`scene.pacings.${item}`)}</option>
              ))}
            </select>
          </label>
        </div>

        <div className={css.fieldRow}>
          <label className={css.field}>
            <FieldCaption>{t("scene.cameraAngleMode")}</FieldCaption>
            <select value={cameraAngleMode} disabled={busy} onChange={(e) => setCameraAngleMode(e.target.value as CameraAngleMode)}>
              {cameraAngleModes.map((mode) => (
                <option key={mode} value={mode}>{t(`scene.cameraModes.${mode}`)}</option>
              ))}
            </select>
          </label>
          {cameraAngleMode === "manual" && (
            <label className={css.field}>
              <FieldCaption>{t("scene.cameraAnglePreset")}</FieldCaption>
              <select value={cameraAngle} disabled={busy} onChange={(e) => setCameraAngle(e.target.value as CameraAnglePreset)}>
                {CAMERA_ANGLE_CATALOG.map((item) => (
                  <option key={item.code} value={item.code}>{locale === "id" ? item.labelId : item.labelEn}</option>
                ))}
              </select>
            </label>
          )}
        </div>

        <label className={css.checkRow}>
          <input
            type="checkbox"
            checked={includeDialogue}
            disabled={busy}
            onChange={(e) => setIncludeDialogue(e.target.checked)}
          />
          <span>{t("scene.includeDialogue")}</span>
        </label>

        <label className={css.checkRow}>
          <input type="checkbox" checked={consent} disabled={busy} onChange={(event) => setConsent(event.target.checked)} />
          {locale === "id" ? "Izinkan pemrosesan konteks oleh provider AI jika mode live aktif." : "Allow AI provider processing of context when live mode is active."}
        </label>
        {llmModelsLoaded && availableLlmModels.length === 0 && (
          <p className={css.errorText} role="status">{t("providerDisabled")}</p>
        )}
        {error && <p className={css.errorText} role="alert">{error}</p>}

        <div className={css.actions}>
          <button type="submit" className={css.primaryBtn} disabled={busy || prompt.trim().length < 5 || !modelCode || (llmModelsLoaded && availableLlmModels.length === 0)}>
            <Icon name="sparkles" size={15} />
            {busy ? t("scene.drafting") : t("scene.previewAction")}
          </button>
        </div>
      </form>

      {quote && quote.storyId === storyId && quote.fingerprint === formFingerprint && (
        <section className={css.card}>
          <p>{locale === "id" ? "Biaya" : "Cost"} {quote.creditAmount} cr · {locale === "id" ? "Saldo" : "Balance"} {quote.availableCredits} cr</p>
          <button type="button" className={css.primaryBtn} onClick={() => void confirmPreview()} disabled={busy || !quote.canGenerate}>{t("confirmGenerate")}</button>
        </section>
      )}
      {historyLoading && history.length === 0 && (
        <section className={css.card}>
          <h3>{locale === "id" ? "Riwayat draft" : "Draft history"}</h3>
          <ListRowsSkeleton label={locale === "id" ? "Memuat riwayat draft…" : "Loading draft history…"} rows={2} compact />
        </section>
      )}
      {history.length > 0 && (
        <section className={css.card}>
          <h3>{locale === "id" ? "Riwayat draft" : "Draft history"}</h3>
          {history.map((item) => <button key={item.id} type="button" className={css.btn} disabled={busy}
            onClick={() => { setBlueprint(null); setSaved(null); setBusy(true); setJob({ id: item.id, storyId }); }}>
            {isJobStatusKey(item.status) ? t(`status.${item.status}`) : item.status} · {item.id.slice(0, 8)}
          </button>)}
        </section>
      )}
      {saved && (
        <div className={css.successBox} role="status">
          <span><Icon name="check" size={15} /> {t("scene.savedSuccess", { count: saved.count })}</span>
          <div className={css.actions}>
            <Link
              className={css.primaryBtn}
              href={`${studioPath(path, "storyboard", saved.storyId)}?scene=${saved.sceneId}`}
            >
              <Icon name="storyboard" size={14} />{t("scene.openStoryboard")}
            </Link>
            <button type="button" className={css.btn} onClick={() => setSaved(null)}>
              {t("scene.generateAnother")}
            </button>
          </div>
        </div>
      )}

      {blueprint && (
        <section className={css.card}>
          <div className={css.cardHead}>
            <h3><Icon name="storyboard" size={16} />{t("scene.previewHeading")}</h3>
            <span className={provider === "llm" ? css.statusDone : css.statusActive}>

              {provider === "llm" ? t("scene.llmBadge") : t("scene.mockBadge")}
            </span>
          </div>

        <div className={css.fieldRow}>
            <label className={css.field}>
              <FieldCaption required>{t("scene.sceneTitle")}</FieldCaption>
              <input required placeholder={locale === "id" ? "mis. Pertemuan di hutan" : "e.g. The forest encounter"}
                maxLength={120}
                value={blueprint.title}
                onChange={(e) => setBlueprint({ ...blueprint, title: e.target.value })}
              />
            </label>
            <label className={css.field}>
              <FieldCaption>{t("scene.transitionLabel")}</FieldCaption>
              <input placeholder={locale === "id" ? "mis. Fade in" : "e.g. Fade in"}
                maxLength={500}
                value={blueprint.transition}
                onChange={(e) => setBlueprint({ ...blueprint, transition: e.target.value })}
              />
            </label>
          </div>

          <label className={css.field}>
            <FieldCaption>{t("scene.sceneSummary")}</FieldCaption>
            <textarea placeholder={locale === "id" ? "Ringkas apa yang terjadi dalam adegan" : "Summarize what happens in the scene"}
              maxLength={1000}
              style={{ minHeight: 68 }}
              value={blueprint.summary}
              onChange={(e) => setBlueprint({ ...blueprint, summary: e.target.value })}
            />
          </label>

          {warnings.length > 0 && <ul role="status">{warnings.map((warning) => <li key={warning}>{
            warning === "requestGrounding" ? (locale === "id" ? "Periksa kesesuaian aksi dengan instruksi." : "Review action alignment with the request.")
              : warning === "repeatedBeat" ? (locale === "id" ? "Periksa aksi shot yang mirip." : "Review similar consecutive shot actions.")
                : warning === "dialogueRepeat" ? (locale === "id" ? "Tinjau dialog yang terulang antar-shot." : "Review dialogue repeated across shots.")
                : warning === "dialogueTiming" ? (locale === "id" ? "Dialog mungkin terlalu panjang untuk slot waktu." : "Dialogue may be too long for its time slot.")
                : (locale === "id" ? "Periksa perubahan state antar adegan." : "Review state changes from the preceding scene.")
          }</li>)}</ul>}
          <label className={css.field}>
            <FieldCaption>{t("scene.locationLabel")}</FieldCaption>
            <select value={blueprint.locationVersionId ?? ""} onChange={(event) => setBlueprint({ ...blueprint, locationVersionId: event.target.value || null })}>
              <option value="">{t("scene.noLocation")}</option>
              {locations.map((location) => <option key={location.value} value={location.value}>{location.label}</option>)}
            </select>
          </label>
          <details>
            <summary>{locale === "id" ? "Keadaan dan kontinuitas adegan" : "Scene state and continuity"}</summary>
            {(["before", "after"] as const).map((phase) => <div key={phase} className={css.fieldRow}>
              {(["outfit", "props", "time", "condition", "weather", "lighting"] as const).map((field) => <label key={field} className={css.field}>
                <FieldCaption>{locale === "id" ? (phase === "before" ? "Sebelum" : "Sesudah") : phase} · {field}</FieldCaption>
                <input placeholder={locale === "id" ? "Jelaskan keadaannya" : "Describe the state"} maxLength={240} value={blueprint[phase][field] ?? ""} onChange={(event) => setBlueprint({
                  ...blueprint, [phase]: { ...blueprint[phase], [field]: event.target.value },
                })} />
              </label>)}
            </div>)}
          </details>
          <div className={css.cardHead}>
            <h3>{t("scene.shotsHeading", { count: blueprint.shots.length })}</h3>
          </div>

          {blueprint.shots.map((shot, idx) => (
            <div key={idx} className={css.shotCard}>
              <div className={css.shotCardHead}>
                <span className={css.shotNum}>#{idx + 1}</span>
                {blueprint.shots.length > 1 && (
                  <button
                    type="button"
                    className={css.btn}
                    onClick={() => setBlueprint({
                      ...blueprint,
                      shots: blueprint.shots.filter((_, i) => i !== idx),
                    })}
                  >
                    <Icon name="trash" size={13} />{t("scene.removeShot")}
                  </button>
                )}
              </div>

        <div className={css.fieldRow}>
                <label className={css.field}>
                  <FieldCaption required>{t("scene.shotTitle")}</FieldCaption>
                  <input required placeholder={locale === "id" ? "mis. Shot pembuka" : "e.g. Opening shot"}
                    maxLength={120}
                    value={shot.title}
                    onChange={(e) => {
                      const next = [...blueprint.shots];
                      next[idx] = { ...shot, title: e.target.value };
                      setBlueprint({ ...blueprint, shots: next });
                    }}
                  />
                </label>
                <label className={css.field}>
                  <FieldCaption>{t("scene.shotCamera")}</FieldCaption>
                  <input placeholder={locale === "id" ? "mis. Wide shot, dolly in" : "e.g. Wide shot, dolly in"}
                    maxLength={160}
                    value={shot.camera}
                    onChange={(e) => {
                      const next = [...blueprint.shots];
                      next[idx] = { ...shot, camera: e.target.value };
                      setBlueprint({ ...blueprint, shots: next });
                    }}
                  />
                </label>
                <label className={css.field}>
                  <FieldCaption required>{t("scene.shotDuration")}</FieldCaption>
                  <input required placeholder="3000"
                    type="number"
                    min={1000}
                    max={10000}
                    step={500}
                    value={shot.durationMs}
                    onChange={(e) => {
                      const next = [...blueprint.shots];
                      next[idx] = { ...shot, durationMs: Math.max(1000, Math.min(10000, Number(e.target.value) || 3000)) };
                      setBlueprint({ ...blueprint, shots: next });
                    }}
                  />
                </label>
              </div>

              <label className={css.field}>
                <FieldCaption required>{t("scene.shotAction")}</FieldCaption>
                <textarea required placeholder={locale === "id" ? "Jelaskan aksi dalam shot" : "Describe the action in the shot"}
                  maxLength={2000}
                  style={{ minHeight: 68 }}
                  value={shot.action}
                  onChange={(e) => {
                    const next = [...blueprint.shots];
                    next[idx] = { ...shot, action: e.target.value };
                    setBlueprint({ ...blueprint, shots: next });
                  }}
                />
              </label>

              <label className={css.field}>
                <FieldCaption>{t("scene.castLabel")}</FieldCaption>
                <select value={shot.characterVersionId ?? ""} onChange={(event) => {
                  setBlueprint({ ...blueprint, shots: blueprint.shots.map((item, index) => index === idx
                    ? { ...item, characterVersionId: event.target.value || null } : item) });
                }}>
                  <option value="">—</option>
                  {characters.map((character) => <option key={character.value} value={character.value}>{character.label}</option>)}
                </select>
              </label>
              <label className={css.field}>
                <FieldCaption>{locale === "id" ? "Prompt visual" : "Visual prompt"}</FieldCaption>
                <textarea placeholder={locale === "id" ? "Jelaskan komposisi dan suasana visual" : "Describe the visual composition and mood"} maxLength={2000} value={shot.visualPrompt} onChange={(event) => {
                  setBlueprint({ ...blueprint, shots: blueprint.shots.map((item, index) => index === idx
                    ? { ...item, visualPrompt: event.target.value } : item) });
                }} />
              </label>
              {shot.dialogue.length > 0 && (
                <div className={css.field}>
                  <FieldCaption>{t("scene.shotDialogue")}</FieldCaption>
                  {shot.dialogue.map((line, lineIdx) => (
                    <div key={lineIdx} className={css.fieldRow}>
                      <label className={css.field}>
                        <FieldCaption required>{locale === "id" ? "Pembicara" : "Speaker"}</FieldCaption>
                        <input
                        required
                        placeholder={locale === "id" ? "Nama karakter" : "Character name"}
                        maxLength={120}
                        value={line.speaker}
                        onChange={(e) => {
                          const next = [...blueprint.shots];
                          const lines = [...shot.dialogue];
                          lines[lineIdx] = { ...line, speaker: e.target.value };
                          next[idx] = { ...shot, dialogue: lines };
                          setBlueprint({ ...blueprint, shots: next });
                        }}
                      />
                      </label>
                      <label className={css.field}>
                        <FieldCaption required>{locale === "id" ? "Dialog" : "Dialogue"}</FieldCaption>
                        <input
                        required
                        placeholder={locale === "id" ? "Tulis dialog karakter" : "Write the character's dialogue"}
                        maxLength={2000}
                        value={line.text}
                        onChange={(e) => {
                          const next = [...blueprint.shots];
                          const lines = [...shot.dialogue];
                          lines[lineIdx] = { ...line, text: e.target.value };
                          next[idx] = { ...shot, dialogue: lines };
                          setBlueprint({ ...blueprint, shots: next });
                        }}
                      />
                      </label>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

          {contextChanged && <label className={css.checkRow}>
            <input type="checkbox" checked={acceptContextChange} onChange={(event) => setAcceptContextChange(event.target.checked)} />
            {locale === "id" ? "Storyboard telah berubah. Saya sudah meninjau ulang draft dan ingin menerapkannya ke konteks terbaru." : "The storyboard has changed. I reviewed this draft and want to apply it to the current context."}
          </label>}
          <div className={css.actions}>
            <button type="button" className={css.btn} disabled={committing} onClick={() => setBlueprint(null)}>
              {t("cancel")}
            </button>
            <button type="button" className={css.primaryBtn} disabled={committing || !sceneBlueprintSchema.safeParse(blueprint).success || (contextChanged && !acceptContextChange)} onClick={commitScene}>
              <Icon name="check" size={15} />
              {committing ? t("scene.committing") : t("scene.commitAction")}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
