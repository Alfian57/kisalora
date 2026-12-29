"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Icon } from "@/app/studio-icon";
import { ListRowsSkeleton } from "@/app/studio-skeletons";
import type { SceneTransitionDiagnosis } from "@/modules/story/continuity-bridge";
import css from "../../production.module.css";
import cardCss from "../../studio-cards.module.css";

type ShotTransitionWarning = {
  fromShotId: string;
  toShotId: string;
  issues: string[];
};

type ContinuityAuditResult = {
  storyId: string;
  sceneCount: number;
  overallScore: number;
  jumpCount: number;
  transitions: SceneTransitionDiagnosis[];
  shotTransitions: ShotTransitionWarning[];
};

export function ContinuityAuditDialog({
  open,
  storyId,
  onClose,
}: {
  open: boolean;
  storyId: string;
  onClose: () => void;
}) {
  const isId = useLocale() === "id";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audit, setAudit] = useState<ContinuityAuditResult | null>(null);

  const loadAudit = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(storyId)}/continuity-audit`, {
        cache: "no-store",
      });
      if (!res.ok) {
        setError(isId ? "Gagal menjalankan audit kontinuitas." : "Failed to run continuity audit.");
        return;
      }
      const json = (await res.json()) as { data?: ContinuityAuditResult };
      if (!json.data) {
        setError(isId ? "Data audit tidak valid." : "Invalid audit payload.");
        return;
      }
      setAudit(json.data);
    } catch {
      setError(isId ? "Gagal terhubung ke server." : "Could not reach the server.");
    } finally {
      setLoading(false);
    }
  }, [storyId, isId]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void loadAudit();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, loadAudit]);

  function shotIssueLabel(code: string) {
    if (code === "castTransition") return isId ? "Perubahan pemeran" : "Cast transition";
    if (code === "screenDirection") return isId ? "Arah layar terbalik" : "Screen direction reversed";
    if (code === "propDiscontinuity") return isId ? "Diskontinuitas properti" : "Prop discontinuity";
    if (code === "lighting") return isId ? "Perubahan pencahayaan" : "Lighting shift";
    return code;
  }

  return (
    <StudioActionDialog
      open={open}
      wide
      title={isId ? "Audit Kontinuitas Cerita" : "Story Continuity Audit"}
      onClose={onClose}
    >
      <div className={css.stack}>
        <div className={css.row} style={{ justifyContent: "space-between" }}>
          <small className={css.muted}>
            {isId
              ? "Memeriksa kelancaran transisi antar adegan, arah layar, pemeran, properti, dan pencahayaan."
              : "Checks cross-scene transitions, screen direction, cast continuity, props, and lighting."}
          </small>
          <button type="button" className={css.btn} disabled={loading} onClick={() => void loadAudit()}>
            <Icon name="refresh" size={14} />
            {isId ? "Muat ulang" : "Refresh"}
          </button>
        </div>

        {loading && (
          <ListRowsSkeleton label={isId ? "Menganalisis kontinuitas…" : "Analyzing continuity…"} rows={3} compact />
        )}

        {error && <p className={css.bad} role="alert">{error}</p>}

        {!loading && audit && (
          <>
            <div className={cardCss.traitGrid}>
              <div className={cardCss.traitBox}>
                <small>{isId ? "Skor Kelancaran" : "Smoothness Score"}</small>
                <p><strong>{`${audit.overallScore} / 100`}</strong></p>
              </div>
              <div className={cardCss.traitBox}>
                <small>{isId ? "Total Adegan" : "Total Scenes"}</small>
                <p><strong>{audit.sceneCount}</strong></p>
              </div>
              <div className={cardCss.traitBox}>
                <small>{isId ? "Lompatan Adegan" : "Detected Jumps"}</small>
                <p><strong>{audit.jumpCount}</strong></p>
              </div>
              <div className={cardCss.traitBox}>
                <small>{isId ? "Peringatan Antar Shot" : "Shot Warnings"}</small>
                <p><strong>{audit.shotTransitions.length}</strong></p>
              </div>
            </div>

            {audit.transitions.length === 0 ? (
              <p className={css.muted}>
                {isId
                  ? "Tambahkan minimal 2 adegan untuk mengaudit transisi antar adegan."
                  : "Add at least 2 scenes to audit scene-to-scene transitions."}
              </p>
            ) : (
              <div className={css.stack}>
                <strong className={css.eyebrow}>
                  {isId ? "Transisi Antar Adegan" : "Scene Transitions"}
                </strong>
                {audit.transitions.map((tr) => (
                  <article key={`${tr.fromSceneId}-${tr.toSceneId}`} className={cardCss.card}>
                    <div className={css.row} style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
                      <strong>{`${tr.fromSceneTitle} → ${tr.toSceneTitle}`}</strong>
                      <span className={css.muted}>
                        {`${tr.smoothnessScore}/100 · ${
                          tr.severity === "jump_detected"
                            ? (isId ? "Lompatan Terdeteksi" : "Jump Detected")
                            : tr.severity === "notice"
                              ? (isId ? "Perlu Perhatian" : "Notice")
                              : (isId ? "Mulus" : "Smooth")
                        }`}
                      </span>
                    </div>
                    {tr.issues.length === 0 ? (
                      <small className={css.muted}>
                        {isId ? "Tidak ada masalah kontinuitas pada transisi ini." : "No continuity issues on this transition."}
                      </small>
                    ) : (
                      <ul style={{ margin: 0, paddingInlineStart: "1.1rem" }}>
                        {tr.issues.map((issue, idx) => (
                          <li key={`${issue.code}-${idx}`}>
                            {isId ? issue.messageId : issue.messageEn}
                          </li>
                        ))}
                      </ul>
                    )}
                  </article>
                ))}
              </div>
            )}

            {audit.shotTransitions.length > 0 && (
              <div className={css.stack}>
                <strong className={css.eyebrow}>
                  {isId ? "Peringatan Transisi Shot" : "Shot Transition Warnings"}
                </strong>
                {audit.shotTransitions.map((st) => (
                  <div key={`${st.fromShotId}-${st.toShotId}`} className={cardCss.traitBox}>
                    <small>{`${st.fromShotId.slice(0, 8)} → ${st.toShotId.slice(0, 8)}`}</small>
                    <p>{st.issues.map(shotIssueLabel).join(" · ")}</p>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </StudioActionDialog>
  );
}
