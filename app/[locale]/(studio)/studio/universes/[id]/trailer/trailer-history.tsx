"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { ConfirmationButton } from "@/app/confirmation-button";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { TRAILER_PRESET_MAP, type TrailerPreset } from "@/modules/trailer/contracts";
import { studioPath } from "@/modules/universe/preferences";
import css from "../production.module.css";
import trailer from "./trailer-studio.module.css";

export type TrailerRow = {
  id: string;
  title?: string;
  storyId: string | null;
  storyTitle: string | null;
  storyDeleted?: boolean;
  mode: string;
  preset: string;
  aspectRatio: string;
  targetDurationSec: number;
  status: string;
  createdAt: string;
};

export function TrailerHistoryPanel({
  path,
  isId,
  editable,
  trailers,
  pagination,
  onDelete,
}: {
  path: string;
  isId: boolean;
  editable: boolean;
  trailers: TrailerRow[];
  pagination: { page: number; totalPages: number; total: number; limit: number };
  onDelete: (trailerId: string) => Promise<string | undefined>;
}) {
  const t = useTranslations("trailer");
  const totalCount = Math.max(pagination.total, trailers.length);

  return (
    <section className={trailer.historyCard} aria-labelledby="trailer-history-heading">
      <div className={trailer.historyHeader}>
        <div className={trailer.historyHeading}>
          <Icon name="history" size={16} />
          <h2 id="trailer-history-heading" className={trailer.historyTitle}>{t("historyTitle")}</h2>
        </div>
        <span className={trailer.historyCount}>{totalCount}</span>
      </div>

      {trailers.length === 0 ? (
        <div className={trailer.historyEmptyWrap}>
          <StudioHubEmpty embedded headingLevel={3} icon="film" title={t("historyTitle")} description={t("historyEmpty")} />
        </div>
      ) : (
        <>
          <div className={trailer.historyList}>
            {trailers.map((item) => {
              const presetInfo = TRAILER_PRESET_MAP.get(item.preset as TrailerPreset);
              const presetLabel = presetInfo
                ? (isId ? presetInfo.labelId : presetInfo.labelEn)
                : item.preset;

              return (
                <article key={item.id} className={trailer.historyItem}>
                  <div className={trailer.historyItemHead}>
                    <strong className={trailer.historyItemTitle}>
                      {item.storyTitle ?? item.title ?? presetLabel}
                    </strong>
                    <span className={trailer.historyMeta}>
                      {item.aspectRatio} · {item.targetDurationSec}s
                    </span>
                  </div>

                  <div className={trailer.historySubRow}>
                    <span>{presetLabel}</span>
                    <span aria-hidden="true" className={trailer.metaDot}>·</span>
                    <time dateTime={item.createdAt}>
                      {formatAppDateTime(item.createdAt, isId ? "id" : "en")}
                    </time>
                  </div>

                  {item.storyDeleted && (
                    <small className={trailer.deletedNote} role="status">{t("storyDeletedBadge")}</small>
                  )}

                  <div className={trailer.historyActions}>
                    {item.storyId && !item.storyDeleted && (
                      <>
                        <Link className={css.btn} href={studioPath(path, "edit", item.storyId)}>
                          <Icon name="scissors" size={13} />{t("openInSequencer")}
                        </Link>
                        <Link className={css.btn} href={studioPath(path, "storyboard", item.storyId)}>
                          <Icon name="storyboard" size={13} />{t("openStoryboard")}
                        </Link>
                      </>
                    )}
                    {editable && (
                      <span className={trailer.deleteAction}>
                        <ConfirmationButton
                          className={css.btn}
                          label={t("deleteHistory")}
                          message={t("deleteHistoryConfirm")}
                          subject={item.storyTitle ?? item.title ?? presetLabel}
                          onConfirm={() => onDelete(item.id)}
                        />
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          <StudioPagination
            compact
            page={pagination.page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            pageSize={pagination.limit}
            itemCount={trailers.length}
          />
        </>
      )}
    </section>
  );
}
