import { getLocale, getMessages } from "next-intl/server";
import { redirect } from "next/navigation";
import { requireAuthenticatedAccount } from "@/lib/auth/session";
import { listAvailableTemplates } from "@/modules/universe/templates";
import { TemplatesHub } from "./templates-hub";

export const instant = false;

export default async function StudioTemplatesPage() {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAuthenticatedAccount(locale);
  if (account.role === "admin") redirect(`/${locale}/admin/templates`);
  const initial = account.mustChangePassword
    ? { personal: [], global: [] }
    : await listAvailableTemplates(account.id);
  return (
    <TemplatesHub
      initial={initial}
      studioCopy={messages.studio}
      locale={locale}
      portableImportCopy={account.mustChangePassword ? undefined : messages.portableImport}
    />
  );
}
