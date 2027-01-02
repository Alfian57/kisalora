import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { scenes, shots, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { applyModelPromptSkill, ORGANIC_REALISM_DIRECTIVE } from "@/modules/ai/model-prompt-skills";
import { getModelRegistryEntry, getProviderDisplayName } from "@/modules/generation/model-registry";
import { auditStoryContinuity } from "@/modules/story/continuity-audit";
import { listReferences } from "@/modules/story/references";
import { readStoryboard } from "@/modules/story/service";
import { universeAccessCondition } from "@/modules/universe/service";
import { buildGroundedCreativeContext } from "./creative-context";
import { hasMcpScope, type McpAuthContext } from "./tokens";

export type McpPromptArgument = {
  name: string;
  description: string;
  required?: boolean;
};

export type McpPromptMessage = {
  role: "user" | "assistant";
  content: {
    type: "text";
    text: string;
  };
};

export type McpPromptDefinition = {
  name: string;
  description: string;
  arguments: readonly McpPromptArgument[];
  get: (
    ctx: McpAuthContext,
    rawArgs: Record<string, string>,
  ) => Promise<{
    description: string;
    messages: McpPromptMessage[];
  }>;
};

const uuid = z.uuid();

function assertReadScope(ctx: McpAuthContext) {
  if (!hasMcpScope(ctx, "read")) {
    throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  }
}

export const mcpPrompts: readonly McpPromptDefinition[] = [
  {
    name: "kisalora_director_workflow",
    description:
      "End-to-end Kisalora Bring-Your-Own-Brain (BYOB) production playbook so the connected client LLM plans stories, authors scenes, and crafts prompts at 0 credits while reserving Kisalora credits strictly for media generation.",
    arguments: [
      {
        name: "locale",
        description: "Preferred output language ('en' or 'id'). Defaults to the token owner's locale.",
        required: false,
      },
    ],
    async get(ctx, rawArgs) {
      assertReadScope(ctx);
      const locale = rawArgs.locale === "id" || rawArgs.locale === "en" ? rawArgs.locale : ctx.locale;
      const text = locale === "id"
        ? [
            "Anda bertindak sebagai Sutradara Kreatif & Showrunner untuk ruang kerja Kisalora milik user melalui MCP.",
            "ATURAN EFISIENSI BYOB (WAJIB):",
            "1. Gunakan LLM Anda sendiri untuk seluruh proses berpikir: brainstorming cerita, perancangan scene/shot/dialog, prompt expansion, dan perbaikan kontinuitas (0 kredit Kisalora, 0 panggilan LLM server).",
            "2. JANGAN panggil `quote_scene_blueprint` / `generate_scene_blueprint` kecuali user secara eksplisit meminta LLM server Kisalora.",
            "3. Alur produksi end-to-end terbaik:",
            "   a) Inspeksi ruang kerja: `list_universes`, `list_ai_models`, `get_account_usage`.",
            "   b) Asset-First: buat karakter & lokasi (`create_character`, `create_location`), generate Master Sheet jika perlu, setujui lewat `approve_asset`, lalu ikat gambar referensi dengan `update_character_version` / `update_location_version` dan `approve_character_version` / `approve_location_version`.",
            "   c) Grounding 0-kredit: panggil `get_grounded_creative_context` dengan `targetModelCode` untuk mengambil RAG universe, slot referensi yang disetujui, serta aturan grammar model target (NexaVids 2.0, Veo 3.1, Wan 2.7, HappyWan, Nano Banana, dll.).",
            "   d) Authoring 0-kredit: susun JSON scene + shot (durasi 1–30 detik) + dialog + state continuity lalu simpan atomik lewat `commit_authored_scene`. Untuk revisi lanjutan, gunakan `update_scene`, `delete_scene`, `update_shot`, `delete_shot`, `reorder_shots`, dan `reorder_scenes`.",
            "   e) Audit & Preflight 0-kredit: jalankan `run_continuity_audit`, `run_visual_consistency_check`, dan `run_media_preflight` sebelum membelanjakan kredit.",
            "   f) Generate Media & Inspeksi Visual: `create_generation_quote` → `submit_generation_job` → polling `get_generation_job` → inspeksi hasil gambar/frame video langsung lewat `inspect_asset_preview` (0 kredit) → `approve_asset` → tautkan take lewat `update_shot` (`production.pictureId` / `production.videoId`). Untuk perbaikan atau eksplorasi visual, gunakan `queue_keyframe_variants` (4-Up), `crop_asset_telephoto` (0 kredit), `queue_asset_outpaint`, atau `queue_asset_mask_inpaint` (`maskRegions`).",
            "   g) Audio & Finishing: rancang suara karakter (`design_character_voice` + `bind_character_voice`), tambahkan `queue_room_tone`, susun timeline via `update_timeline_clip`, buat subtitle otomatis (`quote_auto_caption` → `enqueue_auto_caption` → `apply_auto_captions`), lalu ekspor MP4 melalui `create_render_job` dan pantau via `get_render_job`.",
          ].join("\n")
        : [
            "You are acting as the Creative Director & Showrunner for the user's Kisalora workspace over MCP.",
            "BYOB EFFICIENCY RULES (MANDATORY):",
            "1. Use YOUR OWN client LLM for all creative thinking: story ideation, scene/shot/dialogue authoring, prompt expansion, and continuity fixes (0 Kisalora credits, 0 server LLM calls).",
            "2. Do NOT call `quote_scene_blueprint` / `generate_scene_blueprint` unless the user explicitly asks to use Kisalora's server LLM.",
            "3. Recommended end-to-end production workflow:",
            "   a) Inspect workspace: `list_universes`, `list_ai_models`, `get_account_usage`.",
            "   b) Asset-First: create characters & locations (`create_character`, `create_location`), generate Master Sheets as needed, approve them via `approve_asset`, and attach approved references via `update_character_version` / `update_location_version` and `approve_character_version` / `approve_location_version`.",
            "   c) 0-Credit Grounding: call `get_grounded_creative_context` with `targetModelCode` to fetch universe RAG, approved reference slots, and native model prompting rules (NexaVids 2.0, Veo 3.1, Wan 2.7, HappyWan, Nano Banana, etc.).",
            "   d) 0-Credit Authoring: author the full scene + shots (1–30s each) + dialogue + before/after continuity state and persist atomically via `commit_authored_scene`. Refine structure anytime with `update_scene`, `delete_scene`, `update_shot`, `delete_shot`, `reorder_shots`, and `reorder_scenes`.",
            "   e) 0-Credit QA & Preflight: run `run_continuity_audit`, `run_visual_consistency_check`, and `run_media_preflight` before spending media credits.",
            "   f) Media Generation & Visual Review: `create_generation_quote` → `submit_generation_job` → poll `get_generation_job` → visually inspect generated images or video frames directly via `inspect_asset_preview` (0 credits) → `approve_asset` → attach takes via `update_shot` (`production.pictureId` / `production.videoId`). Use `queue_keyframe_variants` (4-Up), `crop_asset_telephoto` (0 credits), `queue_asset_outpaint`, or `queue_asset_mask_inpaint` (`maskRegions`) for targeted fixes.",
            "   g) Audio & Finishing: design locked voices (`design_character_voice` + `bind_character_voice`), add `queue_room_tone`, assemble the timeline via `update_timeline_clip`, add captions (`quote_auto_caption` → `enqueue_auto_caption` → `apply_auto_captions`), then export MP4 via `create_render_job` and poll `get_render_job`.",
          ].join("\n");

      return {
        description: "Kisalora BYOB Director Workflow Playbook",
        messages: [{ role: "user", content: { type: "text", text } }],
      };
    },
  },
  {
    name: "kisalora_scene_planner",
    description:
      "Loads live approved characters, locations, previous scene continuity state, and revision metadata for a story so your own LLM can author a ready-to-commit scene JSON for `commit_authored_scene` at 0 credits.",
    arguments: [
      { name: "storyId", description: "Target story UUID.", required: true },
      { name: "goal", description: "What happens narratively in the next scene.", required: false },
      { name: "shotCount", description: "Desired number of shots (1-15).", required: false },
      { name: "tone", description: "Desired cinematic tone/mood.", required: false },
    ],
    async get(ctx, rawArgs) {
      assertReadScope(ctx);
      const args = z
        .object({
          storyId: uuid,
          goal: z.string().trim().max(1000).optional(),
          shotCount: z.coerce.number().int().min(1).max(15).optional(),
          tone: z.string().trim().max(80).optional(),
        })
        .parse(rawArgs);

      const board = await readStoryboard(ctx.userId, args.storyId);
      const refs = await listReferences(ctx.userId, board.universeId);
      const approvedChars = refs.characters
        .filter((c) => Boolean(c.approvedAt))
        .map((c) => ({
          characterVersionId: c.versionId,
          name: c.name,
          identity: c.identity.slice(0, 220),
          appearance: c.appearance.slice(0, 220),
        }));
      const approvedLocs = refs.locations
        .filter((l) => Boolean(l.approvedAt))
        .map((l) => ({
          locationVersionId: l.versionId,
          name: l.name,
          description: l.description.slice(0, 220),
        }));
      const lastScene = board.scenes.at(-1) ?? null;

      const payload = {
        storyId: board.id,
        storyTitle: board.title,
        storyRevision: board.revision,
        language: board.language,
        existingSceneCount: board.scenes.length,
        previousScene: lastScene
          ? {
              position: lastScene.position,
              title: lastScene.title,
              locationVersionId: lastScene.locationVersionId,
              afterState: lastScene.after,
              lastShotAction: lastScene.shots.at(-1)?.action ?? "",
            }
          : null,
        approvedCharacters: approvedChars,
        approvedLocations: approvedLocs,
      };

      const text = [
        "Author the next scene directly using YOUR OWN LLM (0 server LLM credits) and save it with `commit_authored_scene`.",
        args.goal ? `Narrative Goal: ${args.goal}` : "",
        args.shotCount ? `Target Shot Count: ${args.shotCount}` : "",
        args.tone ? `Tone: ${args.tone}` : "",
        "",
        "STRICT VALIDATION RULES FOR `commit_authored_scene`:",
        `- Pass storyId="${board.id}" and expectedStoryRevision=${board.revision}.`,
        "- Use ONLY approved `characterVersionId` and `locationVersionId` values from the JSON below (or null if none exist yet).",
        "- Each shot's `durationMs` must be 1000..30000 ms, and every dialogue line must satisfy `0 <= startMs < endMs <= durationMs`.",
        "- Carry forward unresolved wardrobe/props/time/lighting from `previousScene.afterState` into `blueprint.before`, and explain deliberate changes in `blueprint.transition`.",
        "- Keep each shot's `action` visually distinct (avoid repeated beats) and include concrete camera blocking & `visualPrompt`.",
        "",
        "LIVE STORY CONTEXT:",
        JSON.stringify(payload, null, 2),
      ]
        .filter(Boolean)
        .join("\n");

      return {
        description: `BYOB Scene Planner for "${board.title}"`,
        messages: [{ role: "user", content: { type: "text", text } }],
      };
    },
  },
  {
    name: "kisalora_prompt_craft",
    description:
      "Supplies native Kisalora Model Prompt Skills, capability limits, and optional live universe RAG so your own LLM crafts production-grade prompts for any active image/video/audio model at 0 credits.",
    arguments: [
      { name: "modelCode", description: "Target Kisalora model code (e.g. 'video-nexabot-muse2', 'image-wan-standard', 'video-veo-fast-8s').", required: true },
      { name: "universeId", description: "Optional universe UUID to inject grounded RAG style, characters, and locations.", required: false },
      { name: "shotId", description: "Optional shot UUID (requires universeId) to include shot continuity context.", required: false },
      { name: "draftIdea", description: "Optional rough creative idea to refine.", required: false },
    ],
    async get(ctx, rawArgs) {
      assertReadScope(ctx);
      const args = z
        .object({
          modelCode: z.string().trim().min(1).max(40),
          universeId: uuid.optional(),
          shotId: uuid.optional(),
          draftIdea: z.string().trim().max(1500).optional(),
        })
        .parse(rawArgs);

      const reg = getModelRegistryEntry(args.modelCode);
      if (!reg) {
        throw new ApiError(404, "NOT_FOUND", "errors.notFound");
      }

      let resolvedUniverseId = args.universeId;
      if (!resolvedUniverseId && args.shotId) {
        const [shotRow] = await getDatabase()
          .select({ universeId: stories.universeId })
          .from(shots)
          .innerJoin(scenes, eq(scenes.id, shots.sceneId))
          .innerJoin(stories, eq(stories.id, scenes.storyId))
          .innerJoin(universes, eq(universes.id, stories.universeId))
          .where(
            and(
              eq(shots.id, args.shotId),
              universeAccessCondition(ctx.userId),
              isNull(shots.deletedAt),
              isNull(scenes.deletedAt),
              isNull(stories.deletedAt),
              isNull(universes.deletedAt),
            ),
          )
          .limit(1);
        if (!shotRow) {
          throw new ApiError(404, "NOT_FOUND", "errors.notFound");
        }
        resolvedUniverseId = shotRow.universeId;
      }

      if (resolvedUniverseId) {
        const grounded = await buildGroundedCreativeContext(ctx.userId, {
          universeId: resolvedUniverseId,
          shotId: args.shotId,
          targetModelCode: reg.code,
          kind: reg.kind,
          draftPrompt: args.draftIdea,
        });
        const text = [
          `Craft a production-grade ${reg.kind} prompt for "${reg.displayName}" (${reg.code}, ${getProviderDisplayName(reg.provider)}) using YOUR OWN LLM (0 server LLM calls).`,
          "Follow `modelGuidance.prefixDirective`, respect `maxInputChars`, obey `supportedAspectRatios` & `durationSpec`, and avoid false-positive filter triggers.",
          "After crafting the final prompt, verify it with `run_media_preflight` (0 credits) before calling `create_generation_quote`.",
          "",
          "GROUNDED CONTEXT & MODEL PROMPT SKILLS:",
          JSON.stringify(grounded, null, 2),
        ].join("\n");
        return {
          description: `Grounded Prompt Craft for ${reg.displayName}`,
          messages: [{ role: "user", content: { type: "text", text } }],
        };
      }

      const skill = applyModelPromptSkill({ modelCode: reg.code, kind: reg.kind });
      const text = [
        `Craft a production-grade ${reg.kind} prompt for "${reg.displayName}" (${reg.code}, ${getProviderDisplayName(reg.provider)}) using YOUR OWN LLM (0 server LLM calls).`,
        args.draftIdea ? `Draft Idea: ${args.draftIdea}` : "",
        "",
        "NATIVE MODEL PROMPT SKILL & CAPABILITIES:",
        JSON.stringify(
          {
            modelCode: reg.code,
            displayName: reg.displayName,
            provider: reg.provider,
            kind: reg.kind,
            credits: reg.credits,
            flatPerGeneration: Boolean(reg.capabilities.flatPerGeneration),
            promptFamily: skill.family,
            prefixDirective: skill.prefixDirective,
            extraNegativeTokens: skill.extraNegativeTokens,
            organicRealismDirective: ORGANIC_REALISM_DIRECTIVE,
            maxInputChars: reg.capabilities.maxInputChars,
            minReferences: reg.capabilities.minReferences ?? 0,
            maxReferences: reg.capabilities.maxReferences ?? 0,
            durationSpec: reg.capabilities.durationSpec,
            supportedAspectRatios: reg.capabilities.supportedAspectRatios,
            supportedResolutions: reg.capabilities.supportedResolutions,
            endFrameParam: reg.capabilities.endFrameParam,
            supportsNegativePrompt: reg.capabilities.supportsNegativePrompt !== false,
          },
          null,
          2,
        ),
      ]
        .filter(Boolean)
        .join("\n");

      return {
        description: `Model Prompt Craft for ${reg.displayName}`,
        messages: [{ role: "user", content: { type: "text", text } }],
      };
    },
  },
  {
    name: "kisalora_continuity_fixer",
    description:
      "Runs Kisalora's 0-credit 6-axis Scene Continuity Bridge & Shot Transition Audit and gives your own LLM an actionable fix plan.",
    arguments: [{ name: "storyId", description: "Target story UUID.", required: true }],
    async get(ctx, rawArgs) {
      assertReadScope(ctx);
      const { storyId } = z.object({ storyId: uuid }).parse(rawArgs);
      const audit = await auditStoryContinuity(ctx.userId, storyId);

      const text = [
        "Review the 6-axis continuity audit below using YOUR OWN LLM (0 credits) and propose/apply targeted fixes via `update_shot`, `create_shot`, or `update_timeline_clip`.",
        "Prioritize `jump_detected` transitions (spatial teleports, temporal/lighting drift, wardrobe/prop mismatches, 180-degree screen-direction reversals, missing visual anchors).",
        "",
        "CONTINUITY AUDIT REPORT:",
        JSON.stringify(audit, null, 2),
      ].join("\n");

      return {
        description: `Continuity Fixer for Story ${storyId}`,
        messages: [{ role: "user", content: { type: "text", text } }],
      };
    },
  },
];
