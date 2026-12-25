import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { dispatchMcpMessage, MCP_PROTOCOL_VERSION } from "@/modules/mcp/protocol";
import { createMcpToken, type McpAuthContext } from "@/modules/mcp/tokens";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("MCP JSON-RPC protocol & tools integration", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("handles initialize, notifications, ping, tools/list, resources/list, invalid requests, and unknown methods/tools", async () => {
    const { account } = await fixture(setup.db);
    const created = await createMcpToken(account.id, { name: "Proto Test", scopes: ["read", "write"] });
    const ctx: McpAuthContext = { userId: account.id, tokenId: created.summary.id, scopes: ["read", "write"], locale: "en" };

    // Invalid JSON-RPC request
    const invalid = await dispatchMcpMessage({ bad: true }, ctx);
    expect(invalid).toMatchObject({ error: { code: -32600 } });

    // Notification returns null
    const notif = await dispatchMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, ctx);
    expect(notif).toBeNull();

    // Initialize
    const init = await dispatchMcpMessage({ jsonrpc: "2.0", id: 1, method: "initialize" }, ctx);
    expect(init).toMatchObject({
      id: 1,
      result: { protocolVersion: MCP_PROTOCOL_VERSION, serverInfo: { name: "kisalora-mcp" } },
    });

    // Ping
    expect(await dispatchMcpMessage({ jsonrpc: "2.0", id: 2, method: "ping" }, ctx))
      .toEqual({ jsonrpc: "2.0", id: 2, result: {} });

    // tools/list
    const toolsList = await dispatchMcpMessage({ jsonrpc: "2.0", id: 3, method: "tools/list" }, ctx) as {
      result: { tools: Array<{ name: string }> };
    };
    const toolNames = toolsList.result.tools.map((t) => t.name);
    expect(toolNames).toContain("list_universes");
    expect(toolNames).toContain("create_character");

    // tools/call missing/unknown
    expect(await dispatchMcpMessage({ jsonrpc: "2.0", id: 4, method: "tools/call", params: {} }, ctx))
      .toMatchObject({ error: { code: -32602 } });
    expect(await dispatchMcpMessage({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "does_not_exist" } }, ctx))
      .toMatchObject({ error: { code: -32602 } });

    // resources/list & unknown method
    const resourcesList = await dispatchMcpMessage({ jsonrpc: "2.0", id: 6, method: "resources/list" }, ctx) as {
      result: { resources: Array<{ uri: string }> };
    };
    expect(resourcesList.result.resources.length).toBeGreaterThan(0);

    expect(await dispatchMcpMessage({ jsonrpc: "2.0", id: 7, method: "no/such/method" }, ctx))
      .toMatchObject({ error: { code: -32601 } });
  });

  it("executes read and write MCP tools end-to-end while enforcing scopes and cross-tenant isolation", async () => {
    const { account, project } = await fixture(setup.db);
    const outsider = await fixture(setup.db);
    const rw = await createMcpToken(account.id, { name: "RW Agent", scopes: ["read", "write"] });
    const ro = await createMcpToken(account.id, { name: "RO Agent", scopes: ["read"] });
    const rwCtx: McpAuthContext = { userId: account.id, tokenId: rw.summary.id, scopes: ["read", "write"], locale: "en" };
    const roCtx: McpAuthContext = { userId: account.id, tokenId: ro.summary.id, scopes: ["read"], locale: "en" };
    const outCtx: McpAuthContext = { userId: outsider.account.id, tokenId: rw.summary.id, scopes: ["read", "write"], locale: "en" };

    // Read-only token calls list_universes
    const listed = await dispatchMcpMessage({
      jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "list_universes", arguments: {} },
    }, roCtx) as { result: { content: Array<{ text: string }>; isError: boolean } };
    expect(listed.result.isError).toBe(false);
    expect((JSON.parse(listed.result.content[0]!.text) as { items: unknown[] }).items).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: project.id })]),
    );

    // Read-only token denied write tool
    const deniedWrite = await dispatchMcpMessage({
      jsonrpc: "2.0", id: 11, method: "tools/call",
      params: { name: "create_character", arguments: { universeId: project.id, name: "Blocked Hero", identity: "Test" } },
    }, roCtx) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(deniedWrite.result.isError).toBe(true);

    // RW token creates character, location, and story
    const createdChar = await dispatchMcpMessage({
      jsonrpc: "2.0", id: 12, method: "tools/call",
      params: { name: "create_character", arguments: { universeId: project.id, name: "MCP Hero", identity: "Ranger" } },
    }, rwCtx) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(createdChar.result.isError).toBe(false);
    expect(JSON.parse(createdChar.result.content[0]!.text)).toMatchObject({ name: "MCP Hero" });

    const createdLoc = await dispatchMcpMessage({
      jsonrpc: "2.0", id: 13, method: "tools/call",
      params: { name: "create_location", arguments: { universeId: project.id, name: "MCP Citadel", description: "Stone spire" } },
    }, rwCtx) as { result: { isError: boolean } };
    expect(createdLoc.result.isError).toBe(false);

    // Outsider cannot read owner's universe via MCP tool
    const crossRead = await dispatchMcpMessage({
      jsonrpc: "2.0", id: 14, method: "tools/call",
      params: { name: "get_universe", arguments: { universeId: project.id } },
    }, outCtx) as { result: { isError: boolean } };
    expect(crossRead.result.isError).toBe(true);

    // Resource read returns JSON for authorized user
    const resRead = await dispatchMcpMessage({
      jsonrpc: "2.0", id: 15, method: "resources/read",
      params: { uri: "kisalora://universes" },
    }, roCtx) as { result: { contents: Array<{ text: string }> } };
    const parsedRes = JSON.parse(resRead.result.contents[0]!.text) as { items?: unknown[] } | unknown[];
    const resItems = Array.isArray(parsedRes) ? parsedRes : (parsedRes.items ?? []);
    expect(resItems).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: project.id })]),
    );
  });
});
