import Image from "next/image";
import Link from "next/link";
import { getLocale, getMessages } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import { universeId } from "@/modules/universe/schemas";
import styles from "@/app/workspace.module.css";
import { UniverseForm } from "../../universe-form";

export const instant = false;

export default async function NewUniversePage({ searchParams }: PageProps<"/[locale]/studio/universes/new">) {
  const [locale, { studio: copy, hub }, query] = await Promise.all([getLocale(), getMessages(), searchParams]);
  await requireAccount(locale);
  const template = query.template === "verdant" ? { name: hub.demoTitle, template: "verdant" as const } : undefined;
  const folder = universeId.safeParse(query.folder);
  return (
    <div className={styles.narrow}>
      <Link className={styles.breadcrumb} href={`/${locale}/studio`}>{hub.goToProjects}</Link>
      <div className={styles.panel}>
        <h1 className={styles.title}>{copy.new}</h1>
        {template && <Image className={`${styles.assetImage} ${styles.section}`} src="/marketing/landing/shot-s02.webp"
          width={720} height={405} alt="" />}
        <p className={styles.intro}>{template ? hub.demoNote : hub.blankNote}</p>
        <UniverseForm copy={copy} defaultLanguage={locale} destination={`/${locale}/studio/universes`}
          preset={template} folderId={folder.data} />
      </div>
    </div>
  );
}
