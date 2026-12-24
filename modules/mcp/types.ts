export const mcpScopes = ["read", "write", "generate"] as const;
export type McpScope = (typeof mcpScopes)[number];
