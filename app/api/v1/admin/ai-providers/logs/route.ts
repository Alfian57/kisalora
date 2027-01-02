import { z } from "zod";
import { getDatabase } from "@/db/client";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { formatAppDateTime } from "@/lib/time/jakarta";
import {
  aiProviderLogCategories,
  aiProviderLogFilterSchema,
  aiProviderLogModes,
  aiProviderLogProviders,
  aiProviderLogRanges,
  aiProviderLogStatuses,
  listAiProviderLogsForExport,
  listAiProviderLogsPage,
} from "@/modules/admin/ai-provider-logs";

const exportQuerySchema = z.object({
  provider: z.enum(aiProviderLogProviders).optional(),
  providerMode: z.enum(aiProviderLogModes).optional(),
  category: z.enum(aiProviderLogCategories).optional(),
  status: z.enum(aiProviderLogStatuses).optional(),
  range: z.enum(aiProviderLogRanges).default("7d"),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  q: z.string().trim().max(120).optional(),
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

function formatMicroUsdCsv(microUsd: number | null): string {
  if (microUsd === null) return "";
  return (microUsd / 1_000_000).toFixed(6);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const rawFormat = url.searchParams.get("format") || undefined;

  if (rawFormat === "csv") {
    try {
      await requireApiAdminAccount();
      const params = exportQuerySchema.parse({
        provider: url.searchParams.get("provider") || undefined,
        providerMode: url.searchParams.get("providerMode") || undefined,
        category: url.searchParams.get("category") || undefined,
        status: url.searchParams.get("status") || undefined,
        range: url.searchParams.get("range") || undefined,
        from: url.searchParams.get("from") || undefined,
        to: url.searchParams.get("to") || undefined,
        q: url.searchParams.get("q") || undefined,
        limit: url.searchParams.get("limit") || undefined,
        format: "csv",
      });

      const rows = await listAiProviderLogsForExport(getDatabase(), params);
      const headers = [
        "Timestamp (UTC+7)",
        "Started At (UTC+7)",
        "Completed At (UTC+7)",
        "Provider",
        "Mode",
        "Category",
        "Operation",
        "Feature",
        "Model Code",
        "Provider Model ID",
        "Endpoint",
        "Status",
        "HTTP Status",
        "Response Time (ms)",
        "Failover Attempts",
        "Key Label",
        "Key Prefix",
        "Input Tokens",
        "Output Tokens",
        "Cached Tokens",
        "Estimated Cost (USD)",
        "Actual Cost (USD)",
        "Provider Request ID",
        "Job ID",
        "User Email",
        "Error Code",
        "Error Category",
        "Error Message",
      ];

      const lines = [
        headers.map(escapeCsvCell).join(","),
        ...rows.map((row) => [
          formatAppDateTime(row.createdAt, "en"),
          formatAppDateTime(row.startedAt, "en"),
          formatAppDateTime(row.completedAt, "en"),
          row.provider,
          row.providerMode,
          row.category,
          row.operation,
          row.feature,
          row.modelCode ?? "",
          row.providerModelId ?? "",
          row.endpoint ?? "",
          row.status,
          row.httpStatus ?? "",
          row.responseTimeMs,
          row.failoverAttempts,
          row.keyLabelSnapshot ?? "",
          row.keyPrefixSnapshot ?? "",
          row.inputTokens ?? "",
          row.outputTokens ?? "",
          row.cachedTokens ?? "",
          formatMicroUsdCsv(row.estimatedCostMicroUsd),
          formatMicroUsdCsv(row.actualCostMicroUsd),
          row.providerRequestId ?? "",
          row.jobId ?? "",
          row.ownerEmail ?? "",
          row.errorCode ?? "",
          row.errorCategory ?? "",
          row.errorMessage ?? "",
        ].map(escapeCsvCell).join(",")),
      ];

      return new Response(lines.join("\n"), {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="kisalora-ai-provider-logs.csv"',
          "cache-control": "no-store",
        },
      });
    } catch (error) {
      return apiResponse(async () => {
        await requireApiAdminAccount();
        throw error;
      });
    }
  }

  return apiResponse(async () => {
    await requireApiAdminAccount();
    const filters = aiProviderLogFilterSchema.parse({
      provider: url.searchParams.get("provider") || undefined,
      providerMode: url.searchParams.get("providerMode") || undefined,
      category: url.searchParams.get("category") || undefined,
      status: url.searchParams.get("status") || undefined,
      range: url.searchParams.get("range") || undefined,
      from: url.searchParams.get("from") || undefined,
      to: url.searchParams.get("to") || undefined,
      q: url.searchParams.get("q") || undefined,
      page: url.searchParams.get("page") || undefined,
      limit: url.searchParams.get("limit") || undefined,
    });
    return listAiProviderLogsPage(getDatabase(), filters);
  });
}
