import { describe, expect, it } from "vitest";
import { mcpTools } from "@/modules/mcp/tools";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";

describe("MCP tool schema parity (finding A-03)", () => {
  const ctx = {
    tokenId: UUID_1,
    userId: UUID_2,
    scopes: ["read", "write", "generate"] as const,
    locale: "en" as const,
  };

  async function failsZodValidation(toolName: string, args: Record<string, unknown>): Promise<boolean> {
    const tool = mcpTools.find((t) => t.name === toolName);
    if (!tool) throw new Error(`Missing MCP tool: ${toolName}`);
    try {
      await tool.run({ ...ctx, scopes: [...ctx.scopes] }, args);
      return false;
    } catch (err) {
      return err instanceof Error && err.name === "ZodError";
    }
  }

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
  ];

  for (const { name, sample } of advertisedCases) {
    it(`advertised inputSchema for ${name} is accepted by its Zod parser`, async () => {
      const tool = mcpTools.find((t) => t.name === name)!;
      const schema = tool.inputSchema as { required?: string[]; properties?: Record<string, unknown> };
      for (const req of schema.required ?? []) {
        expect(sample).toHaveProperty(req);
      }
      for (const key of Object.keys(sample)) {
        expect(schema.properties).toHaveProperty(key);
      }
      expect(await failsZodValidation(name, sample)).toBe(false);
    });
  }
});
