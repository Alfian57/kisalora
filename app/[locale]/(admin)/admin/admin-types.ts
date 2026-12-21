import type { PlanLimits } from "@/modules/plans/catalog";

export type OperationalStatus = {
  status: "running" | "succeeded" | "failed";
  runId?: string;
  snapshotId?: string;
  startedAtUtc?: string | Date;
  completedAtUtc?: string | Date;
};

export type AdminOverviewData = {
  accounts: number;
  universes: number;
  images: number;
  imageBytes: number;
  media: { files: number; bytes: number };
  queue: {
    generation: Array<{ status: string; total: number }>;
    renders: Array<{ status: string; total: number }>;
    pendingOutbox: number;
    generationFailures: Array<{ id: string; status: string; modelCode: string; providerMode: string; errorCode: string | null; createdAt: string | Date }>;
    renderFailures: Array<{ id: string; status: string; errorCode: string | null; createdAt: string | Date }>;
    recentJobs: Array<{ id: string; status: string; modelCode: string; providerMode: string; attempts: number; errorCode: string | null; updatedAt: string | Date }>;
    recentRenders: Array<{ id: string; status: string; errorCode: string | null; updatedAt: string | Date }>;
  };
  provider: {
    generationMode: string;
    paymentMode: string;
    estimatedSpendTodayMicroUsd: number;
    estimatedSpendMonthMicroUsd: number;
    dailyBudgetMicroUsd: number | null;
    monthlyBudgetMicroUsd: number | null;
  };
  worker: { lastSeenAt: string | Date | null };
  billing: {
    openReviews: Array<{ id: string; ownerUserId: string; email: string; intentId: string | null;
      providerPaymentId: string; kind: string | null; code: string | null; priceCents: number | null;
      currency: string | null; providerMode: string; createdAt: string | Date }>;
    webhookCount: number;
    webhookFailureCount: number;
    latestWebhook: { eventType: string; paymentMode: string; receivedAt: string | Date } | null;
    recentWebhooks: Array<{ eventId: string; eventType: string; paymentMode: string; receivedAt: string | Date }>;
    failedWebhooks: Array<{ eventId: string; paymentMode: string; failureCode: string; attempts: number; lastSeenAt: string | Date }>;
  };
  storage: {
    disk: { totalBytes: number; freeBytes: number; usedBytes: number } | null;
    backups: OperationalStatus | null;
    restore: OperationalStatus | null;
  };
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
};

export type AdminCreditLedgerEntry = {
  id: string;
  source: string;
  type: string;
  availableDelta: number;
  reservedDelta: number;
  createdAt: string;
};
