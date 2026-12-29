import { describe, expect, it } from "vitest";
import { dispatchMcpMessage, MCP_PROTOCOL_VERSION } from "@/modules/mcp/protocol";
import { mcpTools } from "@/modules/mcp/tools";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";

describe("MCP tool schema parity & JSON-RPC 2.0 protocol (TEST-P1-14)", () => {
  const ctx = {
    tokenId: UUID_1,
    userId: UUID_2,
    scopes: ["read", "write", "generate"] as const,
    locale: "en" as const,
  };

  function sampleForSchema(schema: { properties?: Record<string, Record<string, unknown>>; required?: string[] }) {
    const out: Record<string, unknown> = {};
    for (const [key, prop] of Object.entries(schema.properties ?? {})) {
      if (!(schema.required ?? []).includes(key)) continue;
      if (Array.isArray(prop.enum) && prop.enum.length > 0) out[key] = prop.enum[0];
      else if (prop.type === "string") out[key] = key.toLowerCase().endsWith("id") ? UUID_1 : "sample";
      else if (prop.type === "number" || prop.type === "integer") out[key] = 1;
      else if (prop.type === "boolean") out[key] = true;
      else if (prop.type === "array") out[key] = [];
      else if (prop.type === "object") out[key] = {};
      else out[key] = "sample";
    }
    return out;
  }

  it("exposes valid JSON Schema metadata and scopes on every registered mcpTool", () => {
    expect(mcpTools.length).toBeGreaterThanOrEqual(4);
    const seen = new Set<string>();
    for (const tool of mcpTools) {
      expect(seen.has(tool.name), `duplicate tool ${tool.name}`).toBe(false);
      seen.add(tool.name);
      expect(["read", "write", "generate"]).toContain(tool.scope);
      const schema = tool.inputSchema as { type?: string; properties?: Record<string, unknown>; required?: string[] };
      expect(schema.type).toBe("object");
      for (const req of schema.required ?? []) {
        expect(schema.properties, `${tool.name} missing property for required ${req}`).toHaveProperty(req);
      }
      // Smoke check sample payload shape
      const sample = sampleForSchema(schema as { properties?: Record<string, Record<string, unknown>>; required?: string[] });
      for (const req of schema.required ?? []) {
        expect(sample).toHaveProperty(req);
      }
    }
  });

  const advertisedCases: Array<{ name: string; sample: Record<string, unknown> }> = [
    {
      name: "update_universe",
      sample: { universeId: UUID_1, revision: 1, name: "Updated", description: "New summary", projectLanguage: "en" },
    },
    {
      name: "create_generation_quote",
      sample: {
        universeId: UUID_1,
        kind: "image",
        modelCode: "image-draft",
        parameters: { prompt: "A glowing forest gate" },
      },
    },
    {
      name: "create_story",
      sample: { universeId: UUID_1, title: "Pilot", synopsis: "Opening" },
    },
    {
      name: "update_dialogue_line",
      sample: {
        lineId: UUID_1,
        revision: 1,
        shotId: UUID_2,
        speaker: "Alya",
        text: "Hello",
        spokenLanguage: "en",
        startMs: 0,
        endMs: 1000,
      },
    },
    {
      name: "list_universes",
      sample: { limit: 10, archived: false },
    },
  ];

  for (const { name, sample } of advertisedCases) {
    it(`advertised inputSchema for ${name} is accepted by its Zod parser`, async () => {
      const tool = mcpTools.find((t) => t.name === name)!;
      const schema = tool.inputSchema as { required?: string[]; properties?: Record<string, unknown> };
      for (const req of schema.required ?? []) {
        expect(sample).toHaveProperty(req);
      }
      for (const key of Object.keys(sample)) {
        expect(schema.properties, `${name} missing property ${key}`).toHaveProperty(key);
      }
      let zodFailed = false;
      try {
        await tool.run({ ...ctx, scopes: [...ctx.scopes] }, sample);
      } catch (err) {
        zodFailed = err instanceof Error && err.name === "ZodError";
      }
      expect(zodFailed).toBe(false);
    });
  }

  it("handles JSON-RPC 2.0 initialize, ping, tools/list, notifications, and error codes", async () => {
    const authCtx = { ...ctx, scopes: [...ctx.scopes] };

    // Invalid request (bad jsonrpc version / batch array)
    expect(await dispatchMcpMessage({ jsonrpc: "1.0", id: 1, method: "ping" }, authCtx)).toMatchObject({
      error: { code: -32600 },
    });
    expect(await dispatchMcpMessage([{ jsonrpc: "2.0", id: 1, method: "ping" }], authCtx)).toMatchObject({
      error: { code: -32600 },
    });

    // Notification returns null (HTTP 202/204)
    expect(await dispatchMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, authCtx)).toBeNull();

    // Initialize
    expect(await dispatchMcpMessage({ jsonrpc: "2.0", id: "init-1", method: "initialize" }, authCtx)).toMatchObject({
      jsonrpc: "2.0",
      id: "init-1",
      result: { protocolVersion: MCP_PROTOCOL_VERSION },
    });

    // Ping
    expect(await dispatchMcpMessage({ jsonrpc: "2.0", id: 2, method: "ping" }, authCtx)).toEqual({
      jsonrpc: "2.0",
      id: 2,
      result: {},
    });

    // tools/list
    const listRes = await dispatchMcpMessage({ jsonrpc: "2.0", id: 3, method: "tools/list" }, authCtx);
    expect(listRes).toMatchObject({ jsonrpc: "2.0", id: 3 });

    // Unknown method -> -32601
    expect(await dispatchMcpMessage({ jsonrpc: "2.0", id: 4, method: "nonexistent/method" }, authCtx)).toMatchObject({
      error: { code: -32601 },
    });

    // tools/call missing or unknown tool -> -32602
    expect(await dispatchMcpMessage({ jsonrpc: "2.0", id: 5, method: "tools/call", params: {} }, authCtx)).toMatchObject({
      error: { code: -32602 },
    });
    expect(
      await dispatchMcpMessage({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "nope_tool" } }, authCtx),
    ).toMatchObject({
      error: { code: -32602 },
    });
  });
});
