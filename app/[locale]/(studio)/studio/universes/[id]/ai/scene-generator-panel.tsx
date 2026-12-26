"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  scenePacings,
  sceneTones,
  type SceneBlueprint,
  type ScenePacing,
  type SceneTone,
} from "@/modules/generation/scene-contracts";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { studioPath } from "@/modules/universe/preferences";
import { ModelPicker } from "./model-picker";
import css from "./ai-studio.module.css";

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
  const [modelCode, setModelCode] = useState("llm-deepseek-v3");
  const [includeDialogue, setIncludeDialogue] = useState(true);
  const [busy, setBusy] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState("");
  const [provider, setProvider] = useState<"mock" | "llm" | null>(null);
  const [blueprint, setBlueprint] = useState<SceneBlueprint | null>(null);
  const [saved, setSaved] = useState<{ sceneId: string; storyId: string; count: number } | null>(null);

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
      <div className={css.card}>
        <h3><Icon name="film" size={16} />{t("scene.heading")}</h3>
        <p className={css.muted}>{t("scene.noEpisodes")}</p>
        <div className={`${css.actions} ${css.actionsStart}`}>
          <Link className={css.primaryBtn} href={`${path}/stories`}>
            <Icon name="plus" size={15} />{t("scene.createEpisodeLink")}
          </Link>
        </div>
      </div>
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
    setBusy(true);
    setError("");
    setSaved(null);
    try {
      const response = await fetch(`/api/v1/stories/${storyId}/generate-scene/preview`, {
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
          includeDialogue,
        }),
      });
      if (!response.ok) {
        setError(t("scene.errorFailed"));
        notifyError(t("scene.errorFailed"));
        return;
      }
      const json = (await response.json()) as {
        data: { provider: "mock" | "llm"; blueprint: SceneBlueprint };
      };
      setProvider(json.data.provider);
      setBlueprint(json.data.blueprint);
    } catch {
      setError(t("scene.errorFailed"));
      notifyError(t("scene.errorFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function commitScene() {
    if (!blueprint || committing || !storyId) return;
    setCommitting(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/stories/${storyId}/generate-scene/commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blueprint }),
      });
      if (!response.ok) {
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
      <form className={css.card} onSubmit={draftScene}>
        <div className={css.cardHead}>
          <h2><Icon name="sparkles" size={16} />{t("scene.heading")}</h2>
        </div>
        <p className={css.muted}>{t("scene.description")}</p>

        <ModelPicker
          kind="llm"
          value={modelCode}
          disabled={busy}
          onChange={(code) => setModelCode(code)}
        />

        <div className={css.fieldRow}>
          {!initialStoryId && (
            <label className={css.field}>
              <FieldCaption required>{t("scene.episodeLabel")}</FieldCaption>
              <select value={storyId} disabled={busy} required onChange={(e) => setStoryId(e.target.value)}>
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
            <select value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value)}>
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
            <input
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
            <select value={tone} disabled={busy} onChange={(e) => setTone(e.target.value)}>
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
            <select value={pacing} disabled={busy} onChange={(e) => setPacing(e.target.value as ScenePacing)}>
              {scenePacings.map((item) => (
                <option key={item} value={item}>{t(`scene.pacings.${item}`)}</option>
              ))}
            </select>
          </label>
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

        {error && <p className={css.errorText} role="alert">{error}</p>}

        <div className={css.actions}>
          <button type="submit" className={css.primaryBtn} disabled={busy || prompt.trim().length < 5}>
            <Icon name="sparkles" size={15} />
            {busy ? t("scene.drafting") : t("scene.previewAction")}
          </button>
        </div>
      </form>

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
              <i className={css.statusDot} aria-hidden="true" />
              {provider === "llm" ? t("scene.llmBadge") : t("scene.mockBadge")}
            </span>
          </div>

        <div className={css.fieldRow}>
            <label className={css.field}>
              <FieldCaption required>{t("scene.sceneTitle")}</FieldCaption>
              <input
                maxLength={120}
                value={blueprint.title}
                onChange={(e) => setBlueprint({ ...blueprint, title: e.target.value })}
              />
            </label>
            <label className={css.field}>
              <FieldCaption>{t("scene.transitionLabel")}</FieldCaption>
              <input
                maxLength={500}
                value={blueprint.transition}
                onChange={(e) => setBlueprint({ ...blueprint, transition: e.target.value })}
              />
            </label>
          </div>

          <label className={css.field}>
            <FieldCaption>{t("scene.sceneSummary")}</FieldCaption>
            <textarea
              maxLength={1000}
              style={{ minHeight: 68 }}
              value={blueprint.summary}
              onChange={(e) => setBlueprint({ ...blueprint, summary: e.target.value })}
            />
          </label>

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
                  <input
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
                  <input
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
                  <input
                    type="number"
                    min={1000}
                    max={60000}
                    step={500}
                    value={shot.durationMs}
                    onChange={(e) => {
                      const next = [...blueprint.shots];
                      next[idx] = { ...shot, durationMs: Math.max(1000, Math.min(60000, Number(e.target.value) || 3000)) };
                      setBlueprint({ ...blueprint, shots: next });
                    }}
                  />
                </label>
              </div>

              <label className={css.field}>
                <FieldCaption required>{t("scene.shotAction")}</FieldCaption>
                <textarea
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

              {shot.dialogue.length > 0 && (
                <div className={css.field}>
                  <FieldCaption>{t("scene.shotDialogue")}</FieldCaption>
                  {shot.dialogue.map((line, lineIdx) => (
                    <div key={lineIdx} className={css.fieldRow}>
                      <input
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
                      <input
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
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

          <div className={css.actions}>
            <button type="button" className={css.btn} disabled={committing} onClick={() => setBlueprint(null)}>
              {t("cancel")}
            </button>
            <button type="button" className={css.primaryBtn} disabled={committing} onClick={commitScene}>
              <Icon name="check" size={15} />
              {committing ? t("scene.committing") : t("scene.commitAction")}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
