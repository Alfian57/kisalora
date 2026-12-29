"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { Icon, type IconName } from "@/app/studio-icon";
import { HistoryTimelineSkeleton } from "@/app/studio-skeletons";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { CharacterHistoryChangeType } from "@/db/schema";
import type { CharacterHistoryEntry } from "@/modules/story/character-history";
import prodCss from "../production.module.css";
import css from "./character-tabs.module.css";

const changeTypeIcon: Record<CharacterHistoryChangeType, IconName> = {
  created: "plus",
  profile_edited: "edit",
  persona_edited: "persona",
  gallery_updated: "image",
  portrait_updated: "user",
  restored: "history",
};

export function CharacterHistoryPanel({
  characterId,
  entries,
  loading,
  editable,
  previewId,
  onSelectPreview,
  onRestored,
}: {
  characterId: string;
  entries: CharacterHistoryEntry[];
  loading: boolean;
  editable: boolean;
  previewId: string | null;
  onSelectPreview: (entry: CharacterHistoryEntry | null) => void;
  onRestored: () => Promise<void>;
}) {
  const locale = useLocale();
  const t = useTranslations("production");
  const pt = useTranslations("persona");
  const router = useRouter();
  const [restoreTarget, setRestoreTarget] = useState<CharacterHistoryEntry | null>(null);
  const [busy, setBusy] = useState(false);

  const fmt = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  function formatLabel(entry: CharacterHistoryEntry) {
    if (entry.changeType === "restored") {
      return t("historyTypes.restored", { summary: entry.summary || "" });
    }
    const base = t(`historyTypes.${entry.changeType}`);
    return entry.summary ? `${base} · ${entry.summary}` : base;
  }

  async function handleConfirmRestore() {
    if (!restoreTarget || !editable || busy) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/v1/characters/${encodeURIComponent(characterId)}/history/${encodeURIComponent(restoreTarget.id)}/restore`,
        { method: "POST" },
      );
      if (!res.ok) {
        notifyError(t("invalid"));
        return;
      }
      const restoredNo = restoreTarget.versionNumber;
      setRestoreTarget(null);
      onSelectPreview(null);
      notifySuccess(t("historyRestoredSuccess", { version: restoredNo }));
      await onRestored();
      router.refresh();
    } catch {
      notifyError(t("invalid"));
    } finally {
      setBusy(false);
    }
  }

  const latestId = entries[0]?.id ?? null;

  return (
    <div className={css.historyShell}>
      <p className={css.historyIntro}>{t("historySubtitle")}</p>

      {loading ? (
        <HistoryTimelineSkeleton label={t("loading")} rows={5} />
      ) : !entries.length ? (
        <StudioHubEmpty
          embedded
          headingLevel={3}
          icon="history"
          title={t("historyEmptyTitle")}
          description={t("historyEmptyBody")}
        />
      ) : (
        <div className={css.historyTimeline} role="list">
          {entries.map((entry, index) => {
            const isCurrent = entry.id === latestId;
            const isSelected = previewId ? entry.id === previewId : isCurrent;

            return (
              <div key={entry.id} className={css.historyNodeRow} role="listitem">
                <div className={css.historyRail} aria-hidden="true">
                  <span
                    className={css.historyDot}
                    data-current={isCurrent || undefined}
                    data-selected={isSelected || undefined}
                  >
                    <Icon name={changeTypeIcon[entry.changeType]} size={11} />
                  </span>
                  {index < entries.length - 1 && <span className={css.historyRailLine} />}
                </div>

                <div
                  className={css.historyItem}
                  data-current={isCurrent || undefined}
                  data-selected={isSelected || undefined}
                  data-preview={!isCurrent && isSelected || undefined}
                >
                  <button
                    type="button"
                    className={css.historySelectBtn}
                    onClick={() => onSelectPreview(isCurrent ? null : entry)}
                  >
                    <span className={css.historyItemHead}>
                      <strong className={css.historyNum}>#{entry.versionNumber}</strong>
                      {!isCurrent && isSelected && (
                        <span className={css.historyPreviewPill}>{t("historyPreviewingBadge")}</span>
                      )}
                      <span className={css.historyTime}>{fmt.format(new Date(entry.createdAt))}</span>
                    </span>
                    <span className={css.historySummary}>{formatLabel(entry)}</span>
                    {entry.actorName && (
                      <span className={css.historyActor}>
                        <Icon name="user" size={11} />
                        {entry.actorName}
                      </span>
                    )}
                  </button>

                  {!isCurrent && isSelected && editable && (
                    <div className={css.historyItemActions}>
                      <button
                        type="button"
                        className={prodCss.primary}
                        style={{ flex: "1 1 auto", minHeight: 30, fontSize: 11.5 }}
                        disabled={busy}
                        onClick={() => setRestoreTarget(entry)}
                      >
                        <Icon name="history" size={13} />
                        {busy ? t("historyRestoring") : t("historyRestore")}
                      </button>
                      <button
                        type="button"
                        className={prodCss.btn}
                        style={{ minHeight: 30, fontSize: 11.5 }}
                        disabled={busy}
                        onClick={() => onSelectPreview(null)}
                      >
                        {pt("cancel")}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {restoreTarget && (
        <ConfirmationDialog
          title={t("historyRestoreTitle", { version: restoreTarget.versionNumber })}
          message={t("historyRestoreBody", { version: restoreTarget.versionNumber })}
          label={t("historyRestore")}
          cancelLabel={pt("cancel")}
          onClose={() => setRestoreTarget(null)}
          onConfirm={handleConfirmRestore}
        />
      )}
    </div>
  );
}
