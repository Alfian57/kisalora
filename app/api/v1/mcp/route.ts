import { NextResponse } from "next/server";
import { ApiError } from "@/lib/api-error";
import { readJson } from "@/lib/http";
import { dispatchMcpMessage, jsonRpcError } from "@/modules/mcp/protocol";
import { authenticateMcpBearer } from "@/modules/mcp/tokens";

const BASE_HEADERS = { "Cache-Control": "private, no-store" };

function checkOriginIfPresent(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return; // Allow non-browser CLI agents with valid Bearer token
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    throw new ApiError(403, "ORIGIN_FORBIDDEN", "errors.forbidden");
  }
  const appOrigin = new URL(process.env.APP_URL?.trim() || request.url).origin;
  const isLocal = process.env.NODE_ENV !== "production"
    && (originUrl.hostname === "localhost" || originUrl.hostname === "127.0.0.1");
  if (originUrl.origin !== appOrigin && !isLocal) {
    throw new ApiError(403, "ORIGIN_FORBIDDEN", "errors.forbidden");
  }
}

export async function POST(request: Request) {
  try {
    checkOriginIfPresent(request);
    const ctx = await authenticateMcpBearer(request.headers.get("authorization"));
    let body: unknown;
    try {
      body = await readJson(request, 2_097_152);
    } catch (error) {
      if (error instanceof ApiError) {
        return NextResponse.json(jsonRpcError(null, -32600, error.code), {
          status: error.status,
          headers: BASE_HEADERS,
        });
      }
      return NextResponse.json(jsonRpcError(null, -32700, "Parse error"), {
        status: 400,
        headers: BASE_HEADERS,
      });
    }

    const result = await dispatchMcpMessage(body, ctx);
    if (result === null) {
      return new NextResponse(null, { status: 202, headers: BASE_HEADERS });
    }
    return NextResponse.json(result, { status: 200, headers: BASE_HEADERS });
  } catch (error) {
    if (error instanceof ApiError) {
      const headers = error.retryAfter
        ? { ...BASE_HEADERS, "Retry-After": String(error.retryAfter) }
        : BASE_HEADERS;
      return NextResponse.json(jsonRpcError(null, -32001, error.code), {
        status: error.status,
        headers,
      });
    }
    return NextResponse.json(jsonRpcError(null, -32603, "Internal error"), {
      status: 500,
      headers: BASE_HEADERS,
    });
  }
}

export async function GET() {
  return new NextResponse(null, {
    status: 405,
    headers: { ...BASE_HEADERS, Allow: "POST, DELETE" },
  });
}

export async function DELETE(request: Request) {
  try {
    checkOriginIfPresent(request);
    await authenticateMcpBearer(request.headers.get("authorization"));
    return new NextResponse(null, { status: 204, headers: BASE_HEADERS });
  } catch (error) {
    if (error instanceof ApiError) {
      return NextResponse.json(jsonRpcError(null, -32001, error.code), {
        status: error.status,
        headers: BASE_HEADERS,
      });
    }
    return NextResponse.json(jsonRpcError(null, -32603, "Internal error"), {
      status: 500,
      headers: BASE_HEADERS,
    });
  }
}
