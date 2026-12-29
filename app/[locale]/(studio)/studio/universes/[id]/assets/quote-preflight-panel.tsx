"use client";

import { useLocale } from "next-intl";
import dialogs from "@/app/dialog.module.css";
import css from "./quote-preflight-panel.module.css";

export type PreFlightSource = {
  kind: string;
  id: string;
  title: string;
  reason?: string;
};

export type PreFlightRecommendation = {
  assetId: string;
  slot?: string;
  label: string;
  reason: string;
};

export type PreFlightBridge = {
  smoothnessScore: number;
  severity: "smooth" | "notice" | "jump_detected";
  fromSceneTitle: string;
  toSceneTitle: string;
  issues: Array<{ code: string; messageEn: string; messageId: string }>;
};

export type PreFlightDurationPlan = {
  exceedsSingleClip: boolean;
  maxSingleSeconds: number;
  segmentsSeconds: number[];
  totalSeconds: number;
};

export type PreFlightReusableAsset = {
  id: string;
  title: string;
  assetType: string;
};

export type PreFlightTokenMetrics = {
  estimatedPromptTokens: number;
  referenceCount: number;
  compactMode: boolean;
};

export function QuotePreFlightPanel({
  prompt,
  negativePrompt,
  contextSources = [],
  recommendedReferences = [],
  bridgeDiagnosis,
  durationSeconds,
  durationPlan,
  reusableAsset,
  tokenMetrics,
  promptLabel,
}: {
  prompt: string;
  negativePrompt?: string;
  contextSources?: PreFlightSource[];
  recommendedReferences?: PreFlightRecommendation[];
  bridgeDiagnosis?: PreFlightBridge | null;
  durationSeconds?: number | null;
  durationPlan?: PreFlightDurationPlan | null;
  reusableAsset?: PreFlightReusableAsset | null;
  tokenMetrics?: PreFlightTokenMetrics | null;
  promptLabel: string;
}) {
  const isId = useLocale() === "id";

  return (
    <div className={css.root}>
      {reusableAsset && (
        <div role="status" className={css.reuseNotice}>
          <strong>
            {isId
              ? "Aset identik sudah ada — pakai ulang 0 kredit!"
              : "Identical approved asset already exists — reuse for 0 credits!"}
          </strong>
          <p className={css.noticeBody}>
            {`${reusableAsset.title} (${reusableAsset.assetType})`}
          </p>
        </div>
      )}

      {tokenMetrics && (
        <p className={css.tokenLine}>
          {isId
            ? `Hemat Token v5 · ~${tokenMetrics.estimatedPromptTokens} token · ${tokenMetrics.referenceCount} ref`
            : `Compact Token Engine v5 · ~${tokenMetrics.estimatedPromptTokens} tokens · ${tokenMetrics.referenceCount} ref`}
        </p>
      )}

      {bridgeDiagnosis && bridgeDiagnosis.severity === "jump_detected" && (
        <div role="note" className={css.alertNotice}>
          <strong>
            {isId ? "Peringatan Continuity Bridge" : "Continuity Bridge Alert"} ({bridgeDiagnosis.smoothnessScore}/100)
          </strong>
          <p className={css.noticeBody}>
            {bridgeDiagnosis.issues[0]
              ? (isId ? bridgeDiagnosis.issues[0].messageId : bridgeDiagnosis.issues[0].messageEn)
              : `${bridgeDiagnosis.fromSceneTitle} → ${bridgeDiagnosis.toSceneTitle}`}
          </p>
        </div>
      )}

      {durationPlan?.exceedsSingleClip && (
        <div role="note" className={css.advisoryNotice}>
          <strong>{isId ? "Saran Multi-Beat Video" : "Multi-Beat Split Advisory"}:</strong>{" "}
          {isId
            ? `Durasi melebihi batas ${durationPlan.maxSingleSeconds}d/klip — pecah menjadi ${durationPlan.segmentsSeconds.map((s) => `${s}d`).join(" + ")} (${durationPlan.totalSeconds}d total) dengan keyframe baru jika komposisi berubah.`
            : `Duration exceeds ${durationPlan.maxSingleSeconds}s/clip — split into ${durationPlan.segmentsSeconds.map((s) => `${s}s`).join(" + ")} (${durationPlan.totalSeconds}s total) with a fresh keyframe when composition changes.`}
        </div>
      )}

      {durationSeconds && !durationPlan?.exceedsSingleClip && (
        <p className={css.metaLine}>
          {isId ? "Durasi efektif model:" : "Effective model duration:"} <strong>{durationSeconds}s</strong>
        </p>
      )}

      {contextSources.length > 0 && (
        <div className={css.sourceList}>
          {contextSources.map((src) => (
            <span key={`${src.kind}:${src.id}`}>
              {`${src.kind}: ${src.title}`}
            </span>
          ))}
        </div>
      )}

      {recommendedReferences.length > 0 && (
        <p className={css.metaLine}>
          <strong>{isId ? "Referensi otomatis cocok sudut:" : "Angle-matched reference picks:"}</strong>{" "}
          {recommendedReferences.map((r) => r.label).join(" · ")}
        </p>
      )}

      <details>
        <summary>{promptLabel}</summary>
        <p className={`${dialogs.pre ?? ""} ${css.promptText}`}>
          {prompt}
        </p>
        {negativePrompt && (
          <p className={css.negativeText}>
            <strong>{isId ? "Negative Prompt:" : "Negative Prompt:"}</strong> {negativePrompt}
          </p>
        )}
      </details>
    </div>
  );
}
