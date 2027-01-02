import { execFile as execFileCallback } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { count } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { aiProviderSpendLedger, characterVersions, generationQuotes, storedImages } from "@/db/schema";
import { assetFiles, imageFiles } from "@/modules/asset/storage";
import { grantCredit } from "@/modules/credit/ledger";
import { readUsage } from "@/modules/credit/usage";
import { renderMockImage } from "@/modules/generation/mock-image";
import { updateProviderConfig } from "@/modules/generation/providers/config-store";
import { processGeneration } from "@/modules/generation/worker";
import { dispatchMcpMessage, MCP_PROTOCOL_VERSION, type McpToolContentBlock } from "@/modules/mcp/protocol";
import { createMcpToken, type McpAuthContext } from "@/modules/mcp/tokens";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { fixture, grantPlan, startTestDatabase } from "./database";

const execFile = promisify(execFileCallback);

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

  it("runs the full BYOB 0-credit workflow (prompts, grounding, authored scenes, approvals, audits, preflight, render) even when all server LLM providers are disabled", async () => {
    const db = setup.db;
    const admin = await fixture(db);
    const { account, project } = await fixture(db); // Explorer plan (aiSceneGenerator = false!)
    const outsider = await fixture(db);

    const rwToken = await createMcpToken(account.id, { name: "BYOB RW", scopes: ["read", "write"] });
    const genToken = await createMcpToken(account.id, { name: "BYOB Full", scopes: ["read", "write", "generate"] });
    const outToken = await createMcpToken(outsider.account.id, { name: "Outsider", scopes: ["read", "write", "generate"] });

    const rwCtx: McpAuthContext = { userId: account.id, tokenId: rwToken.summary.id, scopes: ["read", "write"], locale: "id" };
    const genCtx: McpAuthContext = { userId: account.id, tokenId: genToken.summary.id, scopes: ["read", "write", "generate"], locale: "en" };
    const outCtx: McpAuthContext = { userId: outsider.account.id, tokenId: outToken.summary.id, scopes: ["read", "write", "generate"], locale: "en" };

    async function callTool<T>(ctx: McpAuthContext, name: string, args: Record<string, unknown>): Promise<{ isError: boolean; data: T }> {
      const res = (await dispatchMcpMessage(
        { jsonrpc: "2.0", id: randomUUID(), method: "tools/call", params: { name, arguments: args } },
        ctx,
      )) as { result: { isError: boolean; content: Array<{ text: string }> } };
      return { isError: res.result.isError, data: JSON.parse(res.result.content[0]!.text) as T };
    }

    // Disable EVERY LLM provider (vertex, alibaba, nexabot) to prove BYOB needs zero server LLMs!
    await updateProviderConfig(db, admin.account.id, "vertex", { enabled: false });
    await updateProviderConfig(db, admin.account.id, "alibaba", { enabled: false });
    await updateProviderConfig(db, admin.account.id, "nexabot", { enabled: false });

    try {
      const usageBefore = await readUsage(db, account.id);
      const [{ spendBefore }] = await db.select({ spendBefore: count() }).from(aiProviderSpendLedger);
      const [{ quotesBefore }] = await db.select({ quotesBefore: count() }).from(generationQuotes);

      // 1. Create & approve character, location, asset, and story via MCP
      const charRes = await callTool<{ id: string; versionId: string }>(rwCtx, "create_character", {
        universeId: project.id,
        name: "Sora",
        identity: "Lantern archivist",
        appearance: "Forest green coat with brass lantern",
      });
      expect(charRes.isError).toBe(false);

      const locRes = await callTool<{ id: string; versionId: string }>(rwCtx, "create_location", {
        universeId: project.id,
        name: "Moss Courtyard",
        description: "Mist-draped stone courtyard at dawn",
      });
      expect(locRes.isError).toBe(false);

      const storyRes = await callTool<{ id: string }>(rwCtx, "create_story", {
        universeId: project.id,
        title: "BYOB Test Story",
        synopsis: "Isolated integration fixture without server LLM",
      });
      expect(storyRes.isError).toBe(false);
      const storyId = storyRes.data.id;

      // Insert an unapproved draft character version (approvedAt = null) to verify approval gating
      const [unapprovedDraft] = await db
        .insert(characterVersions)
        .values({
          characterId: charRes.data.id,
          version: 2,
          identity: "Lantern archivist — draft cloak",
          appearance: "Forest green cloak with antique gold clasps",
          approvedAt: null,
        })
        .returning({ id: characterVersions.id });

      // Committing authored scene with UNAPPROVED v2 draft character must fail cleanly
      const unapprovedCommit = await callTool<{ error: string }>(rwCtx, "commit_authored_scene", {
        storyId,
        blueprint: {
          title: "Unapproved Ref Scene",
          locationVersionId: locRes.data.versionId,
          shots: [
            {
              title: "Shot 1",
              action: "Sora enters the courtyard",
              durationMs: 12000,
              characterVersionId: unapprovedDraft!.id,
            },
          ],
        },
      });
      expect(unapprovedCommit.isError).toBe(true);

      // Approve draft character v2 & idempotently approve location version via MCP
      const appChar = await callTool<{ id: string; approved: boolean }>(rwCtx, "approve_character_version", {
        versionId: unapprovedDraft!.id,
      });
      expect(appChar).toEqual({ isError: false, data: { id: unapprovedDraft!.id, approved: true } });

      const appLoc = await callTool<{ id: string; approved: boolean }>(rwCtx, "approve_location_version", {
        versionId: locRes.data.versionId,
      });
      expect(appLoc).toEqual({ isError: false, data: { id: locRes.data.versionId, approved: true } });

      // 2. Get 0-credit grounded creative context + Model Prompt Skills (NexaVids 2.0)
      const grounded = await callTool<{
        byobMode: { serverLlmUsed: boolean; creditsCharged: number };
        characters: Array<{ name: string }>;
        locations: Array<{ name: string }>;
        modelGuidance: { promptFamily: string; flatPerGeneration: boolean; providerEnabled: boolean };
        promptPreview: { compiledPrompt: string; estimatedTokens: number };
      }>(rwCtx, "get_grounded_creative_context", {
        universeId: project.id,
        storyId,
        locationVersionId: locRes.data.versionId,
        targetModelCode: "video-nexabot-muse2",
        kind: "video",
        draftPrompt: "Sora steps across the wet stone tiles of Moss Courtyard holding a warm brass lantern",
        durationSeconds: 20,
      });
      expect(grounded.isError).toBe(false);
      expect(grounded.data.byobMode).toMatchObject({ serverLlmUsed: false, creditsCharged: 0 });
      expect(grounded.data.characters.some((c) => c.name === "Sora")).toBe(true);
      expect(grounded.data.locations.some((l) => l.name === "Moss Courtyard")).toBe(true);
      expect(grounded.data.modelGuidance).toMatchObject({
        promptFamily: "nexavids",
        flatPerGeneration: true,
        providerEnabled: false,
      });
      expect(grounded.data.promptPreview.compiledPrompt.length).toBeGreaterThan(20);
      expect(grounded.data.promptPreview.estimatedTokens).toBeGreaterThan(0);

      // 3. MCP prompts/list & prompts/get (including cross-tenant isolation!)
      const promptsList = (await dispatchMcpMessage({ jsonrpc: "2.0", id: 30, method: "prompts/list" }, rwCtx)) as {
        result: { prompts: Array<{ name: string }> };
      };
      expect(promptsList.result.prompts.map((p) => p.name)).toEqual(
        expect.arrayContaining([
          "kisalora_director_workflow",
          "kisalora_scene_planner",
          "kisalora_prompt_craft",
          "kisalora_continuity_fixer",
        ]),
      );

      const plannerPrompt = (await dispatchMcpMessage(
        {
          jsonrpc: "2.0",
          id: 31,
          method: "prompts/get",
          params: { name: "kisalora_scene_planner", arguments: { storyId, goal: "Establish the lantern oath" } },
        },
        rwCtx,
      )) as { result: { messages: Array<{ content: { text: string } }> } };
      expect(plannerPrompt.result.messages[0]?.content.text).toContain(charRes.data.versionId);
      expect(plannerPrompt.result.messages[0]?.content.text).toContain(locRes.data.versionId);

      // Outsider cannot read owner's story via prompts/get!
      const crossPrompt = await dispatchMcpMessage(
        {
          jsonrpc: "2.0",
          id: 32,
          method: "prompts/get",
          params: { name: "kisalora_scene_planner", arguments: { storyId } },
        },
        outCtx,
      );
      expect(crossPrompt).toMatchObject({ error: { code: -32001 } });

      // 4. Commit authored scene on Explorer account (aiSceneGenerator = false!) with 25s shot + dialogue
      const authored = await callTool<{
        sceneId: string;
        title: string;
        shotIds: string[];
        storyRevision: number;
        qualityWarnings: string[];
      }>(rwCtx, "commit_authored_scene", {
        storyId,
        expectedStoryRevision: 1,
        blueprint: {
          title: "Dawn Arrival",
          summary: "Sora enters the misty courtyard",
          locationVersionId: locRes.data.versionId,
          cutGrammar: "j-cut",
          before: { time: "dawn", lighting: "cool blue mist" },
          after: { time: "dawn", lighting: "warm lantern glow" },
          transition: "Sora ignites the brass lantern",
          shots: [
            {
              title: "Lantern Walk",
              action: "Sora walks across mossy stones and raises the brass lantern",
              camera: "slow tracking medium shot",
              cameraAngle: "medium_shot",
              durationMs: 25000,
              characterVersionId: charRes.data.versionId,
              visualPrompt: "24fps cinematic medium shot in misty dawn courtyard",
              dialogue: [
                { speaker: "Sora", text: "The archive wakes before sunrise.", spokenLanguage: "en", startMs: 2000, endMs: 6500 },
              ],
            },
          ],
        },
      });
      expect(authored.isError).toBe(false);
      expect(authored.data.shotIds).toHaveLength(1);
      expect(authored.data.storyRevision).toBe(2);
      const shotId = authored.data.shotIds[0]!;

      // Stale expectedStoryRevision returns conflict (prevents duplicate retry commit)
      const staleCommit = await callTool<{ error: string }>(rwCtx, "commit_authored_scene", {
        storyId,
        expectedStoryRevision: 1,
        blueprint: {
          title: "Duplicate Retry",
          shots: [{ title: "Dup", action: "Duplicate beat", durationMs: 5000 }],
        },
      });
      expect(staleCommit).toMatchObject({ isError: true, data: { error: "REVISION_CONFLICT" } });

      // 5. Add dialogue line, approve an asset, attach take to shot, run continuity + visual consistency + preflight
      const dlgRes = await callTool<{ id: string }>(rwCtx, "create_dialogue_line", {
        storyId,
        shotId,
        speaker: "Sora",
        text: "Hold steady.",
        spokenLanguage: "en",
        startMs: 8000,
        endMs: 11000,
      });
      expect(dlgRes.isError).toBe(false);

      const [draftImg] = await db
        .insert(storedImages)
        .values({
          ownerUserId: account.id,
          universeId: project.id,
          assetType: "image",
          title: "Keyframe 1",
          originalName: "kf1.png",
          mime: "image/png",
          bytes: 2048,
          sha256: randomUUID().replaceAll("-", "").padEnd(64, "c"),
          width: 768,
          height: 768,
          readyAt: new Date(),
        })
        .returning();
      const paths = await imageFiles(account.id, project.id, draftImg!.id, true);
      await writeFile(paths.original, await renderMockImage("Sora courtyard keyframe"));

      const approvedAsset = await callTool<{ id: string }>(rwCtx, "approve_asset", { assetId: draftImg!.id });
      expect(approvedAsset.isError).toBe(false);

      const updatedShot = await callTool<{ id: string }>(rwCtx, "update_shot", {
        shotId,
        revision: 1,
        title: "Lantern Walk",
        action: "Sora walks across mossy stones and raises the brass lantern",
        visualPrompt: "24fps cinematic medium shot in misty dawn courtyard",
        durationMs: 25000,
        characterVersionId: charRes.data.versionId,
        production: { status: "approved", pictureId: draftImg!.id },
      });
      expect(updatedShot.isError).toBe(false);

      const audit = await callTool<{ overallScore: number; sceneCount: number }>(rwCtx, "run_continuity_audit", { storyId });
      expect(audit.isError).toBe(false);
      expect(audit.data).toMatchObject({ sceneCount: 1, overallScore: 100 });

      // Even when AI_LLM_PROVIDER_MODE=live, MCP run_visual_consistency_check stays strictly deterministic (0 Vision LLM)
      vi.stubEnv("AI_LLM_PROVIDER_MODE", "live");
      try {
        const visualQc = await callTool<{ mode: string }>(rwCtx, "run_visual_consistency_check", { shotId });
        expect(visualQc.isError).toBe(false);
        expect(visualQc.data.mode).toBe("sharp_heuristic");
      } finally {
        vi.stubEnv("AI_LLM_PROVIDER_MODE", "mock");
      }

      // Preflight while NexaBot is disabled reports PROVIDER_DISABLED cleanly with 0 quotes inserted
      const preflightOff = await callTool<{ allowed: boolean; blockingError: { code: string }; estimatedCredits: number }>(
        rwCtx,
        "run_media_preflight",
        {
          universeId: project.id,
          shotId,
          kind: "video",
          modelCode: "video-nexabot-muse2",
          prompt: "Sora raises brass lantern as fog parts",
          referenceVersionIds: [draftImg!.id],
          durationSeconds: 25,
        },
      );
      expect(preflightOff.isError).toBe(false);
      expect(preflightOff.data.allowed).toBe(false);
      expect(preflightOff.data.blockingError?.code).toBe("PROVIDER_DISABLED");
      expect(preflightOff.data.estimatedCredits).toBe(10);

      // Preflight MUST reject foreign/outsider reference assets with INVALID_REFERENCE
      const [outsiderImg] = await db
        .insert(storedImages)
        .values({
          ownerUserId: outsider.account.id,
          universeId: outsider.project.id,
          assetType: "image",
          title: "Outsider Secret",
          originalName: "secret.png",
          mime: "image/png",
          bytes: 1024,
          sha256: randomUUID().replaceAll("-", "").padEnd(64, "d"),
          width: 64,
          height: 64,
          readyAt: new Date(),
          approvedAt: new Date(),
        })
        .returning({ id: storedImages.id });

      const foreignPreflight = await callTool<{ allowed: boolean; blockingError: { code: string } }>(
        rwCtx,
        "run_media_preflight",
        {
          universeId: project.id,
          kind: "video",
          modelCode: "video-nexabot-muse2",
          prompt: "Attempt cross-tenant reference",
          referenceVersionIds: [outsiderImg!.id],
          durationSeconds: 10,
        },
      );
      expect(foreignPreflight.isError).toBe(false);
      expect(foreignPreflight.data.allowed).toBe(false);
      expect(foreignPreflight.data.blockingError?.code).toBe("INVALID_REFERENCE");

      // kisalora_prompt_craft resolves universeId automatically from shotId alone AND blocks outsiders
      const shotOnlyPrompt = (await dispatchMcpMessage(
        {
          jsonrpc: "2.0",
          id: 33,
          method: "prompts/get",
          params: {
            name: "kisalora_prompt_craft",
            arguments: { modelCode: "video-nexabot-muse2", shotId },
          },
        },
        rwCtx,
      )) as { result: { messages: Array<{ content: { text: string } }> } };
      expect(shotOnlyPrompt.result.messages[0]?.content.text).toContain("GROUNDED CONTEXT & MODEL PROMPT SKILLS");
      expect(shotOnlyPrompt.result.messages[0]?.content.text).toContain(project.id);

      const outsiderShotPrompt = await dispatchMcpMessage(
        {
          jsonrpc: "2.0",
          id: 34,
          method: "prompts/get",
          params: {
            name: "kisalora_prompt_craft",
            arguments: { modelCode: "video-nexabot-muse2", shotId },
          },
        },
        outCtx,
      );
      expect(outsiderShotPrompt).toMatchObject({ error: { code: -32001 } });

      // Verify ZERO credits consumed, ZERO server LLM spend rows, and ZERO quotes created across the entire BYOB workflow!
      const usageAfter = await readUsage(db, account.id);
      expect(usageAfter.available).toBe(usageBefore.available);
      const [{ spendAfter }] = await db.select({ spendAfter: count() }).from(aiProviderSpendLedger);
      const [{ quotesAfter }] = await db.select({ quotesAfter: count() }).from(generationQuotes);
      expect(spendAfter).toBe(spendBefore);
      expect(quotesAfter).toBe(quotesBefore);

      // 6. Render job MCP scope & end-to-end check (write-only denied -> generate scope succeeds on Starter+)
      await grantPlan(db, account.id, "starter");
      const comp = emptyComposition();
      comp.clips = [createClip("V1", 0, 5000, draftImg!.id)];
      const savedTimeline = await callTool<{ revision: number }>(rwCtx, "update_timeline_clip", {
        storyId,
        revision: 0,
        composition: comp,
      });
      expect(savedTimeline.isError).toBe(false);

      const renderArgs = {
        idempotencyKey: `mcp-render-${randomUUID()}`,
        schemaVersion: 2,
        universeId: project.id,
        storyId,
        revision: savedTimeline.data.revision,
        range: { startMs: 0, endMs: 5000 },
        height: 720,
      };

      const deniedRender = await callTool<{ error: string }>(rwCtx, "create_render_job", renderArgs);
      expect(deniedRender).toMatchObject({ isError: true, data: { error: "FORBIDDEN" } });

      const createdRender = await callTool<{ id: string; status: string }>(genCtx, "create_render_job", renderArgs);
      expect(createdRender.isError).toBe(false);
      expect(createdRender.data.status).toBe("QUEUED");

      const readRender = await callTool<{ id: string }>(rwCtx, "get_render_job", { renderJobId: createdRender.data.id });
      expect(readRender.isError).toBe(false);
      expect(readRender.data.id).toBe(createdRender.data.id);

      const listedRenders = await callTool<Array<{ id: string }>>(rwCtx, "list_render_jobs", { storyId });
      expect(listedRenders.isError).toBe(false);
      expect(listedRenders.data.some((r) => r.id === createdRender.data.id)).toBe(true);
    } finally {
      await updateProviderConfig(db, admin.account.id, "vertex", { enabled: true });
      await updateProviderConfig(db, admin.account.id, "alibaba", { enabled: true });
      await updateProviderConfig(db, admin.account.id, "nexabot", { enabled: false });
    }
  });

  it("supports scene/location editing, shot/scene delete & reorder, production/audio tools, and multimodal visual inspection via MCP", async () => {
    const db = setup.db;
    const { account, project } = await fixture(db);
    const outsider = await fixture(db);

    await grantPlan(db, account.id, "studio");
    await db.transaction((tx) => grantCredit(tx, account.id, "SUBSCRIPTION", `mcp-gaps-${randomUUID()}`, 500));

    const rwToken = await createMcpToken(account.id, { name: "Gaps RW", scopes: ["read", "write"] });
    const genToken = await createMcpToken(account.id, { name: "Gaps Gen", scopes: ["read", "write", "generate"] });
    const outToken = await createMcpToken(outsider.account.id, { name: "Gaps Out", scopes: ["read", "write", "generate"] });

    const rwCtx: McpAuthContext = { userId: account.id, tokenId: rwToken.summary.id, scopes: ["read", "write"], locale: "en" };
    const genCtx: McpAuthContext = { userId: account.id, tokenId: genToken.summary.id, scopes: ["read", "write", "generate"], locale: "en" };
    const outCtx: McpAuthContext = { userId: outsider.account.id, tokenId: outToken.summary.id, scopes: ["read", "write", "generate"], locale: "en" };

    async function callRaw(ctx: McpAuthContext, name: string, args: Record<string, unknown>) {
      const res = (await dispatchMcpMessage(
        { jsonrpc: "2.0", id: randomUUID(), method: "tools/call", params: { name, arguments: args } },
        ctx,
      )) as { result: { isError: boolean; content: McpToolContentBlock[] } };
      return res.result;
    }

    async function callTool<T>(ctx: McpAuthContext, name: string, args: Record<string, unknown>): Promise<{ isError: boolean; data: T }> {
      const res = await callRaw(ctx, name, args);
      const first = res.content[0];
      const text = first?.type === "text" ? first.text : "{}";
      return { isError: res.isError, data: JSON.parse(text) as T };
    }

    // Seed character, location, story, and approved image/video/audio assets in local storage
    const charRes = await callTool<{ id: string; versionId: string }>(rwCtx, "create_character", {
      universeId: project.id,
      name: "Nadia",
      identity: "Clockwork botanist",
      appearance: "Emerald apron and brass spectacles",
    });
    expect(charRes.isError).toBe(false);

    const locRes = await callTool<{ id: string; versionId: string }>(rwCtx, "create_location", {
      universeId: project.id,
      name: "Glass Conservatory",
      description: "Sunlit iron-and-glass greenhouse with hanging ferns",
    });
    expect(locRes.isError).toBe(false);

    const storyRes = await callTool<{ id: string }>(rwCtx, "create_story", {
      universeId: project.id,
      title: "MCP 4-Gaps Story",
      synopsis: "Tests scene/location edit, reorder/delete, production tools, and visual preview",
    });
    expect(storyRes.isError).toBe(false);
    const storyId = storyRes.data.id;

    // Create approved image asset on disk
    const mockImgBuf = await renderMockImage("Glass Conservatory golden hour wide shot");
    const [imgAsset] = await db
      .insert(storedImages)
      .values({
        ownerUserId: account.id,
        universeId: project.id,
        assetType: "image",
        title: "Conservatory Keyframe",
        originalName: "conservatory.png",
        mime: "image/png",
        bytes: mockImgBuf.length,
        sha256: randomUUID().replaceAll("-", "").padEnd(64, "a"),
        width: 768,
        height: 768,
        readyAt: new Date(),
        approvedAt: new Date(),
      })
      .returning();
    const imgPaths = await imageFiles(account.id, project.id, imgAsset!.id, true);
    await writeFile(imgPaths.original, mockImgBuf);

    // GAP 1: update_location_version (bind approved imageId + details) & update_scene / delete_scene
    const locV2 = await callTool<{ versionId: string; version: number; approvedAt: string }>(
      rwCtx,
      "update_location_version",
      {
        locationId: locRes.data.id,
        description: "Sunlit iron-and-glass greenhouse with mist sprayers and antique brass walkways",
        imageId: imgAsset!.id,
        details: {
          space: "interior",
          lighting: "warm golden sunbeams through glass ribs",
          sound: "gentle water mist and distant wind chimes",
          referenceImageIds: [imgAsset!.id],
        },
      },
    );
    expect(locV2.isError).toBe(false);
    expect(locV2.data.version).toBe(2);
    expect(locV2.data.approvedAt).toBeTruthy();

    // Commit two scenes via BYOB commit_authored_scene (Scene 1 has 2 shots, Scene 2 has 1 shot)
    const scene1 = await callTool<{ sceneId: string; shotIds: string[]; storyRevision: number }>(
      rwCtx,
      "commit_authored_scene",
      {
        storyId,
        blueprint: {
          title: "Scene One",
          locationVersionId: locRes.data.versionId,
          shots: [
            { title: "Shot A", action: "Nadia waters the orchid", durationMs: 6000, characterVersionId: charRes.data.versionId },
            { title: "Shot B", action: "Close-up of brass valve turning", durationMs: 5000, characterVersionId: charRes.data.versionId },
          ],
        },
      },
    );
    expect(scene1.isError).toBe(false);
    expect(scene1.data.shotIds).toHaveLength(2);

    const scene2 = await callTool<{ sceneId: string; shotIds: string[]; storyRevision: number }>(
      rwCtx,
      "commit_authored_scene",
      {
        storyId,
        blueprint: {
          title: "Scene Two",
          locationVersionId: locV2.data.versionId,
          shots: [{ title: "Shot C", action: "Sunbeams flood the walkway", durationMs: 5000 }],
        },
      },
    );
    expect(scene2.isError).toBe(false);

    // update_scene: revise Scene 1 to use locV2 + before/after/transition
    const updatedScene = await callTool<{ id: string }>(rwCtx, "update_scene", {
      sceneId: scene1.data.sceneId,
      revision: 1,
      title: "Scene One Revised",
      summary: "Updated conservatory opening",
      locationVersionId: locV2.data.versionId,
      cameraAngleMode: "manual",
      cameraAngle: "establishing",
      before: { time: "morning", lighting: "soft mist" },
      after: { time: "morning", lighting: "warm sunbeam" },
      transition: "Cut on mist valve hiss",
    });
    expect(updatedScene.isError).toBe(false);

    // Stale revision on update_scene fails with REVISION_CONFLICT
    const staleScene = await callTool<{ error: string }>(rwCtx, "update_scene", {
      sceneId: scene1.data.sceneId,
      revision: 1,
      title: "Stale Write",
      before: {},
      after: {},
      transition: "",
    });
    expect(staleScene).toMatchObject({ isError: true, data: { error: "REVISION_CONFLICT" } });

    // GAP 2: reorder_shots, delete_shot, reorder_scenes, delete_scene
    const [shotA, shotB] = scene1.data.shotIds;
    const reorderedShots = await callTool<{ revision: number }>(rwCtx, "reorder_shots", {
      sceneId: scene1.data.sceneId,
      revision: 2,
      ids: [shotB!, shotA!],
    });
    expect(reorderedShots.isError).toBe(false);

    const boardAfterShotReorder = await callTool<{
      revision: number;
      scenes: Array<{ id: string; revision: number; shots: Array<{ id: string; revision: number }> }>;
    }>(rwCtx, "get_story_workspace", { storyId });
    expect(boardAfterShotReorder.data.scenes[0]!.shots.map((s) => s.id)).toEqual([shotB, shotA]);

    // delete_shot (soft-delete shotA)
    const deletedShot = await callTool<{ id: string }>(rwCtx, "delete_shot", {
      shotId: shotA!,
      revision: 1,
    });
    expect(deletedShot.isError).toBe(false);

    // reorder_scenes (swap Scene Two before Scene One Revised)
    const reorderedScenes = await callTool<{ revision: number }>(rwCtx, "reorder_scenes", {
      storyId,
      revision: boardAfterShotReorder.data.revision,
      ids: [scene2.data.sceneId, scene1.data.sceneId],
    });
    expect(reorderedScenes.isError).toBe(false);

    const boardAfterSceneReorder = await callTool<{
      scenes: Array<{ id: string; title: string; revision: number; shots: Array<{ id: string }> }>;
    }>(rwCtx, "get_story_workspace", { storyId });
    expect(boardAfterSceneReorder.data.scenes.map((s) => s.id)).toEqual([scene2.data.sceneId, scene1.data.sceneId]);
    expect(boardAfterSceneReorder.data.scenes[1]!.shots.map((s) => s.id)).toEqual([shotB]);

    // delete_scene (soft-delete Scene Two)
    const scene2Rev = boardAfterSceneReorder.data.scenes[0]!.revision;
    const deletedScene = await callTool<{ id: string }>(rwCtx, "delete_scene", {
      sceneId: scene2.data.sceneId,
      revision: scene2Rev,
    });
    expect(deletedScene.isError).toBe(false);

    // GAP 4: inspect_asset_preview (image, FFmpeg video, audio metadata, and cross-tenant isolation)
    const imgPreview = await callRaw(rwCtx, "inspect_asset_preview", {
      universeId: project.id,
      assetId: imgAsset!.id,
      maxDimension: 256,
    });
    expect(imgPreview.isError).toBe(false);
    expect(imgPreview.content).toHaveLength(2);
    expect(imgPreview.content[0]?.type).toBe("text");
    expect(imgPreview.content[1]?.type).toBe("image");
    const imgMeta = JSON.parse((imgPreview.content[0] as { type: "text"; text: string }).text) as {
      previewAvailable: boolean;
      frameSource: string;
      previewWidth: number;
      previewHeight: number;
      creditsCharged: number;
    };
    expect(imgMeta).toMatchObject({ previewAvailable: true, frameSource: "image_asset", creditsCharged: 0 });
    expect(imgMeta.previewWidth).toBeLessThanOrEqual(256);
    expect(imgMeta.previewHeight).toBeLessThanOrEqual(256);
    const imgBlock = imgPreview.content[1] as { type: "image"; data: string; mimeType: string };
    expect(imgBlock.mimeType).toBe("image/webp");
    const decodedImgMeta = await sharp(Buffer.from(imgBlock.data, "base64")).metadata();
    expect(decodedImgMeta.format).toBe("webp");
    expect(decodedImgMeta.width).toBe(imgMeta.previewWidth);

    // Create a real tiny MP4 video & WAV audio via FFmpeg in local storage
    const [vidAsset] = await db
      .insert(storedImages)
      .values({
        ownerUserId: account.id,
        universeId: project.id,
        assetType: "video",
        title: "Conservatory Clip",
        originalName: "clip.mp4",
        mime: "video/mp4",
        bytes: 4096,
        sha256: randomUUID().replaceAll("-", "").padEnd(64, "b"),
        width: 320,
        height: 180,
        durationMs: 2000,
        readyAt: new Date(),
        approvedAt: new Date(),
      })
      .returning();
    const vidPaths = await assetFiles(account.id, project.id, "video", vidAsset!.id, true);
    await execFile("ffmpeg", [
      "-nostdin", "-y", "-f", "lavfi", "-i", "color=c=0x1e4d2b:s=320x180:d=2:r=10",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-f", "mp4", vidPaths.original,
    ], { timeout: 15_000 });

    const vidPreview = await callRaw(rwCtx, "inspect_asset_preview", {
      universeId: project.id,
      assetId: vidAsset!.id,
      maxDimension: 256,
      timestampMs: 500,
    });
    expect(vidPreview.isError).toBe(false);
    expect(vidPreview.content).toHaveLength(2);
    expect(vidPreview.content[1]?.type).toBe("image");
    const vidMeta = JSON.parse((vidPreview.content[0] as { type: "text"; text: string }).text) as {
      frameSource: string;
      capturedAtMs: number;
    };
    expect(vidMeta).toMatchObject({ frameSource: "ffmpeg_capture", capturedAtMs: 500 });
    const decodedVidFrame = await sharp(
      Buffer.from((vidPreview.content[1] as { type: "image"; data: string }).data, "base64"),
    ).metadata();
    expect(decodedVidFrame.format).toBe("webp");

    // Cross-tenant outsider MUST NOT be able to visually inspect owner's private asset!
    const crossPreview = await callRaw(outCtx, "inspect_asset_preview", {
      universeId: project.id,
      assetId: imgAsset!.id,
    });
    expect(crossPreview.isError).toBe(true);
    expect(crossPreview.content).toHaveLength(1);
    expect(crossPreview.content[0]?.type).toBe("text");

    // GAP 3: 0-credit Telephoto Crop, Outpaint, Mask Inpaint (normalized maskRegions), 4-Up Variants,
    // Room Tone, Voice Design + Bind, and Auto-Caption quote -> enqueue -> worker -> apply
    const cropped = await callTool<{ assetId: string; creditsUsed: number }>(rwCtx, "crop_asset_telephoto", {
      assetId: imgAsset!.id,
      left: 0.2,
      top: 0.2,
      width: 0.5,
      height: 0.5,
      normalized: true,
      attachToShotId: shotB!,
    });
    expect(cropped.isError).toBe(false);
    expect(cropped.data.creditsUsed).toBe(0);
    expect(cropped.data.assetId).toBeTruthy();

    // Scope enforcement: write-only token MUST be denied generate-scoped production tools
    const deniedOutpaint = await callTool<{ error: string }>(rwCtx, "queue_asset_outpaint", {
      assetId: imgAsset!.id,
      idempotencyKey: `denied-outpaint-${randomUUID().slice(0, 8)}`,
      targetAspect: "9:16",
    });
    expect(deniedOutpaint).toMatchObject({ isError: true, data: { error: "FORBIDDEN" } });

    const outpaintRes = await callTool<{ jobId: string; status: string; targetAspect: string }>(
      genCtx,
      "queue_asset_outpaint",
      {
        assetId: imgAsset!.id,
        idempotencyKey: `mcp-outpaint-${randomUUID().slice(0, 8)}`,
        targetAspect: "9:16",
        prompt: "Extend glass arches upward and stone tiles downward",
        shotId: shotB!,
      },
    );
    expect(outpaintRes.isError).toBe(false);
    expect(outpaintRes.data).toMatchObject({ status: "QUEUED", targetAspect: "9:16" });

    const inpaintRes = await callTool<{ jobId: string; status: string; maskAssetId: string }>(
      genCtx,
      "queue_asset_mask_inpaint",
      {
        assetId: imgAsset!.id,
        idempotencyKey: `mcp-inpaint-${randomUUID().slice(0, 8)}`,
        prompt: "Replace wilted leaf with glowing emerald fern",
        maskRegions: [{ left: 0.25, top: 0.25, width: 0.3, height: 0.3 }],
      },
    );
    expect(inpaintRes.isError).toBe(false);
    expect(inpaintRes.data.status).toBe("QUEUED");
    expect(inpaintRes.data.maskAssetId).toBeTruthy();

    const variantsRes = await callTool<{ mode: string; queued: Array<{ jobId: string; status: string }> }>(
      genCtx,
      "queue_keyframe_variants",
      {
        shotId: shotB!,
        idempotencyKey: `mcp-variants-${randomUUID().slice(0, 8)}`,
        mode: "budget",
        prompt: "Close-up of brass valve glistening with mist",
      },
    );
    expect(variantsRes.isError).toBe(false);
    expect(variantsRes.data.mode).toBe("budget");
    expect(variantsRes.data.queued).toHaveLength(1);

    const roomToneRes = await callTool<{ jobId: string; status: string; durationSeconds: number }>(
      genCtx,
      "queue_room_tone",
      {
        storyId,
        sceneId: scene1.data.sceneId,
        durationSeconds: 12,
        customAmbienceNote: "glasshouse rain and gentle mist hiss",
        idempotencyKey: `mcp-roomtone-${randomUUID().slice(0, 8)}`,
      },
    );
    expect(roomToneRes.isError).toBe(false);
    expect(roomToneRes.data).toMatchObject({ status: "QUEUED", durationSeconds: 12 });

    const voiceDesignRes = await callTool<{ jobId: string; status: string; modelCode: string }>(
      genCtx,
      "design_character_voice",
      {
        characterId: charRes.data.id,
        customVibe: "warm curious botanist voice with crisp diction",
        language: "en",
        idempotencyKey: `mcp-voicedesign-${randomUUID().slice(0, 8)}`,
      },
    );
    expect(voiceDesignRes.isError).toBe(false);
    expect(voiceDesignRes.data).toMatchObject({ status: "QUEUED", modelCode: "audio-voice-design" });

    const boundVoiceRes = await callTool<{ profileId: string }>(rwCtx, "bind_character_voice", {
      characterId: charRes.data.id,
      providerVoiceId: "Rachel",
      language: "en",
      vibeNotes: "Warm botanist narrator voice",
    });
    expect(boundVoiceRes.isError).toBe(false);
    expect(boundVoiceRes.data.profileId).toBeTruthy();

    // Auto-Caption Scribe end-to-end: store real WAV audio -> inspect audio preview -> save timeline -> quote -> enqueue -> worker -> apply
    const [audAsset] = await db
      .insert(storedImages)
      .values({
        ownerUserId: account.id,
        universeId: project.id,
        assetType: "audio",
        title: "Nadia Voice Line",
        originalName: "line.wav",
        mime: "audio/wav",
        bytes: 4096,
        sha256: randomUUID().replaceAll("-", "").padEnd(64, "e"),
        durationMs: 3000,
        readyAt: new Date(),
        approvedAt: new Date(),
      })
      .returning();
    const audPaths = await assetFiles(account.id, project.id, "audio", audAsset!.id, true);
    await execFile("ffmpeg", [
      "-nostdin", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
      "-ar", "16000", "-ac", "1", "-f", "wav", audPaths.original,
    ], { timeout: 15_000 });

    const audPreview = await callRaw(rwCtx, "inspect_asset_preview", {
      universeId: project.id,
      assetId: audAsset!.id,
    });
    expect(audPreview.isError).toBe(false);
    expect(audPreview.content).toHaveLength(1);
    expect(JSON.parse((audPreview.content[0] as { type: "text"; text: string }).text)).toMatchObject({
      assetType: "audio",
      previewAvailable: false,
    });

    const comp = emptyComposition();
    comp.clips = [createClip("A1", 0, 3000, audAsset!.id)];
    const savedTl = await callTool<{ revision: number }>(rwCtx, "update_timeline_clip", {
      storyId,
      revision: 0,
      composition: comp,
    });
    expect(savedTl.isError).toBe(false);

    const capQuote = await callTool<{ quoteId: string | null; allowed: boolean; reason: string }>(
      genCtx,
      "quote_auto_caption",
      { storyId, scope: "timeline", language: "en", stylePreset: "karaoke" },
    );
    expect(capQuote.isError).toBe(false);
    expect(capQuote.data).toMatchObject({ allowed: true, reason: "ok" });
    expect(capQuote.data.quoteId).toBeTruthy();

    const capJob = await callTool<{ jobId: string; status: string }>(genCtx, "enqueue_auto_caption", {
      storyId,
      quoteId: capQuote.data.quoteId!,
      idempotencyKey: `mcp-cap-${randomUUID().slice(0, 8)}`,
    });
    expect(capJob.isError).toBe(false);
    expect(capJob.data.status).toBe("QUEUED");

    await processGeneration(db, capJob.data.jobId);

    const appliedCap = await callTool<{ revision: number; appliedCount?: number }>(rwCtx, "apply_auto_captions", {
      storyId,
      jobId: capJob.data.jobId,
      revision: savedTl.data.revision,
    });
    expect(appliedCap.isError).toBe(false);
    expect(appliedCap.data.revision).toBeGreaterThan(savedTl.data.revision);
  });

  it("IT2-15 & IT2-16: rejects soft-deleted users on MCP bearer auth and aligns run_media_preflight asset/approval checks", async () => {
    const db = setup.db;
    const { eq } = await import("drizzle-orm");
    const { user } = await import("@/db/schema");
    const { authenticateMcpBearer } = await import("@/modules/mcp/tokens");
    const { runMediaPreflightDryRun } = await import("@/modules/mcp/creative-context");

    // IT2-15: soft-deleted user with active token MUST be rejected
    const { account: deletedUser } = await fixture(db);
    const delTok = await createMcpToken(deletedUser.id, { name: "Del Tok", scopes: ["read"] });
    await db.update(user).set({ deletedAt: new Date() }).where(eq(user.id, deletedUser.id));
    await expect(authenticateMcpBearer(`Bearer ${delTok.token}`)).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHENTICATED",
    });

    // IT2-16: run_media_preflight matches requireGenerationProject
    const { account, project } = await fixture(db);
    await grantPlan(db, account.id, "creator");
    const [vid] = await db.insert(storedImages).values({
      ownerUserId: account.id,
      universeId: project.id,
      assetType: "video",
      originalName: "unapproved-clip.mp4",
      mime: "video/mp4",
      bytes: 1024,
      sha256: "a".repeat(64),
      width: 640,
      height: 360,
      durationMs: 4000,
      readyAt: new Date(),
      approvedAt: null,
    }).returning({ id: storedImages.id });
    const [aud] = await db.insert(storedImages).values({
      ownerUserId: account.id,
      universeId: project.id,
      assetType: "audio",
      originalName: "unapproved-voice.mp3",
      mime: "audio/mpeg",
      bytes: 512,
      sha256: "b".repeat(64),
      durationMs: 3000,
      readyAt: new Date(),
      approvedAt: null,
    }).returning({ id: storedImages.id });

    // Audio isolation accepts unapproved video as audioReferenceId
    const iso = await runMediaPreflightDryRun(account.id, {
      universeId: project.id,
      kind: "audio",
      modelCode: "audio-isolation",
      referenceVersionIds: [],
      audioReferenceId: vid!.id,
      prompt: "Isolate dialogue",
    });
    expect(iso.blockingError).toBeNull();

    // Audio asset passed as image referenceVersionIds MUST fail with INVALID_REFERENCE
    const badRef = await runMediaPreflightDryRun(account.id, {
      universeId: project.id,
      kind: "image",
      modelCode: "image-draft",
      referenceVersionIds: [aud!.id],
      prompt: "Bad audio ref as image",
    });
    expect(badRef.allowed).toBe(false);
    expect(badRef.blockingError).toMatchObject({ code: "INVALID_REFERENCE", status: 422 });
  });
});
