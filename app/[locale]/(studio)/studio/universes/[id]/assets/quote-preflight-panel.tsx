"use client";

import { useLocale } from "next-intl";
import dialogs from "@/app/dialog.module.css";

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
    <div style={{ display: "grid", gap: 10, marginTop: 8 }}>
      {reusableAsset && (
        <div
          role="status"
          style={{
            padding: "8px 10px",
            borderRadius: 8,
            border: "1px solid rgba(142, 196, 160, 0.55)",
            background: "rgba(16, 37, 31, 0.55)",
            fontSize: 12.5,
          }}
        >
          <strong>
            {isId
              ? "Aset identik sudah ada — pakai ulang 0 kredit!"
              : "Identical approved asset already exists — reuse for 0 credits!"}
          </strong>
          <p style={{ margin: "4px 0 0", opacity: 0.9 }}>
            {`${reusableAsset.title} (${reusableAsset.assetType})`}
          </p>
        </div>
      )}

      {tokenMetrics && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", fontSize: 11.5, opacity: 0.85 }}>
          <span
            style={{
              padding: "2px 8px",
              borderRadius: 999,
              border: "1px solid rgba(223, 190, 120, 0.35)",
              background: "rgba(22, 25, 28, 0.7)",
              color: "#DFBE78",
            }}
          >
            {isId
              ? `Hemat Token v5 · ~${tokenMetrics.estimatedPromptTokens} token · ${tokenMetrics.referenceCount} ref`
              : `Compact Token Engine v5 · ~${tokenMetrics.estimatedPromptTokens} tokens · ${tokenMetrics.referenceCount} ref`}
          </span>
        </div>
      )}

      {bridgeDiagnosis && bridgeDiagnosis.severity === "jump_detected" && (
        <div
          role="note"
          style={{
            padding: "8px 10px",
            borderRadius: 8,
            border: "1px solid rgba(224, 108, 117, 0.45)",
            background: "rgba(224, 108, 117, 0.08)",
            fontSize: 12.5,
          }}
        >
          <strong>
            {isId ? "Peringatan Continuity Bridge" : "Continuity Bridge Alert"} ({bridgeDiagnosis.smoothnessScore}/100)
          </strong>
          <p style={{ margin: "4px 0 0" }}>
            {bridgeDiagnosis.issues[0]
              ? (isId ? bridgeDiagnosis.issues[0].messageId : bridgeDiagnosis.issues[0].messageEn)
              : `${bridgeDiagnosis.fromSceneTitle} → ${bridgeDiagnosis.toSceneTitle}`}
          </p>
        </div>
      )}

      {durationPlan?.exceedsSingleClip && (
        <div
          role="note"
          style={{
            padding: "8px 10px",
            borderRadius: 8,
            border: "1px solid rgba(223, 190, 120, 0.45)",
            background: "rgba(223, 190, 120, 0.08)",
            fontSize: 12.5,
          }}
        >
          <strong>{isId ? "Saran Multi-Beat Video" : "Multi-Beat Split Advisory"}:</strong>{" "}
          {isId
            ? `Durasi melebihi batas ${durationPlan.maxSingleSeconds}d/klip — pecah menjadi ${durationPlan.segmentsSeconds.map((s) => `${s}d`).join(" + ")} (${durationPlan.totalSeconds}d total) dengan keyframe baru jika komposisi berubah.`
            : `Duration exceeds ${durationPlan.maxSingleSeconds}s/clip — split into ${durationPlan.segmentsSeconds.map((s) => `${s}s`).join(" + ")} (${durationPlan.totalSeconds}s total) with a fresh keyframe when composition changes.`}
        </div>
      )}

      {durationSeconds && !durationPlan?.exceedsSingleClip && (
        <p style={{ margin: 0, fontSize: 12.5, opacity: 0.85 }}>
          {isId ? "Durasi efektif model:" : "Effective model duration:"} <strong>{durationSeconds}s</strong>
        </p>
      )}

      {contextSources.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {contextSources.map((src) => (
            <span
              key={`${src.kind}:${src.id}`}
              style={{
                fontSize: 11.5,
                padding: "2px 8px",
                borderRadius: 999,
                border: "1px solid rgba(142, 196, 160, 0.35)",
                background: "rgba(16, 37, 31, 0.55)",
              }}
            >
              {src.kind}: {src.title}
            </span>
          ))}
        </div>
      )}

      {recommendedReferences.length > 0 && (
        <div style={{ fontSize: 12, opacity: 0.88 }}>
          <strong>{isId ? "Referensi otomatis cocok sudut:" : "Angle-matched reference picks:"}</strong>{" "}
          {recommendedReferences.map((r) => r.label).join(" · ")}
        </div>
      )}

      <details>
        <summary>{promptLabel}</summary>
        <p className={dialogs.pre ?? undefined} style={{ whiteSpace: "pre-wrap", fontSize: 12.5, margin: "6px 0 0" }}>
          {prompt}
        </p>
        {negativePrompt && (
          <p style={{ whiteSpace: "pre-wrap", fontSize: 12, opacity: 0.78, margin: "6px 0 0" }}>
            <strong>{isId ? "Negative Prompt:" : "Negative Prompt:"}</strong> {negativePrompt}
          </p>
        )}
      </details>
    </div>
  );
}
