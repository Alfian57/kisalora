"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/studio-icon";
import { StudioActionDialog } from "@/app/studio-action-dialog";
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

  const typeLabelKey = entity
    ? (`entityType${entity.entityType.charAt(0).toUpperCase()}${entity.entityType.slice(1)}` as
        | "entityTypeCharacter"
        | "entityTypePlace"
        | "entityTypeWorld"
        | "entityTypeStory"
        | "entityTypeScene")
    : "entityTypeCharacter";

  return (
    <StudioActionDialog
      open={Boolean(entity)}
      title={entity?.title ?? t("quickPeek")}
      onClose={onClose}
    >
      {entity && (
        <div className={styles.peekBody}>
          <div className={styles.peekHero}>
            <div className={styles.peekVisual} data-empty={!entity.imageId || undefined}>
              <Still id={entity.imageId} alt={entity.title} icon={entityIcon[entity.entityType]} />
            </div>
            <div className={styles.peekMeta}>
              <span className={styles.peekKicker}>
                <Icon name={entityIcon[entity.entityType]} size={12} />
                <span>{t(typeLabelKey)}</span>
              </span>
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
              onClick={onClose}
            >
              <span>{t("openFullPage")}</span>
            </Link>
          </div>
        </div>
      )}
    </StudioActionDialog>
  );
}
