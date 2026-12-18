import Image from "next/image";
import { getTranslations } from "next-intl/server";
import character from "@/public/demo/elara-character-sheet.webp";
import location from "@/public/demo/verdant-archive-location.webp";
import styles from "./landing.module.css";

const openingShots = ["wide", "approach", "detail"] as const;

export async function WorldExample() {
  const t = await getTranslations("example");

  return (
    <section aria-labelledby="example-title" className={styles.example} id="example">
      <div className={styles.container}>
        <p className={styles.eyebrow}>{t("label")}</p>
        <h2 className={styles.sectionTitle} id="example-title" lang="en">
          {t("title")}
        </h2>
        <p className={styles.exampleIntro}>{t("description")}</p>

        <div className={styles.referenceGrid}>
          <figure className={styles.referenceCard}>
            <div className={styles.referenceArt}>
              <Image
                alt={t("location.alt")}
                className={styles.locationImage}
                fill
                sizes="(max-width: 760px) 100vw, (max-width: 1344px) 60vw, 780px"
                src={location}
              />
            </div>
            <figcaption className={styles.referenceCaption}>
              <p>{t("location.category")}</p>
              <h3>{t("location.title")}</h3>
            </figcaption>
          </figure>

          <figure className={styles.referenceCard}>
            <div className={styles.referenceArt}>
              <Image
                alt={t("character.alt")}
                className={styles.characterImage}
                fill
                sizes="(max-width: 760px) 100vw, (max-width: 1344px) 40vw, 515px"
                src={character}
              />
            </div>
            <figcaption className={styles.referenceCaption}>
              <p>{t("character.category")}</p>
              <h3>{t("character.title")}</h3>
            </figcaption>
          </figure>
        </div>

        <div className={styles.scene}>
          <div>
            <p className={styles.eyebrow}>{t("scene.category")}</p>
            <h3>{t("scene.title")}</h3>
          </div>
          <ol className={styles.shots} role="list">
            {openingShots.map((shot) => (
              <li key={shot}>
                <span>{t(`scene.${shot}`)}</span>
                <span className={styles.duration}>
                  {t("scene.duration", { seconds: 5 })}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
