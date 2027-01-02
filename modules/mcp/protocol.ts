import { z } from "zod";
import { ApiError } from "@/lib/api-error";
import type { McpAuthContext } from "./tokens";
import { mcpPrompts, type McpPromptDefinition } from "./prompts";
import { mcpResources, mcpTools, type McpResourceDefinition, type McpToolDefinition } from "./tools";
import {
  isMcpRichToolResult,
  mcpRichResult,
  type McpRichToolResult,
  type McpToolContentBlock,
} from "./types";

export { mcpRichResult, type McpRichToolResult, type McpToolContentBlock };

export const MCP_PROTOCOL_VERSION = "2025-03-26";

export const jsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string().min(1).max(100),
  params: z.record(z.string(), z.unknown()).optional(),
});

export type JsonRpcId = string | number | null;
export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string; data?: unknown } };

export function jsonRpcError(id: JsonRpcId, code: number, message: string, data?: unknown): JsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  };
}

export async function dispatchMcpMessage(
  rawBody: unknown,
  ctx: McpAuthContext,
  tools: readonly McpToolDefinition[] = mcpTools,
  resources: readonly McpResourceDefinition[] = mcpResources,
  prompts: readonly McpPromptDefinition[] = mcpPrompts,
): Promise<JsonRpcResponse | null> {
  const parsed = jsonRpcRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonRpcError(null, -32600, "Invalid Request");
  }
  const { id, method, params } = parsed.data;
  const responseId: JsonRpcId = id ?? null;

  // Notifications have no id and expect no JSON-RPC response body.
  if (method.startsWith("notifications/") && id === undefined) {
    return null;
  }

  switch (method) {
    case "initialize":
      return {
        jsonrpc: "2.0",
        id: responseId,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          serverInfo: { name: "kisalora-mcp", version: "1.0.0" },
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
        },
      };

    case "ping":
      return { jsonrpc: "2.0", id: responseId, result: {} };

    case "tools/list":
      return {
        jsonrpc: "2.0",
        id: responseId,
        result: {
          tools: tools.map((tool) => ({
            name: tool.name,
            description: `${tool.description} [scope: ${tool.scope}]`,
            inputSchema: tool.inputSchema,
          })),
        },
      };

    case "tools/call": {
      const name = typeof params?.name === "string" ? params.name : "";
      if (!name) return jsonRpcError(responseId, -32602, "Invalid params: missing tool name");
      const tool = tools.find((item) => item.name === name);
      if (!tool) return jsonRpcError(responseId, -32602, `Unknown tool: ${name}`);
      try {
        const result = await tool.run(ctx, params?.arguments ?? {});
        const content: McpToolContentBlock[] = isMcpRichToolResult(result)
          ? [...result.__mcpContent]
          : [{ type: "text", text: JSON.stringify(result) }];
        return {
          jsonrpc: "2.0",
          id: responseId,
          result: {
            content,
            isError: false,
          },
        };
      } catch (error) {
        if (error instanceof ApiError) {
          return {
            jsonrpc: "2.0",
            id: responseId,
            result: {
              content: [{ type: "text", text: JSON.stringify({ error: error.code, messageKey: error.messageKey }) }],
              isError: true,
            },
          };
        }
        if (error instanceof z.ZodError) {
          return jsonRpcError(responseId, -32602, "Invalid tool arguments", error.issues.map((i) => ({ path: i.path, message: i.message })));
        }
        return {
          jsonrpc: "2.0",
          id: responseId,
          result: {
            content: [{ type: "text", text: JSON.stringify({ error: "INTERNAL_ERROR" }) }],
            isError: true,
          },
        };
      }
    }

    case "resources/list":
      return {
        jsonrpc: "2.0",
        id: responseId,
        result: {
          resources: resources.map(({ uri, name, description, mimeType }) => ({
            uri,
            name,
            description,
            mimeType,
          })),
        },
      };

    case "resources/read": {
      const uri = typeof params?.uri === "string" ? params.uri : "";
      if (!uri) return jsonRpcError(responseId, -32602, "Invalid params: missing uri");
      const resource = resources.find((item) => item.uri === uri);
      if (!resource) return jsonRpcError(responseId, -32602, `Unknown resource: ${uri}`);
      try {
        const data = await resource.read(ctx);
        return {
          jsonrpc: "2.0",
          id: responseId,
          result: {
            contents: [{ uri: resource.uri, mimeType: resource.mimeType, text: JSON.stringify(data) }],
          },
        };
      } catch (error) {
        if (error instanceof ApiError) {
          return jsonRpcError(responseId, -32001, error.code);
        }
        return jsonRpcError(responseId, -32603, "Internal error");
      }
    }

    case "prompts/list":
      return {
        jsonrpc: "2.0",
        id: responseId,
        result: {
          prompts: prompts.map(({ name, description, arguments: promptArgs }) => ({
            name,
            description,
            arguments: promptArgs,
          })),
        },
      };

    case "prompts/get": {
      const name = typeof params?.name === "string" ? params.name : "";
      if (!name) return jsonRpcError(responseId, -32602, "Invalid params: missing prompt name");
      const promptDef = prompts.find((item) => item.name === name);
      if (!promptDef) return jsonRpcError(responseId, -32602, `Unknown prompt: ${name}`);
      const rawArgsParse = z.record(z.string(), z.string()).default({}).safeParse(params?.arguments ?? {});
      if (!rawArgsParse.success) {
        return jsonRpcError(
          responseId,
          -32602,
          "Invalid prompt arguments",
          rawArgsParse.error.issues.map((i) => ({ path: i.path, message: i.message })),
        );
      }
      for (const argSpec of promptDef.arguments) {
        if (argSpec.required && !rawArgsParse.data[argSpec.name]?.trim()) {
          return jsonRpcError(responseId, -32602, `Missing required prompt argument: ${argSpec.name}`);
        }
      }
      try {
        const rendered = await promptDef.get(ctx, rawArgsParse.data);
        return {
          jsonrpc: "2.0",
          id: responseId,
          result: rendered,
        };
      } catch (error) {
        if (error instanceof z.ZodError) {
          return jsonRpcError(
            responseId,
            -32602,
            "Invalid prompt arguments",
            error.issues.map((i) => ({ path: i.path, message: i.message })),
          );
        }
        if (error instanceof ApiError) {
          return jsonRpcError(responseId, -32001, error.code);
        }
        return jsonRpcError(responseId, -32603, "Internal error");
      }
    }

    default:
      return jsonRpcError(responseId, -32601, `Method not found: ${method}`);
  }
}
