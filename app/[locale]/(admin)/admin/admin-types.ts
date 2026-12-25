import type { PlanLimits } from "@/modules/plans/catalog";
import type { SupportChatSetting } from "@/modules/support/settings-contract";

export type AdminSupportChatSummary = {
  settings: SupportChatSetting;
  updatedAt: string | null;
  llmProviderMode: "mock" | "openrouter" | "direct";
};

export type AdminPlanVersion = {
  id: string;
  code: string;
  version: number;
  priceCents: number;
  currency: string;
  active: boolean;
  limits: PlanLimits;
  products: Array<{ planId: string; paymentMode: string; productId: string; verifiedPriceCents: number; currency: string; validatedAt: string | Date }>;
};

export type AdminModelVersion = {
  id: string;
  code: string;
  version: number;
  active: boolean;
  enabled: boolean;
  credits: number;
  displayName?: string;
  kind?: "image" | "video" | "llm" | "audio";
  provider?: string;
  endpoint?: string;
  tier?: "draft" | "standard" | "premium";
  estimatedCostMicroUsd?: number;
  costPerCreditMicroUsd?: number;
  withinCostCeiling?: boolean;
};

export type AdminAccount = {
  id: string;
  name: string;
  email: string;
  role: "user" | "admin";
  emailVerified: boolean;
  createdAt: string;
  paymentMode: "mock" | "test" | "live";
  plan: string;
  periodEnd: string | null;
  availableCredits: number;
  reservedCredits: number;
  avatarUrl?: string | null;
};
