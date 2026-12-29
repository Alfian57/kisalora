"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import type { SceneCutGrammar } from "@/db/schema";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { SceneTransitionDiagnosis } from "@/modules/story/continuity-bridge";
import cardCss from "../../studio-cards.module.css";
import prodCss from "../../production.module.css";
import toolCss from "./storyboard-tools.module.css";

const cutGrammars: Array<{ value: SceneCutGrammar; labelEn: string; labelId: string }> = [
  { value: "j-cut", labelEn: "J-Cut (Audio Pre-Lap)", labelId: "J-Cut (Audio Masuk Duluan)" },
  { value: "l-cut", labelEn: "L-Cut (Audio Carry-Over)", labelId: "L-Cut (Audio Lanjut)" },
  { value: "dissolve", labelEn: "Cross Dissolve", labelId: "Cross Dissolve" },
  { value: "match-cut", labelEn: "Visual Match Cut", labelId: "Visual Match Cut" },
  { value: "time-skip", labelEn: "Time-Skip Break", labelId: "Jeda Lompatan Waktu" },
  { value: "fade-black", labelEn: "Fade to Black", labelId: "Fade to Black" },
  { value: "continuous", labelEn: "Continuous Cut", labelId: "Potongan Kontinu" },
];

export function SceneBridgeCard({
  diagnosis,
  editable,
  onChanged,
}: {
  diagnosis: SceneTransitionDiagnosis;
  editable: boolean;
  onChanged?: () => void;
}) {
  const locale = useLocale();
  const isId = locale === "id";
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [cutGrammar, setCutGrammar] = useState<SceneCutGrammar>(diagnosis.suggestedCutGrammar);

  async function runAction(
    actionKey: string,
    payload:
      | { action: "insert_bridge_shot" }
      | { action: "weave_arrival" }
      | { action: "apply_cut_grammar"; cutGrammar: SceneCutGrammar },
  ) {
    if (!editable || busy) return;
    setBusy(actionKey);
    try {
      const res = await fetch(`/api/v1/scenes/${encodeURIComponent(diagnosis.toSceneId)}/bridge-shot`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menerapkan aksi Bridge Director." : "Failed to apply Bridge Director action.");
        return;
      }
      if (payload.action === "insert_bridge_shot") {
        notifySuccess(isId ? "Bridge shot berhasil disisipkan di awal scene." : "Bridge shot inserted at the start of the scene.");
      } else if (payload.action === "weave_arrival") {
        notifySuccess(isId ? "Konteks kedatangan berhasil ditenun ke shot pembuka." : "Arrival continuity woven into the opening shot.");
      } else {
        notifySuccess(isId ? `Transisi ${payload.cutGrammar} berhasil diterapkan.` : `${payload.cutGrammar} transition applied.`);
      }
      onChanged?.();
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal menghubungi server." : "Network error applying continuity fix.");
    } finally {
      setBusy(null);
    }
  }

  const scoreToneClass =
    diagnosis.severity === "smooth"
      ? toolCss.okText
      : diagnosis.severity === "notice"
        ? toolCss.warnText
        : toolCss.dangerText;

  return (
    <section
      className={`${cardCss.card} ${diagnosis.severity === "jump_detected" ? toolCss.bridgeDanger : ""}`}
      aria-label={isId ? "Continuity Bridge Director" : "Continuity Bridge Director"}
    >
      <div className={cardCss.cardHead}>
        <div className={cardCss.cardTitle}>
          <span className={cardCss.cardTitleLabel}>
            <Icon name={diagnosis.severity === "smooth" ? "check" : "warning"} size={14} />
            {isId ? "Continuity Bridge" : "Continuity Bridge"} · S{diagnosis.fromScenePosition} → S{diagnosis.toScenePosition}
          </span>
        </div>
        <span className={`${toolCss.bridgeScore} ${scoreToneClass}`}>
          {isId ? "Skor Mulus" : "Smoothness"} {diagnosis.smoothnessScore}/100
        </span>
      </div>

      <p className={toolCss.bridgeSubtitle}>
        {diagnosis.fromSceneTitle} → {diagnosis.toSceneTitle}
        {diagnosis.locationConnectionNote ? ` · ${diagnosis.locationConnectionNote}` : ""}
      </p>

      {diagnosis.issues.length > 0 ? (
        <ul className={toolCss.bridgeIssueList}>
          {diagnosis.issues.map((issue) => (
            <li key={`${issue.axis}:${issue.code}`}>
              {isId ? issue.messageId : issue.messageEn}
            </li>
          ))}
        </ul>
      ) : (
        <p className={toolCss.bridgeSmoothNote}>
          {isId
            ? "Transisi antar scene mulus — konteks spasial, waktu, dan properti sudah selaras."
            : "Smooth scene transition — spatial, temporal, and wardrobe/prop continuity are aligned."}
        </p>
      )}

      {editable && (
        <div className={toolCss.row}>
          <button
            type="button"
            className={prodCss.primary}
            disabled={busy !== null}
            onClick={() => void runAction("insert", { action: "insert_bridge_shot" })}
          >
            <Icon name="sparkles" size={14} />
            {busy === "insert"
              ? (isId ? "Menyisipkan..." : "Inserting...")
              : (isId ? "Sisipkan Bridge Shot" : "Insert Bridge Shot")}
          </button>
          <button
            type="button"
            className={prodCss.btn}
            disabled={busy !== null}
            onClick={() => void runAction("weave", { action: "weave_arrival" })}
          >
            <Icon name="layers" size={14} />
            {busy === "weave"
              ? (isId ? "Menenun..." : "Weaving...")
              : (isId ? "Tenun Konteks Kedatangan" : "Auto-Weave Arrival")}
          </button>
          <div className={toolCss.bridgeGrammarGroup}>
            <select
              aria-label={isId ? "Pilih Cut Grammar" : "Select Cut Grammar"}
              value={cutGrammar}
              disabled={busy !== null}
              onChange={(e) => setCutGrammar(e.target.value as SceneCutGrammar)}
              className={toolCss.bridgeSelect}
            >
              {cutGrammars.map((item) => (
                <option key={item.value} value={item.value}>
                  {isId ? item.labelId : item.labelEn}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={prodCss.btn}
              disabled={busy !== null}
              onClick={() => void runAction("grammar", { action: "apply_cut_grammar", cutGrammar })}
            >
              {busy === "grammar"
                ? (isId ? "Menerapkan..." : "Applying...")
                : (isId ? "Terapkan Transisi" : "Apply Cut")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
