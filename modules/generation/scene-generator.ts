import "server-only";
import { and, count, eq, isNull, max, sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { dialogueLines, scenes, shots, stories } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import { enforceCount } from "@/modules/plans/entitlements";
import { assertApprovedReference, listReferences } from "@/modules/story/references";
import { getStory } from "@/modules/story/service";
import { editUniverseContent } from "@/modules/universe/service";
import { listWorldRecords } from "@/modules/world/service";
import {
  sceneBlueprintSchema,
  type GeneratedShot,
  type SceneBlueprint,
  type SceneGenerateCommitInput,
  type SceneGeneratePreviewInput,
  type ScenePacing,
  type SceneTone,
} from "./scene-contracts";

type GroundedContext = {
  storyTitle: string;
  worldStyle: string;
  location: { versionId: string; name: string; description: string; atmosphere: string } | null;
  characters: Array<{
    versionId: string;
    name: string;
    identity: string;
    appearance: string;
    voiceStyle: string;
  }>;
};

const pacingDurations: Record<ScenePacing, readonly number[]> = {
  slow: [5500, 5000, 6000, 5500, 6500],
  balanced: [4000, 3500, 4500, 4000, 4500],
  fast: [2500, 2200, 3000, 2500, 2800],
};

const toneDescriptors: Record<SceneTone, { id: string; en: string; lighting: { id: string; en: string } }> = {
  cinematic: {
    id: "sinematik dengan komposisi dramatis dan kedalaman bidang lebar",
    en: "cinematic with dramatic framing and rich depth of field",
    lighting: { id: "cahaya keemasan kontras lembut", en: "soft high-contrast golden light" },
  },
  dramatic: {
    id: "penuh ketegangan emosional dan bayangan tegas",
    en: "emotionally charged with bold chiaroscuro shadows",
    lighting: { id: "pencahayaan kontras rendah yang intens", en: "intense low-key dramatic lighting" },
  },
  action: {
    id: "dinamis, cepat, penuh pergerakan kamera agresif",
    en: "dynamic, kinetic, and driven by urgent camera motion",
    lighting: { id: "kilatan cahaya tajam dan atmosfer berdebu", en: "sharp rim lighting and kinetic atmosphere" },
  },
  mystery: {
    id: "misterius, hening, dan penuh petunjuk visual tersembunyi",
    en: "mysterious, hushed, and layered with subtle visual clues",
    lighting: { id: "kabut tipis dan cahaya remang dingin", en: "misty haze with cool dim practical lights" },
  },
  fantasy: {
    id: "fantasi modern megah dengan sentuhan magis elegan",
    en: "modern fantasy grandeur with refined luminous atmosphere",
    lighting: { id: "pendar cahaya hangat dan partikel atmosfer", en: "warm ethereal glow and drifting atmospheric motes" },
  },
  emotional: {
    id: "intim, hangat, dan menonjolkan mikro-ekspresi karakter",
    en: "intimate, tender, and focused on subtle character expressions",
    lighting: { id: "cahaya lembut hangat yang menyelimuti wajah", en: "gentle warm light wrapping faces" },
  },
  lighthearted: {
    id: "ringan, cerah, dan ekspresif dengan ritme menyenangkan",
    en: "bright, expressive, and playful with buoyant pacing",
    lighting: { id: "cahaya alami cerah dan warna hangat", en: "crisp natural daylight and inviting colors" },
  },
};

function cleanTitleFromPrompt(prompt: string, language: "id" | "en", locationName?: string) {
  const firstClause = prompt.split(/[.!?\n]/)[0]?.trim() ?? prompt.trim();
  const words = firstClause.split(/\s+/).slice(0, 7).join(" ");
  if (words.length >= 6) return words.slice(0, 96);
  if (locationName) {
    return language === "id" ? `Adegan di ${locationName}` : `Scene at ${locationName}`;
  }
  return language === "id" ? "Adegan Sinematik Baru" : "New Cinematic Scene";
}

function buildMockBlueprint(input: SceneGeneratePreviewInput, ctx: GroundedContext): SceneBlueprint {
  const isId = input.language === "id";
  const tone = toneDescriptors[input.tone];
  const durations = pacingDurations[input.pacing];
  const locName = ctx.location?.name ?? (isId ? "lokasi utama adegan" : "the primary location");
  const locDesc = ctx.location?.description || ctx.location?.atmosphere || "";
  const lead = ctx.characters[0] ?? null;
  const partner = ctx.characters[1] ?? null;
  const styleTail = ctx.worldStyle
    ? (isId ? `Gaya visual: ${ctx.worldStyle}.` : `Visual style: ${ctx.worldStyle}.`)
    : "";

  const beats = isId
    ? [
        {
          title: "Shot Pembuka & Suasana",
          camera: "Wide Establishing Shot · Slow Push-in",
          action: `Kamera membuka suasana di ${locName} (${tone.lighting.id}). ${input.prompt}${locDesc ? ` Latar menampilkan ${locDesc.slice(0, 180)}.` : ""}`,
          line: () => `Kita akhirnya sampai di ${locName}. Tetap waspada.`,
        },
        {
          title: lead ? `Fokus Karakter: ${lead.name}` : "Masuknya Tokoh Utama",
          camera: "Medium Tracking Shot · Eye Level",
          action: lead
            ? `${lead.name} melangkah masuk dengan ekspresi penuh tekad. ${lead.appearance || lead.identity}. Nuansa ${tone.id}.`
            : `Tokoh utama bergerak memasuki pusat adegan sesuai arahan: ${input.prompt}.`,
          line: (speaker: string) => `${speaker}: Ini bukan kebetulan—semuanya mengarah ke momen ini.`,
        },
        {
          title: partner ? `Interaksi ${lead?.name ?? "Tokoh"} & ${partner.name}` : "Titik Konflik & Aksi",
          camera: "Over-the-Shoulder Shot · Handheld Subtle",
          action: partner
            ? `${partner.name} merespons situasi sementara ketegangan meningkat di antara ${lead?.name ?? "mereka"} dan ${partner.name}. Fokus pada reaksi wajah dan gestur tangan.`
            : `Titik balik adegan terjadi: detail penting terungkap di tengah ${locName} dengan tempo ${input.pacing}.`,
          line: (speaker: string) => `${speaker}: Jika kita mengambil langkah ini, tidak ada jalan kembali.`,
        },
        {
          title: "Close-Up Emosi & Detail Kunci",
          camera: "Close-Up · Shallow Depth of Field",
          action: `Sorotan dekat pada ekspresi ${lead?.name ?? "tokoh utama"} serta objek kunci yang menentukan arah cerita. Pencahayaan ${tone.lighting.id}.`,
          line: (speaker: string) => `${speaker}: Aku sudah mengambil keputusan.`,
        },
        {
          title: "Resolusi & Transisi Adegan",
          camera: "Wide Pull-Back / Low Angle Hero Shot",
          action: `Kamera menjauh perlahan memperlihatkan konsekuensi adegan di ${locName}, membangun jembatan dramatis menuju adegan berikutnya.`,
          line: (speaker: string) => `${speaker}: Babak sebenarnya baru saja dimulai.`,
        },
      ]
    : [
        {
          title: "Establishing Atmosphere",
          camera: "Wide Establishing Shot · Slow Push-in",
          action: `The camera reveals ${locName} bathed in ${tone.lighting.en}. ${input.prompt}${locDesc ? ` Environment highlights: ${locDesc.slice(0, 180)}.` : ""}`,
          line: () => `We made it to ${locName}. Stay sharp.`,
        },
        {
          title: lead ? `Character Focus: ${lead.name}` : "Protagonist Entrance",
          camera: "Medium Tracking Shot · Eye Level",
          action: lead
            ? `${lead.name} steps into frame with focused resolve. ${lead.appearance || lead.identity}. Framed ${tone.en}.`
            : `The protagonist enters the center of the scene following the beat: ${input.prompt}.`,
          line: (speaker: string) => `${speaker}: This was never a coincidence—everything leads here.`,
        },
        {
          title: partner ? `${lead?.name ?? "Lead"} & ${partner.name} Exchange` : "Rising Conflict & Action",
          camera: "Over-the-Shoulder Shot · Subtle Handheld",
          action: partner
            ? `${partner.name} reacts as tension escalates with ${lead?.name ?? "the protagonist"}, highlighting body language and shifting stakes.`
            : `A turning point unfolds inside ${locName}, driving the ${input.pacing}-paced momentum forward.`,
          line: (speaker: string) => `${speaker}: Once we cross this line, there is no turning back.`,
        },
        {
          title: "Key Detail & Emotional Close-Up",
          camera: "Close-Up · Shallow Depth of Field",
          action: `Tight framing on ${lead?.name ?? "the protagonist"}'s expression and the pivotal visual cue under ${tone.lighting.en}.`,
          line: (speaker: string) => `${speaker}: I know what I have to do.`,
        },
        {
          title: "Resolution & Scene Transition",
          camera: "Wide Pull-Back · Low-Angle Finale",
          action: `The camera pulls back across ${locName}, framing the aftermath and propelling the story into the next scene.`,
          line: (speaker: string) => `${speaker}: The real chapter starts now.`,
        },
      ];

  const shotList: GeneratedShot[] = [];
  for (let i = 0; i < input.shotCount; i += 1) {
    const template = beats[i % beats.length];
    const assignedChar = ctx.characters.length > 0 ? ctx.characters[i % ctx.characters.length] : null;
    const durationMs = durations[i % durations.length];
    const visualPrompt = [
      template.camera,
      assignedChar ? `${assignedChar.name}: ${assignedChar.appearance || assignedChar.identity}` : "",
      ctx.location ? `${ctx.location.name}: ${ctx.location.description}` : "",
      template.action,
      styleTail,
    ].filter(Boolean).join(" | ").slice(0, 1800);

    const dialogue = input.includeDialogue && (i > 0 || input.shotCount <= 2)
      ? [{
          speaker: assignedChar?.name ?? (isId ? "Narator" : "Narrator"),
          text: template.line(assignedChar?.name ?? (isId ? "Narator" : "Narrator")).replace(/^[^:]+:\s*/, ""),
          spokenLanguage: input.language,
          startMs: 350,
          endMs: Math.max(1200, durationMs - 350),
        }]
      : [];

    shotList.push({
      title: input.shotCount > beats.length ? `${template.title} (${i + 1})` : template.title,
      action: template.action.slice(0, 1950),
      camera: template.camera,
      durationMs,
      characterVersionId: assignedChar?.versionId ?? null,
      visualPrompt,
      dialogue,
    });
  }

  return {
    title: cleanTitleFromPrompt(input.prompt, input.language, ctx.location?.name),
    summary: (isId
      ? `[AI Scene · ${input.tone}] ${input.prompt}`
      : `[AI Scene · ${input.tone}] ${input.prompt}`).slice(0, 980),
    locationVersionId: ctx.location?.versionId ?? null,
    before: {
      time: isId ? "Awal adegan" : "Scene opening",
      condition: tone.lighting[input.language],
    },
    after: {
      time: isId ? "Akhir adegan" : "Scene closing",
      condition: isId ? "Ketegangan meningkat menuju adegan berikutnya" : "Stakes raised for the following scene",
    },
    transition: isId
      ? "Potongan sinematik mulus mengikuti pergerakan terakhir kamera."
      : "Cinematic cut carrying momentum from the closing camera movement.",
    shots: shotList,
  };
}

async function tryExternalLlmBlueprint(
  input: SceneGeneratePreviewInput,
  ctx: GroundedContext,
): Promise<SceneBlueprint | null> {
  const endpoint = process.env.AI_SCENE_LLM_URL?.trim();
  const apiKey = process.env.AI_SCENE_LLM_API_KEY?.trim();
  const model = process.env.AI_SCENE_LLM_MODEL?.trim() || "gpt-4o-mini";
  if (!endpoint || !apiKey || getGenerationProviderMode() !== "fal") return null;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({
      model,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: "You are a film director & storyboard planner. Return strictly valid JSON matching: { title, summary, locationVersionId, before: { time, condition }, after: { time, condition }, transition, shots: [{ title, action, camera, durationMs, characterVersionId, visualPrompt, dialogue: [{ speaker, text, spokenLanguage, startMs, endMs }] }] }. Use only the provided characterVersionId/locationVersionId UUIDs or null.",
        },
        {
          role: "user",
          content: JSON.stringify({ request: input, context: ctx }),
        },
      ],
    }),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) return null;
  const parsed = sceneBlueprintSchema.safeParse(JSON.parse(content));
  return parsed.success ? parsed.data : null;
}

