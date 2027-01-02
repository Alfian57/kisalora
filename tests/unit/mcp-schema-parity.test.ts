import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildMaskPngFromNormalizedRegions } from "@/modules/mcp/asset-preview";
import { mcpPrompts } from "@/modules/mcp/prompts";
import { dispatchMcpMessage, MCP_PROTOCOL_VERSION, mcpRichResult } from "@/modules/mcp/protocol";
import { mcpTools, type McpToolDefinition } from "@/modules/mcp/tools";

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
        kind: "video",
        modelCode: "video-nexabot-muse2",
        referenceVersionIds: [UUID_2],
        parameters: {
          prompt: "A glowing forest gate",
          durationSeconds: 30,
          resolution: "1080p",
          aspectRatio: "16:9",
          endReferenceId: UUID_2,
          audioMode: "diegetic_only",
        },
      },
    },
    {
      name: "update_shot",
      sample: {
        shotId: UUID_1,
        revision: 1,
        title: "Opening Reveal",
        action: "Camera pushes through emerald mist",
        visualPrompt: "Wide cinematic shot, volumetric morning sunbeams",
        durationMs: 12000,
        characterVersionId: UUID_2,
        production: {
          status: "approved",
          pictureId: UUID_2,
          cameraAngle: "establishing",
          screenDirection: "left-to-right",
        },
      },
    },
    {
      name: "get_grounded_creative_context",
      sample: {
        universeId: UUID_1,
        targetModelCode: "video-nexabot-muse2",
        kind: "video",
        draftPrompt: "Slow reveal over river bridge",
        durationSeconds: 15,
      },
    },
    {
      name: "run_media_preflight",
      sample: {
        universeId: UUID_1,
        kind: "video",
        modelCode: "video-nexabot-muse2",
        prompt: "Camera glides over emerald temple",
        durationSeconds: 20,
      },
    },
    {
      name: "commit_authored_scene",
      sample: {
        storyId: UUID_1,
        expectedStoryRevision: 1,
        blueprint: {
          title: "Bridge Crossing",
          summary: "Hero crosses the mossy bridge at dawn",
          cutGrammar: "j-cut",
          shots: [
            {
              title: "Wide Bridge",
              action: "Hero steps onto wet stone archway",
              durationMs: 15000,
              dialogue: [
                { speaker: "Kael", text: "Stay close.", spokenLanguage: "en", startMs: 1000, endMs: 4000 },
              ],
            },
          ],
        },
      },
    },
    {
      name: "create_dialogue_line",
      sample: {
        storyId: UUID_1,
        shotId: UUID_2,
        speaker: "Kael",
        text: "We leave at sunrise.",
        spokenLanguage: "en",
        startMs: 500,
        endMs: 3500,
      },
    },
    {
      name: "approve_asset",
      sample: { assetId: UUID_1 },
    },
    {
      name: "approve_character_version",
      sample: { versionId: UUID_1, revision: 1 },
    },
    {
      name: "approve_location_version",
      sample: { versionId: UUID_1 },
    },
    {
      name: "run_continuity_audit",
      sample: { storyId: UUID_1 },
    },
    {
      name: "run_visual_consistency_check",
      sample: { shotId: UUID_1 },
    },
    {
      name: "get_render_job",
      sample: { renderJobId: UUID_1 },
    },
    {
      name: "list_render_jobs",
      sample: { storyId: UUID_1 },
    },
    {
      name: "create_render_job",
      sample: {
        idempotencyKey: "render-test-key-1",
        schemaVersion: 2,
        universeId: UUID_1,
        storyId: UUID_2,
        revision: 1,
        range: { startMs: 0, endMs: 15000 },
        height: 1080,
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
    {
      name: "update_character_version",
      sample: {
        characterId: UUID_1,
        label: "Cloak v2",
        identity: "Lantern archivist",
        appearance: "Forest cloak with gold clasps",
        imageId: UUID_2,
        slots: { masterSheet: UUID_2 },
      },
    },
    {
      name: "inspect_asset_preview",
      sample: { universeId: UUID_1, assetId: UUID_2, maxDimension: 512, timestampMs: 1000 },
    },
    {
      name: "update_scene",
      sample: {
        sceneId: UUID_1,
        revision: 1,
        title: "Revised Dawn Arrival",
        summary: "Updated summary",
        locationVersionId: UUID_2,
        cameraAngleMode: "manual",
        cameraAngle: "establishing",
        before: { time: "dawn", lighting: "cool mist" },
        after: { time: "dawn", lighting: "warm lantern" },
        transition: "Cut on lantern ignition",
      },
    },
    {
      name: "delete_scene",
      sample: { sceneId: UUID_1, revision: 1 },
    },
    {
      name: "update_location_version",
      sample: {
        locationId: UUID_1,
        description: "Moss-covered stone archways at dawn",
        imageId: UUID_2,
        details: {
          space: "exterior",
          lighting: "soft dawn rays",
          sound: "distant waterfall",
          referenceImageIds: [UUID_2],
        },
      },
    },
    {
      name: "delete_shot",
      sample: { shotId: UUID_1, revision: 1 },
    },
    {
      name: "reorder_shots",
      sample: { sceneId: UUID_1, revision: 1, ids: [UUID_1, UUID_2] },
    },
    {
      name: "reorder_scenes",
      sample: { storyId: UUID_1, revision: 1, ids: [UUID_1, UUID_2] },
    },
    {
      name: "crop_asset_telephoto",
      sample: {
        assetId: UUID_1,
        left: 0.2,
        top: 0.15,
        width: 0.5,
        height: 0.5,
        normalized: true,
        outputWidth: 1024,
        outputHeight: 576,
        title: "Close-Up Punch-In",
        attachToShotId: UUID_2,
      },
    },
    {
      name: "queue_asset_outpaint",
      sample: {
        assetId: UUID_1,
        idempotencyKey: "outpaint-key-1",
        targetAspect: "9:16",
        prompt: "Extend mossy stone floor and misty canopy",
        shotId: UUID_2,
        providerProcessingAccepted: true,
      },
    },
    {
      name: "queue_asset_mask_inpaint",
      sample: {
        assetId: UUID_1,
        idempotencyKey: "inpaint-key-1",
        prompt: "Repair character right hand holding brass lantern",
        maskRegions: [{ left: 0.4, top: 0.3, width: 0.2, height: 0.25 }],
        providerProcessingAccepted: true,
      },
    },
    {
      name: "queue_keyframe_variants",
      sample: {
        shotId: UUID_1,
        idempotencyKey: "variants-key-1",
        mode: "budget",
        variantCount: 4,
        prompt: "Hero steps onto mossy bridge",
        referenceVersionIds: [UUID_2],
        providerProcessingAccepted: true,
      },
    },
    {
      name: "quote_auto_caption",
      sample: {
        storyId: UUID_1,
        scope: "timeline",
        language: "en",
        stylePreset: "karaoke",
        maxWordsPerCue: 6,
        replaceExisting: true,
        providerProcessingAccepted: true,
      },
    },
    {
      name: "enqueue_auto_caption",
      sample: {
        storyId: UUID_1,
        quoteId: UUID_2,
        idempotencyKey: "caption-key-1",
      },
    },
    {
      name: "apply_auto_captions",
      sample: {
        storyId: UUID_1,
        jobId: UUID_2,
        revision: 1,
      },
    },
    {
      name: "queue_room_tone",
      sample: {
        storyId: UUID_1,
        idempotencyKey: "roomtone-key-1",
        sceneId: UUID_2,
        durationSeconds: 15,
        customAmbienceNote: "gentle forest breeze and distant creek",
        providerProcessingAccepted: true,
      },
    },
    {
      name: "design_character_voice",
      sample: {
        characterId: UUID_1,
        idempotencyKey: "voice-design-1",
        customVibe: "warm calm archivist timbre",
        sampleText: "Follow the lantern light.",
        language: "en",
        providerProcessingAccepted: true,
      },
    },
    {
      name: "bind_character_voice",
      sample: {
        characterId: UUID_1,
        providerVoiceId: "Rachel",
        sampleAssetId: UUID_2,
        language: "en",
        vibeNotes: "Locked warm narrator tone",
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

    // Initialize advertises tools, resources, and prompts capabilities
    expect(await dispatchMcpMessage({ jsonrpc: "2.0", id: "init-1", method: "initialize" }, authCtx)).toMatchObject({
      jsonrpc: "2.0",
      id: "init-1",
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
          prompts: { listChanged: false },
        },
      },
    });

    // prompts/list & prompts/get protocol validation
    const promptsList = (await dispatchMcpMessage({ jsonrpc: "2.0", id: "pr-1", method: "prompts/list" }, authCtx)) as {
      result: { prompts: Array<{ name: string }> };
    };
    expect(promptsList.result.prompts.map((p) => p.name)).toEqual(mcpPrompts.map((p) => p.name));

    const workflowPrompt = (await dispatchMcpMessage(
      { jsonrpc: "2.0", id: "pr-2", method: "prompts/get", params: { name: "kisalora_director_workflow", arguments: { locale: "id" } } },
      authCtx,
    )) as { result: { description: string; messages: Array<{ role: string; content: { type: string; text: string } }> } };
    expect(workflowPrompt.result.messages[0]?.content.text).toContain("commit_authored_scene");

    expect(
      await dispatchMcpMessage({ jsonrpc: "2.0", id: "pr-3", method: "prompts/get", params: {} }, authCtx),
    ).toMatchObject({ error: { code: -32602 } });
    expect(
      await dispatchMcpMessage({ jsonrpc: "2.0", id: "pr-4", method: "prompts/get", params: { name: "unknown_prompt" } }, authCtx),
    ).toMatchObject({ error: { code: -32602 } });
    expect(
      await dispatchMcpMessage(
        { jsonrpc: "2.0", id: "pr-5", method: "prompts/get", params: { name: "kisalora_scene_planner", arguments: {} } },
        authCtx,
      ),
    ).toMatchObject({ error: { code: -32602 } });
    expect(
      await dispatchMcpMessage(
        { jsonrpc: "2.0", id: "pr-6", method: "prompts/get", params: { name: "kisalora_director_workflow", arguments: { locale: 123 } } },
        authCtx,
      ),
    ).toMatchObject({ error: { code: -32602 } });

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

  it("dispatches rich multimodal MCP tool content blocks (text + image) cleanly", async () => {
    const authCtx = { ...ctx, scopes: [...ctx.scopes] };
    const richTool: McpToolDefinition = {
      name: "mock_visual_preview",
      description: "Returns a text + image content block pair",
      scope: "read",
      inputSchema: { type: "object", properties: {} },
      async run() {
        return mcpRichResult([
          { type: "text", text: JSON.stringify({ previewAvailable: true }) },
          { type: "image", data: "UklGRh4AAABXRUJQVlA4", mimeType: "image/webp" },
        ]);
      },
    };

    const res = await dispatchMcpMessage(
      { jsonrpc: "2.0", id: "rich-1", method: "tools/call", params: { name: "mock_visual_preview", arguments: {} } },
      authCtx,
      [richTool],
    );
    expect(res).toEqual({
      jsonrpc: "2.0",
      id: "rich-1",
      result: {
        isError: false,
        content: [
          { type: "text", text: JSON.stringify({ previewAvailable: true }) },
          { type: "image", data: "UklGRh4AAABXRUJQVlA4", mimeType: "image/webp" },
        ],
      },
    });
  });

  it("builds exact binary black(0)/white(255) PNG masks from normalized maskRegions", async () => {
    const built = await buildMaskPngFromNormalizedRegions(200, 100, [
      { left: 0.25, top: 0.25, width: 0.5, height: 0.5 },
    ]);
    expect(built.width).toBe(200);
    expect(built.height).toBe(100);
    expect(built.maskedPixels).toBe(5000);

    const { data, info } = await sharp(built.maskPng).grayscale().raw().toBuffer({ resolveWithObject: true });
    expect(info.width).toBe(200);
    expect(info.height).toBe(100);
    expect(info.channels).toBe(1);
    // Corner (0,0) outside region -> strictly 0 (preserve)
    expect(data[0]).toBe(0);
    // Center (100,50) inside region -> strictly 255 (paint)
    expect(data[50 * 200 + 100]).toBe(255);
  });
});
