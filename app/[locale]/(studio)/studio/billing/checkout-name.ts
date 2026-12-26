import { paidPlans, topUpCodes } from "@/modules/billing/contracts";

export function checkoutName(
  item: { kind: string; code: string },
  labels: {
    projectPass: string;
    plan: (code: (typeof paidPlans)[number]) => string;
    pack: (code: (typeof topUpCodes)[number]) => string;
  },
) {
  if (item.kind === "project_pass") return labels.projectPass;
  if (item.kind === "topup") {
    const code = topUpCodes.find((code) => code === item.code);
    if (code) return labels.pack(code);
  }
  if (item.kind === "subscription") {
    const code = paidPlans.find((code) => code === item.code);
    if (code) return labels.plan(code);
  }
  return item.code || item.kind;
}
