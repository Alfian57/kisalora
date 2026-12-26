import Image from "next/image";
import Link from "next/link";
import { getLocale, getMessages } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import { universeId } from "@/modules/universe/schemas";
import { listAvailableTemplates } from "@/modules/universe/templates";
import styles from "@/app/workspace.module.css";
import { UniverseForm } from "../../universe-form";
import { ImportPortableCard } from "./import-portable-card";

export const instant = false;

export default async function NewUniversePage({ searchParams }: PageProps<"/[locale]/studio/universes/new">) {
  const [locale, { studio: copy, hub, portableImport }, query] = await Promise.all([getLocale(), getMessages(), searchParams]);
  const account = await requireAccount(locale);
  const templates = await listAvailableTemplates(account.id);
  const parsedTemplateId = universeId.safeParse(query.templateId);
  const template = parsedTemplateId.success
    ? { templateId: parsedTemplateId.data }
    : query.template === "verdant"
      ? { name: hub.demoTitle, template: "verdant" as const }
      : undefined;
  const folder = universeId.safeParse(query.folder);
  return (
    <div style={{ maxWidth: "44rem" }}>
      <Link className={styles.breadcrumb} href={`/${locale}/studio`}>{hub.goToProjects}</Link>
      <div className={styles.panel}>
        <h1 className={styles.title}>{copy.new}</h1>
        {query.template === "verdant" && !parsedTemplateId.success && <Image className={`${styles.assetImage} ${styles.section}`} src="/marketing/landing/shot-s02.webp"
          width={720} height={405} alt="" />}
        <UniverseForm copy={copy} defaultLanguage={locale} destination={`/${locale}/studio/universes`}
          preset={template} templates={templates} folderId={folder.data} />
      </div>
      <ImportPortableCard copy={portableImport} locale={locale} />
    </div>
  );
}
