import type messages from "@/messages/en.json";
import type { IconName } from "@/app/studio-icon";

export const adminSections = [
  { segment: "", label: "overviewTitle", title: "title", icon: "home" },
  { segment: "accounts", label: "navAccounts", title: "lookupTitle", icon: "users" },
  { segment: "plans", label: "navPlans", title: "plansTitle", icon: "layers" },
  { segment: "templates", label: "navTemplates", title: "templatesTitle", icon: "copy" },
  { segment: "models", label: "navModels", title: "modelsTitle", icon: "sliders" },
  { segment: "tickets", label: "navTickets", title: "ticketsTitle", icon: "ticket" },
  { segment: "support-chat", label: "navSupportChat", title: "supportChatMonitorTitle", icon: "chat" },
  { segment: "vouchers", label: "navVouchers", title: "vouchersTitle", icon: "sparkles" },
  { segment: "billing-reviews", label: "navBilling", title: "billingTitle", icon: "wallet" },
  { segment: "moderation", label: "navModeration", title: "moderationTitle", icon: "list" },
  { segment: "audit-logs", label: "navAuditLogs", title: "auditLogsTitle", icon: "clock" },
] as const satisfies ReadonlyArray<{
  segment: string;
  label: keyof typeof messages.admin;
  title: keyof typeof messages.admin | "moderationTitle";
  icon: IconName;
}>;
