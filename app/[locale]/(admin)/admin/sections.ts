import type messages from "@/messages/en.json";
import type { IconName } from "@/app/studio-icon";

export type AdminSectionGroup = "primary" | "catalog" | "support" | "system";

export const adminSectionGroups: ReadonlyArray<{
  id: AdminSectionGroup;
  labelKey?: "navGroupCatalog" | "navGroupSupport" | "navGroupSystem";
}> = [
  { id: "primary" },
  { id: "catalog", labelKey: "navGroupCatalog" },
  { id: "support", labelKey: "navGroupSupport" },
  { id: "system", labelKey: "navGroupSystem" },
];

export const adminSections = [
  { segment: "", group: "primary", label: "overviewTitle", title: "title", icon: "home" },
  { segment: "analytics", group: "primary", label: "navAnalytics", title: "analyticsTitle", icon: "grid" },
  { segment: "accounts", group: "primary", label: "navAccounts", title: "lookupTitle", icon: "users" },
  { segment: "plans", group: "catalog", label: "navPlans", title: "plansTitle", icon: "layers" },
  { segment: "models", group: "catalog", label: "navModels", title: "modelsTitle", icon: "sliders" },
  { segment: "ai-providers", group: "catalog", label: "navAiProviders", title: "aiProvidersTitle", icon: "sparkles" },
  { segment: "vouchers", group: "catalog", label: "navVouchers", title: "vouchersTitle", icon: "tag" },
  { segment: "credit-resets", group: "catalog", label: "navCreditResets", title: "creditResetsTitle", icon: "refresh" },
  { segment: "templates", group: "catalog", label: "navTemplates", title: "templatesTitle", icon: "copy" },
  { segment: "billing-reviews", group: "catalog", label: "navBilling", title: "billingTitle", icon: "wallet" },
  { segment: "referrals", group: "catalog", label: "navReferrals", title: "referralsTitle", icon: "users" },
  { segment: "tickets", group: "support", label: "navTickets", title: "ticketsTitle", icon: "ticket" },
  { segment: "support-chat", group: "support", label: "navSupportChat", title: "supportChatMonitorTitle", icon: "chat" },
  { segment: "moderation", group: "support", label: "navModeration", title: "moderationTitle", icon: "list" },
  { segment: "audit-logs", group: "system", label: "navAuditLogs", title: "auditLogsTitle", icon: "clock" },
] as const satisfies ReadonlyArray<{
  segment: string;
  group: AdminSectionGroup;
  label: keyof typeof messages.admin;
  title: keyof typeof messages.admin | "moderationTitle";
  icon: IconName;
}>;
