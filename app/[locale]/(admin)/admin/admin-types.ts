import type { ActiveAiProvider } from "@/modules/generation/model-registry";
import type { PlanLimits } from "@/modules/plans/catalog";
import type { SupportChatSetting } from "@/modules/support/settings-contract";

export type AdminSupportChatSummary = {
  settings: SupportChatSetting;
  updatedAt: string | null;
  llmProviderMode: "mock" | "live";
  effectiveRuntime?: {
    mode: "rag_only" | "catalog";
    modelCode: string | null;
    provider: ActiveAiProvider | null;
    displayName: string;
    fallbackFromModelCode: string | null;
    fallbackReason: "provider_disabled" | "model_disabled" | null;
  };
};

export type AdminPlanVersion = {
  id: string;
  code: string;
  version: number;
  priceCents: number;
  annualPriceCents?: number;
  currency: string;
  active: boolean;
  limits: PlanLimits;
  products: Array<{
    planId: string;
    paymentMode: string;
    billingInterval?: string;
    productId: string;
    verifiedPriceCents: number;
    currency: string;
    validatedAt: string | Date;
  }>;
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
  providerEnabled?: boolean;
  effectiveEnabled?: boolean;
  endpoint?: string;
  tier?: "draft" | "standard" | "premium";
  estimatedCostMicroUsd?: number;
  syncedUnitPriceMicroUsd?: number | null;
  priceDriftStatus?: string;
  lastSyncedAt?: string | Date | null;
  costPerCreditMicroUsd?: number;
  withinCostCeiling?: boolean;
  capabilities?: {
    durationSeconds?: number;
    durationSpec?: {
      mode: "enum" | "range";
      allowedSeconds?: readonly number[];
      minSeconds?: number;
      maxSeconds?: number;
      defaultSeconds: number;
    };
    endFrameParam?: string | null;
  };
};

export type AdminAccount = {
  id: string;
  name: string;
  email: string;
  role: "user" | "admin";
  emailVerified: boolean;
  createdAt: string;
  deletedAt: string | null;
  paymentMode: "mock" | "test" | "live";
  plan: string;
  periodEnd: string | null;
  availableCredits: number;
  reservedCredits: number;
  avatarUrl?: string | null;
};
