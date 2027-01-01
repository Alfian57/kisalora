"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import type { ContinuityWarning } from "@/modules/story/production";
import { useSave } from "../../creative-ui";
import css from "../../production.module.css";

export function Review({ shotId, warnings, editable }: { shotId: string; warnings: ContinuityWarning[]; editable: boolean }) {
  const { save, error, busy } = useSave();
  const t = useTranslations("production");
  const g = useTranslations("generation");
  const pending = warnings.filter((item) => !item.acknowledged);
  function focusEditor(code: ContinuityWarning["code"]) {
    const shotFields: Partial<Record<ContinuityWarning["code"], string>> = {
      missingCharacter: '[name="lead"]', staleCharacter: '[name="lead"]', archivedMedia: '[name="picture"]',
      staleProp: '[name$="versionId"]', screenDirection: '[name="screenDirection"]', castTransition: '[name="lead"]',
      propDiscontinuity: '[name$="versionId"]', lighting: '[name="lighting"]',
      postureScaleDrift: '[name="characterPosture"]', axisLineCrossed: '[name="screenDirection"]',
      reverseAngleLandmarkError: '[name="visualPrompt"]', foregroundOcclusionRisk: '[name="blocking"]',
      anatomyLeftRightMismatch: '[name="visualPrompt"]', wrongDestinationDirection: '[name="visualPrompt"]',
      locationDetailConflict: '[name="visualPrompt"]', hiddenPropExtraction: '[name="action"]',
      multiTurnPathRisk: '[name="duration"]', propMorphDurationRisk: '[name="duration"]',
      staticHoldCatchupRisk: '[name="action"]', oneChangeRuleViolation: '[name="action"]',
      crossEngineStyleDrift: '[name="visualPrompt"]', upscaleFlickerRisk: '[name="notes"]',
    };
    const sceneFields: Partial<Record<ContinuityWarning["code"], string>> = {
      missingLocation: "location", staleLocation: "location", locationChanged: "transition",
      weather: "before-weather", condition: "before-condition", props: "before-props", time: "before-time", outfit: "before-outfit",
    };
    const targetId = shotFields[code] ? "shot-inspector" : "scene-editor";
    const editor = document.getElementById(targetId);
    if (!editor) return;
    if (editor instanceof HTMLDetailsElement) editor.open = true;
    const selector = shotFields[code] ?? `[name="${sceneFields[code]}"]`;
    const existingField = editor.querySelector<HTMLElement>(selector);
    if (existingField) {
      existingField.scrollIntoView({ block: "center" });
      existingField.focus();
      return;
    }
    // Inline card is collapsed in view mode — open its edit toggle first, then focus the field
    const editBtn = editor.querySelector<HTMLButtonElement>('[data-inline-edit-toggle="true"]');
    editBtn?.click();
    editor.scrollIntoView({ block: "center" });
    window.setTimeout(() => {
      const revealed = editor.querySelector<HTMLElement>(selector);
      (revealed ?? editor).scrollIntoView({ block: "center" });
      revealed?.focus();
    }, 60);
  }
  return <section className={css.panel+" "+css.tight}>
    <h3 className={css.row}><span className={pending.length ? css.accent : css.good}><Icon name={pending.length ? "warning" : "check"} /></span>
      {t("continuity")} · {pending.length}</h3>
    {!warnings.length && <p className={css.muted}>{t("clean")}</p>}
    {warnings.map(({ id, code, before, after, acknowledged }) => <div key={id}>
      <p>{code === "staleProp" || code === "archivedMedia" ? t(code) : g("warnings."+code as `warnings.${typeof code}`)}
        {acknowledged && <span className={css.good}> · {t("acknowledged")}</span>}</p>
      {before && after && <small>{before} → {after}</small>}
      {editable && !acknowledged && code !== "dialogueTiming" && <button type="button" className={css.tab} onClick={() => focusEditor(code)}>
        {["missingCharacter","staleCharacter","archivedMedia","staleProp","screenDirection","propDiscontinuity","lighting","castTransition"].includes(code) ? t("resolveShot") : t("resolve")}
      </button>}
    </div>)}
    {editable && pending.length > 0 && <div className={css.row}>
      <button type="button" disabled={busy} className={css.btn} onClick={() =>
        save(`/api/v1/shots/${shotId}/continuity`, { warningIds: pending.map((item) => item.id) })}>{t("acknowledge")}</button>

    </div>}
    {error && <p className={css.bad} role="alert">{error}</p>}
  </section>;
}

export function FollowTakes() {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) router.refresh(); }, 4000);
    return () => window.clearInterval(timer);
  }, [router]);
  return null;
}
