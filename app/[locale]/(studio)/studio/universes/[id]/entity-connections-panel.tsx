"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import type { ConnectedEntityLink, EntityConnectionsBundle } from "@/modules/universe/connections";
import { Still } from "./creative-ui";
import { EntityPeekDrawer } from "./entity-peek-drawer";
import styles from "./entity-connections.module.css";

const entityIcon: Record<ConnectedEntityLink["entityType"], IconName> = {
  character: "user",
  place: "mapPin",
  world: "book",
  story: "film",
  scene: "storyboard",
};

export function EntityConnectionsPanel({
  connections,
  aiHandoffHref,
  aiStudioHref,
  aiHandoffLabel,
  showEmpty = true,
}: {
  connections?: EntityConnectionsBundle;
  aiHandoffHref?: string;
  aiStudioHref?: string;
  aiHandoffLabel?: string;
  showEmpty?: boolean;
}) {
  const t = useTranslations("universeUx");
  const [peeking, setPeeking] = useState<ConnectedEntityLink | null>(null);
  const resolvedAiHref = aiHandoffHref ?? aiStudioHref;
  const safeConn: EntityConnectionsBundle = connections ?? {
    characters: [],
    places: [],
    worldRecords: [],
    stories: [],
  };

  const allGroups: Array<{
    key: string;
    label: string;
    icon: IconName;
    items: ConnectedEntityLink[];
  }> = [
    { key: "characters", label: t("characters"), icon: "users", items: safeConn.characters },
    { key: "places", label: t("places"), icon: "mapPin", items: safeConn.places },
    { key: "worldRecords", label: t("worldRecords"), icon: "book", items: safeConn.worldRecords },
    { key: "stories", label: t("stories"), icon: "film", items: safeConn.stories },
  ];
  const groups = allGroups.filter((group) => group.items.length > 0);

  const total = groups.reduce((acc, g) => acc + g.items.length, 0);

  if (total === 0 && !showEmpty && !resolvedAiHref) return null;

  return (
    <section className={styles.panel}>
      <div className={styles.header}>
        <h3 className={styles.heading}>
          <Icon name="link" size={14} />
          <span>{t("connectionsTitle")}</span>
          <span className={styles.count}>· {total}</span>
        </h3>
        {resolvedAiHref && (
          <Tooltip content={aiHandoffLabel ?? t("sendToAi")} side="top">
            <Link href={resolvedAiHref} className={styles.aiHandoff}>
              <Icon name="sparkles" size={13} />
              <span>{aiHandoffLabel ?? t("sendToAi")}</span>
            </Link>
          </Tooltip>
        )}
      </div>

      {total === 0 ? (
        <p className={styles.empty}>{t("connectionsEmpty")}</p>
      ) : (
        groups.map((group) => (
          <div key={group.key} className={styles.group}>
            <div className={styles.groupTitle}>
              <Icon name={group.icon} size={12} />
              <span>{group.label}</span>
              <span className={styles.count}>· {group.items.length}</span>
            </div>
            <ul className={styles.list}>
              {group.items.map((item) => {
                const dirText = item.direction === "incoming"
                  ? t("incomingLink")
                  : item.direction === "outgoing"
                    ? t("outgoingLink")
                    : null;
                const subline = [dirText, item.subtitle].filter(Boolean).join(" · ");
                return (
                  <li key={`${item.entityType}-${item.id}-${item.relationLabel ?? ""}`} className={styles.row}>
                    <Link href={item.href} prefetch={false} className={styles.linkMain}>
                      <span className={styles.thumb}>
                        <Still id={item.imageId} alt={item.title} icon={entityIcon[item.entityType]} />
                      </span>
                      <span className={styles.meta}>
                        <span className={styles.titleLine}>
                          <span className={styles.title}>{item.title}</span>
                          {item.relationLabel && (
                            <span className={styles.relation}>· {item.relationLabel}</span>
                          )}
                        </span>
                        {subline && <span className={styles.subtitle}>{subline}</span>}
                      </span>
                    </Link>
                    <div className={styles.rowActions}>
                      <Tooltip content={t("quickPeek")} side="top">
                        <button
                          type="button"
                          className={styles.iconBtn}
                          aria-label={`${t("quickPeek")}: ${item.title}`}
                          onClick={() => setPeeking(item)}
                        >
                          <Icon name="eye" size={14} />
                        </button>
                      </Tooltip>
                      <Tooltip content={t("openFullPage")} side="top">
                        <Link
                          href={item.href}
                          prefetch={false}
                          className={styles.iconBtn}
                          aria-label={`${t("openFullPage")}: ${item.title}`}
                        >
                          <Icon name="arrowRight" size={14} />
                        </Link>
                      </Tooltip>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))
      )}

      <EntityPeekDrawer entity={peeking} onClose={() => setPeeking(null)} />
    </section>
  );
}

export function SceneContextStrip({
  location,
  cast,
  props,
  worldRecords,
  aiHandoffHref,
  sequencerHref,
  timelineClipCount,
}: {
  location: ConnectedEntityLink | null;
  cast: ConnectedEntityLink[];
  props: ConnectedEntityLink[];
  worldRecords: ConnectedEntityLink[];
  aiHandoffHref?: string;
  sequencerHref?: string;
  timelineClipCount?: number;
}) {
  const t = useTranslations("universeUx");
  const [peeking, setPeeking] = useState<ConnectedEntityLink | null>(null);

  const hasEntities = Boolean(location || cast.length || props.length || worldRecords.length);
  if (!hasEntities && !aiHandoffHref && !sequencerHref) return null;

  return (
    <section className={styles.contextStrip} aria-label={t("sceneContextTitle")}>
      <div className={styles.contextStripTop}>
        <span className={styles.heading}>
          <Icon name="compass" size={14} />
          <span>{t("sceneContextTitle")}</span>
        </span>
        <div className={styles.rowActions} style={{ gap: 8 }}>
          {aiHandoffHref && (
            <Tooltip content={t("sendToAi")} side="bottom">
              <Link href={aiHandoffHref} className={styles.aiHandoff}>
                <Icon name="sparkles" size={13} />
                <span>{t("sendToAi")}</span>
              </Link>
            </Tooltip>
          )}
          {sequencerHref && (
            <Tooltip content={t("openSequencer")} side="bottom">
              <Link href={sequencerHref} className={styles.contextEntityBtn}>
                <Icon name="timeline" size={13} />
                <span>
                  {t("openSequencer")}
                  {timelineClipCount ? ` · ${timelineClipCount}` : ""}
                </span>
              </Link>
            </Tooltip>
          )}
        </div>
      </div>

      {hasEntities && (
        <div className={styles.contextGrid}>
          {location && (
            <div className={styles.contextCluster}>
              <span className={styles.contextLabel}>
                <Icon name="mapPin" size={12} />
                {t("sceneLocation")}:
              </span>
              <Tooltip content={t("quickPeek")} side="top">
                <button
                  type="button"
                  className={styles.contextEntityBtn}
                  onClick={() => setPeeking(location)}
                >
                  {location.title}
                </button>
              </Tooltip>
            </div>
          )}

          {cast.length > 0 && (
            <div className={styles.contextCluster}>
              <span className={styles.contextLabel}>
                <Icon name="users" size={12} />
                {t("sceneCast")}:
              </span>
              {cast.map((person) => (
                <Tooltip key={person.id} content={t("quickPeek")} side="top">
                  <button
                    type="button"
                    className={styles.contextEntityBtn}
                    onClick={() => setPeeking(person)}
                  >
                    {person.title}
                  </button>
                </Tooltip>
              ))}
            </div>
          )}

          {props.length > 0 && (
            <div className={styles.contextCluster}>
              <span className={styles.contextLabel}>
                <Icon name="layers" size={12} />
                {t("sceneProps")}:
              </span>
              {props.map((item) => (
                <Tooltip key={item.id} content={t("quickPeek")} side="top">
                  <button
                    type="button"
                    className={styles.contextEntityBtn}
                    onClick={() => setPeeking(item)}
                  >
                    {item.title}
                  </button>
                </Tooltip>
              ))}
            </div>
          )}

          {worldRecords.length > 0 && (
            <div className={styles.contextCluster}>
              <span className={styles.contextLabel}>
                <Icon name="book" size={12} />
                {t("sceneWorld")}:
              </span>
              {worldRecords.slice(0, 6).map((item) => (
                <Tooltip key={item.id} content={t("quickPeek")} side="top">
                  <button
                    type="button"
                    className={styles.contextEntityBtn}
                    onClick={() => setPeeking(item)}
                  >
                    {item.title}
                  </button>
                </Tooltip>
              ))}
            </div>
          )}
        </div>
      )}

      <EntityPeekDrawer entity={peeking} onClose={() => setPeeking(null)} />
    </section>
  );
}
