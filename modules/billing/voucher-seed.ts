export const PERMANENT_VOUCHER_CODE = "KISALORA10";

export const permanentVoucherSeed = {
  code: PERMANENT_VOUCHER_CODE,
  name: "Kisalora Forever 10%",
  description: "Permanent 10% off up to $3.00 maximum discount on eligible paid plans and credit top-ups.",
  discountType: "percentage_capped" as const,
  percentBps: 1000,
  fixedAmountCents: null,
  maxDiscountCents: 300,
  minPurchaseCents: 0,
  appliesTo: "all" as const,
  allowedPlanCodes: null,
  startsAt: null,
  expiresAt: null,
  maxTotalUses: null,
  maxUsesPerUser: null,
  recurringCycles: null,
  firstPurchaseOnly: false,
  isFreePlanVoucher: false,
  isPublicPromo: true,
  active: true,
};
