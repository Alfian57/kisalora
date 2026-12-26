import { getLocale, getMessages } from "next-intl/server";
import { redirect } from "next/navigation";
import { requireAuthenticatedAccount } from "@/lib/auth/session";
import { listAvailableTemplates } from "@/modules/universe/templates";
import { ImportPortableCard } from "../universes/new/import-portable-card";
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
    <>
      <TemplatesHub initial={initial} studioCopy={messages.studio} />
      {!account.mustChangePassword && (
        <div style={{ maxWidth: "44rem" }}>
          <ImportPortableCard copy={messages.portableImport} locale={locale} />
        </div>
      )}
    </>
  );
}
