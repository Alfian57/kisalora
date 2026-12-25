import Image from "next/image";
import { Icon } from "@/app/studio-icon";
import styles from "./overview.module.css";

type ProjectHeroProps = {
  name: string;
  description: string | null;
  genre: string | null;
  projectLanguage: string;
  coverAssetId: string | null;
  collaboratorsLabel: string;
  durationLabel: string;
  updatedLabel: string;
};

export function ProjectHero({
  name,
  description,
  genre,
  projectLanguage,
  coverAssetId,
  collaboratorsLabel,
  durationLabel,
  updatedLabel,
}: ProjectHeroProps) {
  return (
    <header className={`${styles.hero}${coverAssetId ? ` ${styles.heroHasCover}` : ""}`}>
      {coverAssetId && (
        <div className={styles.heroBackdrop} aria-hidden="true">
          <Image src={`/api/v1/assets/${coverAssetId}/content`} alt="" fill unoptimized sizes="(max-width: 1480px) 100vw, 1480px" />
        </div>
      )}

      <div className={styles.heroMain}>
        <div className={styles.heroInfo}>
          <h1>{name}</h1>
          {description && <p className={styles.heroDesc}>{description}</p>}
          <div className={styles.metaPills}>
            {genre && <span className={styles.pill}><Icon name="tag" size={12} />{genre}</span>}
            <span className={styles.pill}><Icon name="globe" size={12} />{projectLanguage.toUpperCase()}</span>
            <span className={styles.pill}><Icon name="users" size={12} />{collaboratorsLabel}</span>
            <span className={`${styles.pill} ${styles.pillGold}`}>
              <Icon name="timeline" size={12} />{durationLabel}
            </span>
            <span className={styles.pill}><Icon name="clock" size={12} />{updatedLabel}</span>
          </div>
        </div>
      </div>
    </header>
  );
}
