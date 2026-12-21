import { getLocale, getMessages } from "next-intl/server";
import { requireAdminAccount } from "@/lib/auth/session";
import { adminOperations } from "@/modules/admin/overview";
import { AdminOverview } from "./admin-overview";
import { RestrictedAdminShell } from "./restricted-admin-shell";

export default async function AdminPage() {
  const [locale, { admin, generation, renderExport }] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAdminAccount(locale);
  if (account.mustChangePassword) return <RestrictedAdminShell copy={admin} />;
  const overview = await adminOperations(account.role);
  return <AdminOverview copy={admin} locale={locale} overview={overview}
    statuses={{ ...renderExport.status, ...generation.status }} />;
}
