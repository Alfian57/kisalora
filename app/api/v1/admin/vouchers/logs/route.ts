import { z } from "zod";
import { getDatabase } from "@/db/client";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { listVoucherRedemptionLogs, listVoucherRedemptionLogsPage } from "@/modules/billing/vouchers";

const querySchema = z.object({
  code: z.string().trim().max(32).optional(),
  q: z.string().trim().max(120).optional(),
  status: z.enum(["RESERVED", "REDEEMED", "RELEASED", "REFUNDED"]).optional(),
  mode: z.enum(["mock", "test", "live"]).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  format: z.enum(["json", "csv"]).optional(),
});

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const parsed = querySchema.safeParse({
    code: url.searchParams.get("code") || undefined,
    q: url.searchParams.get("q") || undefined,
    status: url.searchParams.get("status") || undefined,
    mode: url.searchParams.get("mode") || undefined,
    from: url.searchParams.get("from") || undefined,
    to: url.searchParams.get("to") || undefined,
    limit: url.searchParams.get("limit") || undefined,
    format: url.searchParams.get("format") || undefined,
  });

  if (parsed.success && parsed.data.format === "csv") {
    try {
      await requireApiAdminAccount();
      const rows = await listVoucherRedemptionLogs(getDatabase(), {
        voucherCode: parsed.data.code,
        query: parsed.data.q,
        status: parsed.data.status,
        paymentMode: parsed.data.mode,
        from: parsed.data.from ? new Date(parsed.data.from) : undefined,
        to: parsed.data.to ? new Date(parsed.data.to) : undefined,
        limit: parsed.data.limit ?? 500,
      });
      const headers = [
        "Claimed At (UTC+7)",
        "Settled At (UTC+7)",
        "Voucher Code",
        "Free Plan Voucher",
        "User Name",
        "User Email",
        "Item",
        "Billing Interval",
        "Original USD",
        "Discount USD",
        "Final USD",
        "Status",
        "Payment Mode",
        "Provider Payment ID",
        "Provider Subscription ID",
      ];
      const lines = [
        headers.map(escapeCsvCell).join(","),
        ...rows.map((r) => [
          formatAppDateTime(r.createdAt, "en"),
          r.settledAt ? formatAppDateTime(r.settledAt, "en") : "",
          r.voucherCode,
          r.isFreePlanVoucher ? "YES" : "NO",
          r.userName ?? "",
          r.userEmail,
          r.itemCode ? `${r.itemKind ?? ""}:${r.itemCode}` : "",
          r.billingInterval ?? "",
          (r.originalPriceCents / 100).toFixed(2),
          (r.discountCents / 100).toFixed(2),
          (r.finalPriceCents / 100).toFixed(2),
          r.status,
          r.paymentMode,
          r.providerPaymentId ?? "",
          r.providerSubscriptionId ?? "",
        ].map(escapeCsvCell).join(",")),
      ];
      return new Response(lines.join("\n"), {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="kisalora-voucher-logs.csv"',
          "cache-control": "no-store",
        },
      });
    } catch {
      return apiResponse(async () => {
        await requireApiAdminAccount();
        return { items: [] };
      });
    }
  }

  return apiResponse(async () => {
    await requireApiAdminAccount();
    const params = querySchema.parse({
      code: url.searchParams.get("code") || undefined,
      q: url.searchParams.get("q") || undefined,
      status: url.searchParams.get("status") || undefined,
      mode: url.searchParams.get("mode") || undefined,
      from: url.searchParams.get("from") || undefined,
      to: url.searchParams.get("to") || undefined,
      page: url.searchParams.get("page") || undefined,
      limit: url.searchParams.get("limit") || undefined,
    });
    if (params.page !== undefined) {
      return listVoucherRedemptionLogsPage(getDatabase(), {
        voucherCode: params.code,
        query: params.q,
        status: params.status,
        paymentMode: params.mode,
        from: params.from ? new Date(params.from) : undefined,
        to: params.to ? new Date(params.to) : undefined,
        page: params.page,
        limit: params.limit ?? 25,
      });
    }
    const items = await listVoucherRedemptionLogs(getDatabase(), {
      voucherCode: params.code,
      query: params.q,
      status: params.status,
      paymentMode: params.mode,
      from: params.from ? new Date(params.from) : undefined,
      to: params.to ? new Date(params.to) : undefined,
      limit: params.limit,
    });
    return { items };
  });
}
