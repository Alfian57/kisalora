"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import type { ConnectedEntityLink } from "@/modules/universe/connections";
import { Still } from "./creative-ui";
import styles from "./entity-connections.module.css";

const entityIcon: Record<ConnectedEntityLink["entityType"], IconName> = {
  character: "user",
  place: "mapPin",
  world: "book",
  story: "film",
  scene: "storyboard",
};

export function EntityPeekDrawer({
  entity,
  onClose,
}: {
  entity: ConnectedEntityLink | null;
  onClose: () => void;
}) {
  const t = useTranslations("universeUx");
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (entity && !dialog.open) {
      dialog.showModal();
    } else if (!entity && dialog.open) {
      dialog.close();
    }
  }, [entity]);

  const typeLabelKey = entity
    ? (`entityType${entity.entityType.charAt(0).toUpperCase()}${entity.entityType.slice(1)}` as
        | "entityTypeCharacter"
        | "entityTypePlace"
        | "entityTypeWorld"
        | "entityTypeStory"
        | "entityTypeScene")
    : "entityTypeCharacter";

  return (
    <WorkspaceDialog
      ref={dialogRef}
      title={entity?.title ?? t("quickPeek")}
      onClose={onClose}
      headerAction={
        <Tooltip content={t("quickJumpClose")} side="bottom">
          <button
            type="button"
            className={styles.iconBtn}
            aria-label={t("quickJumpClose")}
            onClick={() => dialogRef.current?.close()}
          >
            <Icon name="close" size={16} />
          </button>
        </Tooltip>
      }
    >
      {entity && (
        <div className={styles.peekBody}>
          <div className={styles.peekHero}>
            <div className={styles.peekVisual}>
              <Still id={entity.imageId} alt={entity.title} icon={entityIcon[entity.entityType]} />
            </div>
            <div className={styles.peekMeta}>
              <span className={styles.peekKicker}>
                <Icon name={entityIcon[entity.entityType]} size={12} />
                <span>{t(typeLabelKey)}</span>
              </span>
              <h3 className={styles.peekTitle}>{entity.title}</h3>
              {(entity.relationLabel || entity.subtitle) && (
                <p className={styles.peekSub}>
                  {[entity.relationLabel, entity.subtitle].filter(Boolean).join(" · ")}
                </p>
              )}
            </div>
          </div>

          <p className={styles.peekProse}>
            {entity.summary || entity.notes || t("noSummary")}
          </p>

          <div className={styles.peekFooter}>
            <Link
              href={entity.href}
              className={styles.peekOpenLink}
              onClick={() => dialogRef.current?.close()}
            >
              <span>{t("openFullPage")}</span>
              <Icon name="arrowRight" size={14} />
            </Link>
          </div>
        </div>
      )}
    </WorkspaceDialog>
  );
}
