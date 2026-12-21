import type { PlanLimits } from "@/modules/plans/catalog";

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