export async function previewGeneratedScene(
  ownerId: string,
  storyId: string,
  input: SceneGeneratePreviewInput,
) {
  if (!generationAvailable()) {
    throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
  }
  const story = await getStory(ownerId, storyId);
  const meta = await editUniverseContent(ownerId, story.universeId, async (tx, limits) => {
    if (!limits.aiSceneGenerator) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }
    const [{ usedScenes }] = await tx.select({ usedScenes: count() })
      .from(scenes)
      .where(and(eq(scenes.storyId, storyId), isNull(scenes.deletedAt)));
    enforceCount(usedScenes, limits.scenes);
    if (input.locationVersionId) {
      await assertApprovedReference(tx, story.universeId, "location", input.locationVersionId);
    }
    for (const charVersionId of input.characterVersionIds) {
      await assertApprovedReference(tx, story.universeId, "character", charVersionId);
    }
    return {
      remainingSceneSlots: Math.max(0, limits.scenes - usedScenes),
      maxShotsPerScene: Math.min(10, Math.max(1, limits.shots)),
    };
  }, true);

  const clampedShotCount = Math.min(input.shotCount, meta.maxShotsPerScene);
  const [refs, world] = await Promise.all([
    listReferences(ownerId, story.universeId),
    listWorldRecords(ownerId, story.universeId),
  ]);

  const styleRecord = world.find((row) => row.kind === "style" && !row.archivedAt);
  const locRow = input.locationVersionId
    ? refs.locations.find((row) => row.versionId === input.locationVersionId)
    : undefined;
  const selectedChars = input.characterVersionIds.length > 0
    ? refs.characters.filter((row) => input.characterVersionIds.includes(row.versionId))
    : Array.from(new Map(refs.characters.filter((c) => c.approvedAt).map((c) => [c.id, c])).values()).slice(0, 2);

  const context: GroundedContext = {
    storyTitle: story.title,
    worldStyle: styleRecord?.versions[0]?.description ?? story.style ?? "",
    location: locRow
      ? {
          versionId: locRow.versionId,
          name: locRow.name,
          description: locRow.description,
          atmosphere: locRow.placeProfile.atmosphere ?? "",
        }
      : null,
    characters: selectedChars.map((ch) => ({
      versionId: ch.versionId,
      name: ch.name,
      identity: ch.identity,
      appearance: ch.appearance,
      voiceStyle: ch.persona.speechStyle ?? "",
    })),
  };

  const normalizedInput = { ...input, shotCount: clampedShotCount };
  const llmResult = await tryExternalLlmBlueprint(normalizedInput, context).catch(() => null);
  const blueprint = llmResult ?? buildMockBlueprint(normalizedInput, context);
  const provider = llmResult ? "llm" as const : "mock" as const;

  return {
    provider,
    blueprint,
    remainingSceneSlots: meta.remainingSceneSlots,
    maxShotsPerScene: meta.maxShotsPerScene,
  };
}

