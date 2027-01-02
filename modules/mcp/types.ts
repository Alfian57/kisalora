export const mcpScopes = ["read", "write", "generate"] as const;
export type McpScope = (typeof mcpScopes)[number];

export type McpToolContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export type McpRichToolResult = {
  readonly __mcpContent: readonly McpToolContentBlock[];
};

export function mcpRichResult(content: readonly McpToolContentBlock[]): McpRichToolResult {
  return { __mcpContent: content };
}

export function isMcpRichToolResult(value: unknown): value is McpRichToolResult {
  return (
    typeof value === "object"
    && value !== null
    && "__mcpContent" in value
    && Array.isArray((value as { __mcpContent: unknown }).__mcpContent)
  );
}
