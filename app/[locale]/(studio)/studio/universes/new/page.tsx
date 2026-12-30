import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import { universeId } from "@/modules/universe/schemas";

export const instant = false;

export default async function NewUniversePage({ searchParams }: PageProps<"/[locale]/studio/universes/new">) {
  const [locale, query] = await Promise.all([getLocale(), searchParams]);
  await requireAccount(locale);

  const params = new URLSearchParams();
  const parsedTemplateId = universeId.safeParse(query.templateId);
  const parsedFolder = universeId.safeParse(query.folder);
  if (parsedTemplateId.success) params.set("templateId", parsedTemplateId.data);
  else if (query.template === "verdant") params.set("template", "verdant");
  if (parsedFolder.success) params.set("folder", parsedFolder.data);

  const suffix = params.toString();
  redirect(suffix ? `/${locale}/studio?${suffix}` : `/${locale}/studio`);
}