export async function commitGeneratedScene(
  ownerId: string,
  storyId: string,
  input: SceneGenerateCommitInput,
) {
  const story = await getStory(ownerId, storyId);
  const { blueprint } = input;
  return editUniverseContent(ownerId, story.universeId, async (tx, limits) => {
    if (!limits.aiSceneGenerator) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }
    const [parent] = await tx.select({ id: stories.id }).from(stories)
      .where(and(eq(stories.id, storyId), isNull(stories.deletedAt)));
    if (!parent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const [{ usedScenes, maxPos }] = await tx.select({
      usedScenes: count(),
      maxPos: max(scenes.position),
    }).from(scenes).where(and(eq(scenes.storyId, storyId), isNull(scenes.deletedAt)));
    enforceCount(usedScenes, limits.scenes);

    if (blueprint.shots.length > limits.shots) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }

    if (blueprint.locationVersionId) {
      await assertApprovedReference(tx, story.universeId, "location", blueprint.locationVersionId);
    }

    const uniqueCharVersions = [...new Set(
      blueprint.shots.map((shot) => shot.characterVersionId).filter((v): v is string => Boolean(v)),
    )];
    for (const charVersionId of uniqueCharVersions) {
      await assertApprovedReference(tx, story.universeId, "character", charVersionId);
    }

    const [createdScene] = await tx.insert(scenes).values({
      storyId,
      position: (maxPos ?? 0) + 1,
      title: blueprint.title,
      summary: blueprint.summary,
      locationVersionId: blueprint.locationVersionId,
      before: blueprint.before,
      after: blueprint.after,
      transition: blueprint.transition,
    }).returning({ id: scenes.id, title: scenes.title });

    const createdShotIds: string[] = [];
    for (let i = 0; i < blueprint.shots.length; i += 1) {
      const shot = blueprint.shots[i];
      const [createdShot] = await tx.insert(shots).values({
        sceneId: createdScene.id,
        position: i + 1,
        title: shot.title,
        action: shot.action,
        camera: shot.camera,
        durationMs: shot.durationMs,
        characterVersionId: shot.characterVersionId,
        production: { status: "draft" },
      }).returning({ id: shots.id });
      createdShotIds.push(createdShot.id);

      for (const line of shot.dialogue) {
        await tx.insert(dialogueLines).values({
          storyId,
          shotId: createdShot.id,
          speaker: line.speaker,
          text: line.text,
          spokenLanguage: line.spokenLanguage,
          voiceProfileCode: "default",
          voiceProfileVersion: 1,
          startMs: line.startMs,
          endMs: Math.min(shot.durationMs, Math.max(line.startMs + 200, line.endMs)),
        });
      }
    }

    await tx.update(stories)
      .set({ revision: sql`${stories.revision} + 1`, updatedAt: new Date() })
      .where(eq(stories.id, storyId));

    return {
      sceneId: createdScene.id,
      title: createdScene.title,
      shotIds: createdShotIds,
    };
  }, true);
}

export async function listUniverseGenerationJobs(ownerId: string, universeId: string, limit = 20) {
  const db = getDatabase();
  const { listJobs } = await import("./service");
  const page = await listJobs(db, ownerId, { limit: Math.min(100, Math.max(limit * 2, 30)) });
  return page.items.filter((job) => job.universeId === universeId).slice(0, limit);
}
