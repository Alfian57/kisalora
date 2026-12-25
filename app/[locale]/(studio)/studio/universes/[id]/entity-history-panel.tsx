"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { Icon, type IconName } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { EntityHistoryChangeType } from "@/db/schema";
import type { EntityHistoryEntry } from "@/modules/history/entity-history";
import prodCss from "./production.module.css";
import css from "./studio-cards.module.css";

const changeTypeIcons: Record<EntityHistoryChangeType, IconName> = {
  created: "plus",
  edited: "edit",
  profile_edited: "book",
  archived: "archive",
  restored_archive: "history",
  story_edited: "book",
  scene_created: "plus",
  scene_edited: "layers",
  scene_deleted: "trash",
  scenes_reordered: "sliders",
  shot_created: "plus",
  shot_edited: "film",
  shot_deleted: "trash",
  shots_reordered: "sliders",
  dialogue_edited: "mic",
  timeline_saved: "scissors",
  timeline_assembled: "storyboard",
  relationship_created: "plus",
  relationship_edited: "network",
  relationship_deleted: "trash",
  connection_created: "plus",
  connection_edited: "link",
  connection_deleted: "trash",
  layout_saved: "sliders",
  asset_approved: "check",
  restored: "history",
};

export function EntityHistoryPanel<TSnapshot = Record<string, unknown>>({
  entries,
  loading,
  editable,
  previewId,
  restorePath,
  onSelectPreview,
  onRestored,
  compact = false,
  contextLabel,
}: {
  entries: EntityHistoryEntry<TSnapshot>[];
  loading: boolean;
  editable: boolean;
  previewId: string | null;
  restorePath: (historyId: string) => string;
  onSelectPreview: (entry: EntityHistoryEntry<TSnapshot> | null) => void;
  onRestored: (responseJson: unknown) => Promise<void> | void;
  compact?: boolean;
  contextLabel?: string;
}) {
  const locale = useLocale();
  const t = useTranslations("production");
  const pt = useTranslations("persona");
  const [restoreTarget, setRestoreTarget] = useState<EntityHistoryEntry<TSnapshot> | null>(null);
  const [busy, setBusy] = useState(false);

  const fmt = new Intl.DateTimeFormat(locale, {
    dateStyle: compact ? "short" : "medium",
    timeStyle: "short",
  });

  function formatLabel(entry: EntityHistoryEntry<TSnapshot>) {
    if (entry.changeType === "restored") {
      return t("historyTypes.restored", { summary: entry.summary || "" });
    }
    const base = t(`entityHistoryTypes.${entry.changeType}`);
    return entry.summary ? `${base} · ${entry.summary}` : base;
  }

  async function handleConfirmRestore() {
    if (!restoreTarget || !editable || busy) return;
    setBusy(true);
    try {
      const res = await fetch(restorePath(restoreTarget.id), { method: "POST" });
      if (!res.ok) {
        notifyError(t("invalid"));
        return;
      }
      const json: unknown = await res.json().catch(() => null);
      const restoredNo = restoreTarget.versionNumber;
      setRestoreTarget(null);
      onSelectPreview(null);
      notifySuccess(t("entityHistoryRestoredSuccess", { version: restoredNo }));
      await onRestored(json);
    } catch {
      notifyError(t("invalid"));
    } finally {
      setBusy(false);
    }
  }

  const latestId = entries[0]?.id ?? null;

  return (
    <div className={css.historyShell}>
      {contextLabel && (
        <strong style={{ fontSize: 12, color: "var(--studio-accent)" }}>{contextLabel}</strong>
      )}
      <p className={css.historyIntro}>{t("historySubtitle")}</p>

      {loading ? (
        <div className={css.historyEmpty}>
          <Icon name="history" size={20} />
          <p>{t("historyLoading")}</p>
        </div>
      ) : !entries.length ? (
        <div className={css.historyEmpty}>
          <span className={css.historyEmptyIcon}>
            <Icon name="history" size={18} />
          </span>
          <strong>{t("historyEmptyTitle")}</strong>
          <p>{t("historyEmptyBody")}</p>
        </div>
      ) : (
        <div className={css.historyTimeline} role="list">
          {entries.map((entry, index) => {
            const isCurrent = entry.id === latestId;
            const isSelected = previewId ? entry.id === previewId : isCurrent;
            const iconName = changeTypeIcons[entry.changeType] ?? "history";

            return (
              <div key={entry.id} className={css.historyNodeRow} role="listitem">
                <div className={css.historyRail} aria-hidden="true">
                  <span
                    className={css.historyDot}
                    data-current={isCurrent || undefined}
                    data-selected={isSelected || undefined}
                  >
                    <Icon name={iconName} size={11} />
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
          message={t("entityHistoryRestoreBody", { version: restoreTarget.versionNumber })}
          label={t("historyRestore")}
          cancelLabel={pt("cancel")}
          onClose={() => setRestoreTarget(null)}
          onConfirm={handleConfirmRestore}
        />
      )}
    </div>
  );
}
