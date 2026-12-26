import "server-only";
import { and, count, desc, eq, gte, inArray, isNull, max, or, sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import {
  billingReviews,
  characters,
  characterVersions,
  dialogueLines,
  generationJobs,
  generationModelCatalog,
  generationQuotes,
  locationConnections,
  locations,
  locationVersions,
  scenes,
  shots,
  stories,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { generationAvailable } from "@/lib/config";
import { compilePromptWithHarness } from "@/modules/ai/prompt-harness";
import { retrieveUniverseContext } from "@/modules/ai/rag";
import { expireAndReadCredit, lockVerifiedOwner, readWelcomeCreditsAmount, reserveCredits, settleCredits, welcomeCredit } from "@/modules/credit/ledger";
import { recordStorySnapshot } from "@/modules/history/snapshots";
import { isModelAllowedForPlan, resolveCurrentMonthlyWindow } from "@/modules/plans/catalog";
import { enforceAccountCapacity, enforceCount, readEffectivePlan } from "@/modules/plans/entitlements";
import { computeInheritedSceneState } from "@/modules/story/continuity-bridge";
import { assertApprovedReference } from "@/modules/story/references";
import { getStory } from "@/modules/story/service";
import { editUniverseContent } from "@/modules/universe/service";
import { getModelRegistryEntry } from "./model-registry";
import { extractJsonObject, generateLlmCompletion, getLlmProviderMode } from "./providers/llm";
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
  previousScene?: {
    position: number;
    title: string;
    locationName: string | null;
    after: Record<string, string | undefined>;
    lastShotAction: string | null;
    locationConnectionNote: string | null;
  } | null;
};

const pacingDurations: Record<ScenePacing, readonly number[]> = {
  slow: [5500, 5000, 6000, 5500, 6500],
  balanced: [4000, 3500, 4500, 4000, 4500],
  fast: [2500, 2200, 3000, 2500, 2800],
};

const toneDescriptors: Record<string, { id: string; en: string; lighting: { id: string; en: string } }> = {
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
    id: "fantasi megah dengan atmosfer magis yang elegan",
    en: "elevated fantasy grandeur with refined luminous atmosphere",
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
  documentary: {
    id: "observasional, jujur, bergaya dokumenter dengan kamera handheld natural",
    en: "observational, candid, documentary-style with natural handheld framing",
    lighting: { id: "pencahayaan alami apa adanya", en: "authentic available natural lighting" },
  },
  comedy: {
    id: "jenaka, ritmis, dengan timing komedi visual dan reaksi ekspresif",
    en: "playful, snappy, with visual comedic timing and expressive reactions",
    lighting: { id: "pencahayaan cerah merata dan warna hidup", en: "bright even lighting and lively colors" },
  },
  horror: {
    id: "mencekam, sunyi, dan penuh ketegangan psikologis di balik bayangan",
    en: "eerie, suspenseful, and steeped in psychological dread within shadows",
    lighting: { id: "bayangan pekat dengan satu sumber cahaya redup", en: "deep encroaching shadows with a lone dim practical light" },
  },
  thriller: {
    id: "tegang, penuh tekanan waktu, dan potongan cepat yang menahan napas",
    en: "taut, high-stakes, with razor-sharp suspense and tight framing",
    lighting: { id: "kontras tajam bernuansa dingin dan bayangan panjang", en: "sharp cool contrast and long angular shadows" },
  },
  romance: {
    id: "romantis, lembut, penuh kedekatan visual dan ritme tenang",
    en: "romantic, tender, with lingering glances and soft intimacy",
    lighting: { id: "cahaya senja hangat dengan bokeh lembut", en: "warm golden-hour glow and soft shallow bokeh" },
  },
  sliceOfLife: {
    id: "hangat, membumi, menangkap keseharian autentik secara tenang",
    en: "grounded, cozy, capturing quiet everyday moments authentically",
    lighting: { id: "cahaya jendela lembut dan nuansa natural", en: "soft window daylight and gentle natural tones" },
  },
  scifi: {
    id: "futuristik, terukur, menonjolkan skala teknologi dan ruang modern",
    en: "futuristic, sleek, highlighting architectural scale and advanced tech",
    lighting: { id: "pantulan cahaya logam bersih dan aksen teal dingin", en: "clean metallic reflections and cool cyan accents" },
  },
  cyberpunk: {
    id: "urban futuristik gelap, hujan neon, kontras tinggi di sudut kota",
    en: "gritty neon-soaked urban sci-fi with high-contrast night atmosphere",
    lighting: { id: "pendar lampu kota basah dan kontras neon hangat-dingin", en: "rain-slicked city glow and vivid high-contrast reflections" },
  },
  noir: {
    id: "bergaya noir klasik dengan bayangan tirai, monolog batin, dan kontras tajam",
    en: "classic noir mood with hard shadows, silhouette framing, and quiet cynicism",
    lighting: { id: "pencahayaan hard-key monokromatik dengan bayangan geometris", en: "hard-key directional light with stark geometric shadows" },
  },
  historical: {
    id: "bernuansa periode sejarah dengan komposisi klasik dan detail kostum autentik",
    en: "period-authentic with classical framing and tactile historical detail",
    lighting: { id: "cahaya lentera hangat dan sinar matahari alami", en: "warm lantern glow and diffused natural daylight" },
  },
  anime: {
    id: "bergaya animasi ekspresif dengan sudut kamera dinamis dan komposisi tajam",
    en: "expressive animated storytelling with bold camera angles and crisp staging",
    lighting: { id: "cahaya rim dramatis dan langit bergradasi cerah", en: "crisp rim highlights and vivid stylized skies" },
  },
};

function describeTone(tone: SceneTone) {
  const key = tone.trim();
  if (toneDescriptors[key]) return toneDescriptors[key];
  return {
    id: `bernuansa ${key} dengan komposisi visual yang kuat`,
    en: `${key}-styled with cohesive cinematic framing`,
    lighting: { id: `pencahayaan atmosferik sesuai nuansa ${key}`, en: `atmospheric lighting tailored to a ${key} mood` },
  };
}

function cleanTitleFromPrompt(prompt: string, isId: boolean, locationName?: string) {
  const firstClause = prompt.split(/[.!?\n]/)[0]?.trim() ?? prompt.trim();
  const words = firstClause.split(/\s+/).slice(0, 7).join(" ");
  if (words.length >= 6) return words.slice(0, 96);
  if (locationName) {
    return isId ? `Adegan di ${locationName}` : `Scene at ${locationName}`;
  }
  return isId ? "Adegan Baru" : "New Scene";
}

function buildMockBlueprint(input: SceneGeneratePreviewInput, ctx: GroundedContext): SceneBlueprint {
  const isId = input.language.toLowerCase().startsWith("id");
  const langKey = isId ? "id" : "en";
  const tone = describeTone(input.tone);
  const durations = pacingDurations[input.pacing];
  const locName = ctx.location?.name ?? (isId ? "lokasi utama adegan" : "the primary location");
  const locDesc = ctx.location?.description || ctx.location?.atmosphere || "";
  const lead = ctx.characters[0] ?? null;
  const partner = ctx.characters[1] ?? null;
  const styleTail = ctx.worldStyle
    ? (isId ? `Gaya visual: ${ctx.worldStyle}.` : `Visual style: ${ctx.worldStyle}.`)
    : "";
  const isCasualTone = ["comedy", "lighthearted", "sliceOfLife", "romance"].includes(input.tone);
  const isDocumentary = input.tone === "documentary";

  const openingLine = isDocumentary
    ? (isId ? `Di sinilah kisah di ${locName} bermula.` : `This is where the story at ${locName} begins.`)
    : isCasualTone
      ? (isId ? `Akhirnya sampai juga di ${locName}—suasananya pas sekali.` : `We finally made it to ${locName}—the atmosphere is just right.`)
      : (isId ? `Kita akhirnya sampai di ${locName}. Tetap fokus.` : `We made it to ${locName}. Stay focused.`);

  const turnLine = isDocumentary
    ? (isId ? "Setiap detail kecil di sini menyimpan cerita di balik layar." : "Every small detail here carries the deeper story behind the surface.")
    : isCasualTone
      ? (isId ? "Tunggu dulu—apa kamu baru saja melihat itu?" : "Wait a second—did you just notice that?")
      : (isId ? "Jika kita mengambil langkah ini, tidak ada jalan kembali." : "Once we cross this line, there is no turning back.");

  const openingBridgePrefix = ctx.previousScene
    ? (isId
        ? `Melanjutkan langsung dari Scene ${ctx.previousScene.position} (${ctx.previousScene.locationName ?? ctx.previousScene.title}): ${ctx.previousScene.locationConnectionNote ? `melewati rute (${ctx.previousScene.locationConnectionNote}), ` : ""}tokoh melangkah masuk melewati ambang pintu menuju ${locName}. `
        : `Continuing directly from Scene ${ctx.previousScene.position} (${ctx.previousScene.locationName ?? ctx.previousScene.title}): ${ctx.previousScene.locationConnectionNote ? `following the route (${ctx.previousScene.locationConnectionNote}), ` : ""}the subject crosses the threshold into ${locName}. `)
    : "";

  const beats = isId
    ? [
        {
          title: "Shot Pembuka & Suasana",
          camera: isDocumentary ? "Observational Wide · Natural Handheld" : "Wide Establishing Shot · Slow Push-in",
          action: `${openingBridgePrefix}Kamera membuka suasana di ${locName} (${tone.lighting.id}). ${input.prompt}${locDesc ? ` Latar menampilkan ${locDesc.slice(0, 180)}.` : ""}`,
          line: () => openingLine,
        },
        {
          title: lead ? `Fokus Karakter: ${lead.name}` : "Masuknya Tokoh Utama",
          camera: "Medium Tracking Shot · Eye Level",
          action: lead
            ? `${lead.name} masuk ke dalam frame dengan gestur autentik. ${lead.appearance || lead.identity}. Nuansa ${tone.id}.`
            : `Tokoh utama bergerak memasuki pusat adegan sesuai arahan: ${input.prompt}.`,
          line: (speaker: string) => `${speaker}: ${isCasualTone ? "Hari ini bakal jadi momen yang tidak terlupakan." : "Semuanya mengarah ke momen ini."}`,
        },
        {
          title: partner ? `Interaksi ${lead?.name ?? "Tokoh"} & ${partner.name}` : "Titik Balik & Momen Kunci",
          camera: "Over-the-Shoulder Shot · Handheld Subtle",
          action: partner
            ? `${partner.name} merespons situasi bersama ${lead?.name ?? "tokoh utama"}. Fokus pada ekspresi wajah dan ritme dialog bernuansa ${input.tone}.`
            : `Titik balik adegan terjadi di tengah ${locName} dengan tempo ${input.pacing}.`,
          line: (speaker: string) => `${speaker}: ${turnLine}`,
        },
        {
          title: "Close-Up Emosi & Detail Kunci",
          camera: "Close-Up · Shallow Depth of Field",
          action: `Sorotan dekat pada ekspresi ${lead?.name ?? "tokoh utama"} serta detail visual penting. Pencahayaan ${tone.lighting.id}.`,
          line: (speaker: string) => `${speaker}: ${isCasualTone ? "Ayo kita lakukan sekarang juga." : "Aku sudah mengambil keputusan."}`,
        },
        {
          title: "Resolusi & Transisi Adegan",
          camera: "Wide Pull-Back · Closing Frame",
          action: `Kamera menjauh perlahan memperlihatkan suasana akhir di ${locName}, membangun jembatan mulus menuju adegan berikutnya.`,
          line: (speaker: string) => `${speaker}: ${isDocumentary ? "Dan perjalanan ini terus berlanjut." : "Babak berikutnya baru saja dimulai."}`,
        },
      ]
    : [
        {
          title: "Establishing Atmosphere",
          camera: isDocumentary ? "Observational Wide · Natural Handheld" : "Wide Establishing Shot · Slow Push-in",
          action: `${openingBridgePrefix}The camera reveals ${locName} bathed in ${tone.lighting.en}. ${input.prompt}${locDesc ? ` Environment highlights: ${locDesc.slice(0, 180)}.` : ""}`,
          line: () => openingLine,
        },
        {
          title: lead ? `Character Focus: ${lead.name}` : "Protagonist Entrance",
          camera: "Medium Tracking Shot · Eye Level",
          action: lead
            ? `${lead.name} steps into frame naturally. ${lead.appearance || lead.identity}. Framed ${tone.en}.`
            : `The protagonist enters the center of the scene following the beat: ${input.prompt}.`,
          line: (speaker: string) => `${speaker}: ${isCasualTone ? "Something tells me today is going to be memorable." : "Everything has been leading to this moment."}`,
        },
        {
          title: partner ? `${lead?.name ?? "Lead"} & ${partner.name} Exchange` : "Turning Point & Beat",
          camera: "Over-the-Shoulder Shot · Subtle Handheld",
          action: partner
            ? `${partner.name} responds to ${lead?.name ?? "the lead"}, highlighting body language and ${input.tone} chemistry.`
            : `A turning point unfolds inside ${locName}, driving the ${input.pacing}-paced momentum forward.`,
          line: (speaker: string) => `${speaker}: ${turnLine}`,
        },
        {
          title: "Key Detail & Emotional Close-Up",
          camera: "Close-Up · Shallow Depth of Field",
          action: `Tight framing on ${lead?.name ?? "the protagonist"}'s expression and the pivotal visual cue under ${tone.lighting.en}.`,
          line: (speaker: string) => `${speaker}: ${isCasualTone ? "Let's go for it right now." : "I know what I have to do."}`,
        },
        {
          title: "Resolution & Scene Transition",
          camera: "Wide Pull-Back · Closing Frame",
          action: `The camera pulls back across ${locName}, framing the closing mood and propelling the story into the next scene.`,
          line: (speaker: string) => `${speaker}: ${isDocumentary ? "And the story continues from here." : "The next chapter starts now."}`,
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

  const inheritedBefore = {
    outfit: ctx.previousScene?.after.outfit,
    props: ctx.previousScene?.after.props,
    time: ctx.previousScene?.after.time || (isId ? "Awal adegan" : "Scene opening"),
    condition: ctx.previousScene?.after.condition || tone.lighting[langKey],
  };

  return {
    title: cleanTitleFromPrompt(input.prompt, isId, ctx.location?.name),
    summary: `[AI Scene · ${input.tone}] ${input.prompt}`.slice(0, 980),
    locationVersionId: ctx.location?.versionId ?? null,
    before: inheritedBefore,
    after: {
      outfit: inheritedBefore.outfit,
      props: inheritedBefore.props,
      time: inheritedBefore.time || (isId ? "Akhir adegan" : "Scene closing"),
      condition: isId ? "Momen berlanjut menuju adegan berikutnya" : "Momentum carries into the following scene",
    },
    transition: ctx.previousScene
      ? (isId
          ? `J-Cut transisi mulus melanjutkan dari Scene ${ctx.previousScene.position} (${ctx.previousScene.locationName ?? ctx.previousScene.title}) menuju ${locName}.`
          : `Smooth J-Cut transition bridging directly from Scene ${ctx.previousScene.position} (${ctx.previousScene.locationName ?? ctx.previousScene.title}) into ${locName}.`)
      : (isId
          ? "Potongan mulus mengikuti pergerakan terakhir kamera."
          : "Clean cut carrying momentum from the closing camera movement."),
    shots: shotList,
  };
}

export async function previewGeneratedScene(
  ownerId: string,
  storyId: string,
  input: SceneGeneratePreviewInput,
) {
  if (!generationAvailable()) {
    throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
  }
  const db = getDatabase();
  const story = await getStory(ownerId, storyId);
  const registry = getModelRegistryEntry(input.modelCode);
  if (!registry || registry.kind !== "llm") {
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }

  const now = new Date();
  const llmMode = getLlmProviderMode();
  const reservation = await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [review] = await tx.select({ id: billingReviews.id }).from(billingReviews)
      .where(and(eq(billingReviews.ownerUserId, ownerId), isNull(billingReviews.resolvedAt))).limit(1);
    if (review) throw new ApiError(403, "BILLING_REVIEW", "errors.billingReview");

    const [ownedUniverse] = await tx.select({ id: universes.id }).from(universes).where(and(
      eq(universes.id, story.universeId),
      eq(universes.ownerUserId, ownerId),
      isNull(universes.archivedAt),
      isNull(universes.deletedAt),
    )).limit(1);
    if (!ownedUniverse) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const { limits, periodStart } = await readEffectivePlan(tx, ownerId, now, story.universeId);
    await enforceAccountCapacity(tx, ownerId, limits);
    if (!limits.aiSceneGenerator || !isModelAllowedForPlan(limits, input.modelCode)) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }
    const [{ usedScenes }] = await tx
      .select({ usedScenes: count() })
      .from(scenes)
      .where(and(eq(scenes.storyId, storyId), isNull(scenes.deletedAt)));
    enforceCount(usedScenes, limits.scenes);

    const periodDate = resolveCurrentMonthlyWindow(periodStart, now).start;
    const [{ usedLlm }] = await tx
      .select({ usedLlm: count() })
      .from(generationQuotes)
      .where(
        and(
          eq(generationQuotes.ownerUserId, ownerId),
          eq(generationQuotes.kind, "llm"),
          gte(generationQuotes.createdAt, periodDate),
        ),
      );
    if (usedLlm >= limits.monthlyLlmCalls) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }

    if (input.locationVersionId) {
      await assertApprovedReference(tx, story.universeId, "location", input.locationVersionId);
    }
    for (const charVersionId of input.characterVersionIds) {
      await assertApprovedReference(tx, story.universeId, "character", charVersionId);
    }

    // Load immediately preceding scene in this episode so AI smoothly connects Scene N -> Scene N+1
    const [prevSceneRow] = await tx
      .select()
      .from(scenes)
      .where(and(eq(scenes.storyId, storyId), isNull(scenes.deletedAt)))
      .orderBy(desc(scenes.position))
      .limit(1);

    let previousSceneContext: GroundedContext["previousScene"] = null;
    if (prevSceneRow) {
      const [[lastShot], [prevLoc], [nextLoc]] = await Promise.all([
        tx
          .select({ action: shots.action })
          .from(shots)
          .where(and(eq(shots.sceneId, prevSceneRow.id), isNull(shots.deletedAt)))
          .orderBy(desc(shots.position))
          .limit(1),
        prevSceneRow.locationVersionId
          ? tx
              .select({ locationId: locations.id, name: locations.name })
              .from(locationVersions)
              .innerJoin(locations, eq(locations.id, locationVersions.locationId))
              .where(eq(locationVersions.id, prevSceneRow.locationVersionId))
              .limit(1)
          : Promise.resolve([]),
        input.locationVersionId
          ? tx
              .select({ locationId: locations.id, name: locations.name })
              .from(locationVersions)
              .innerJoin(locations, eq(locations.id, locationVersions.locationId))
              .where(eq(locationVersions.id, input.locationVersionId))
              .limit(1)
          : Promise.resolve([]),
      ]);

      let locationConnectionNote: string | null = null;
      if (prevLoc && nextLoc && prevLoc.locationId !== nextLoc.locationId) {
        const [conn] = await tx
          .select({ label: locationConnections.label, travelTime: locationConnections.travelTime, description: locationConnections.description })
          .from(locationConnections)
          .where(and(
            eq(locationConnections.universeId, story.universeId),
            or(
              and(eq(locationConnections.sourceLocationId, prevLoc.locationId), eq(locationConnections.targetLocationId, nextLoc.locationId)),
              and(eq(locationConnections.sourceLocationId, nextLoc.locationId), eq(locationConnections.targetLocationId, prevLoc.locationId), eq(locationConnections.direction, "mutual")),
            ),
          ))
          .limit(1);
        if (conn) {
          locationConnectionNote = [conn.label, conn.travelTime, conn.description].filter(Boolean).join(" · ");
        }
      }

      previousSceneContext = {
        position: prevSceneRow.position,
        title: prevSceneRow.title,
        locationName: prevLoc?.name ?? null,
        after: {
          outfit: prevSceneRow.after?.outfit,
          props: prevSceneRow.after?.props,
          time: prevSceneRow.after?.time,
          condition: prevSceneRow.after?.condition,
        },
        lastShotAction: lastShot?.action ?? null,
        locationConnectionNote,
      };
    }

    const [catalogModel] = await tx
      .select()
      .from(generationModelCatalog)
      .where(
        and(
          eq(generationModelCatalog.code, input.modelCode),
          eq(generationModelCatalog.active, true),
          eq(generationModelCatalog.enabled, true),
        ),
      )
      .limit(1);
    if (!catalogModel) {
      throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
    }

    await welcomeCredit(tx, ownerId, await readWelcomeCreditsAmount(tx));
    await expireAndReadCredit(tx, ownerId, now);

    const rag = await retrieveUniverseContext(tx, {
      universeId: story.universeId,
      userPrompt: input.prompt,
      storyId,
      characterVersionIds: input.characterVersionIds,
      locationVersionId: input.locationVersionId,
    });
    const compiled = compilePromptWithHarness({
      feature: "scene",
      kind: "llm",
      userPrompt: input.prompt,
      context: rag,
      maxLength: 6000,
    });

    const [quote] = await tx
      .insert(generationQuotes)
      .values({
        ownerUserId: ownerId,
        universeId: story.universeId,
        modelCode: input.modelCode,
        modelVersion: catalogModel.version,
        kind: "llm",
        providerMode: llmMode,
        parameters: {
          prompt: input.prompt,
          language: input.language,
          feature: "scene",
          storyId,
          locationVersionId: input.locationVersionId ?? undefined,
        },
        prompt: compiled.compiledPrompt,
        compiledPrompt: compiled.compiledPrompt,
        negativePrompt: compiled.negativePrompt,
        contextSources: compiled.sources,
        referenceIds: rag.recommendedReferenceAssetIds,
        credits: catalogModel.credits,
        estimatedStorageBytes: 1024,
        expiresAt: new Date(now.getTime() + 300_000),
        createdAt: now,
      })
      .returning({ id: generationQuotes.id });

    const [job] = await tx
      .insert(generationJobs)
      .values({
        ownerUserId: ownerId,
        universeId: story.universeId,
        quoteId: quote.id,
        idempotencyKey: `scene-preview:${quote.id}`,
        status: "PROCESSING",
        leaseUntil: new Date(now.getTime() + 120_000),
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: generationJobs.id });

    await reserveCredits(tx, ownerId, job.id, catalogModel.credits, now, false);

    return {
      jobId: job.id,
      credits: catalogModel.credits,
      endpoint: catalogModel.endpoint || registry.endpoint,
      remainingSceneSlots: Math.max(0, limits.scenes - usedScenes),
      maxShotsPerScene: Math.min(10, Math.max(1, limits.shots)),
      rag,
      compiled,
      previousSceneContext,
    };
  });

  const clampedShotCount = Math.min(input.shotCount, reservation.maxShotsPerScene);
  const loc = reservation.rag.locations[0] ?? null;
  const context: GroundedContext = {
    storyTitle: story.title,
    worldStyle: reservation.rag.style?.description ?? story.style ?? "",
    location: loc
      ? {
          versionId: loc.versionId,
          name: loc.name,
          description: loc.description,
          atmosphere: typeof loc.placeProfile.atmosphere === "string" ? loc.placeProfile.atmosphere : "",
        }
      : null,
    characters: reservation.rag.characters.map((ch) => ({
      versionId: ch.versionId,
      name: ch.name,
      identity: ch.identity,
      appearance: ch.appearance,
      voiceStyle: typeof ch.persona.speechStyle === "string" ? ch.persona.speechStyle : "",
    })),
    previousScene: reservation.previousSceneContext,
  };

  const normalizedInput = { ...input, shotCount: clampedShotCount };
  const mockJson = () => JSON.stringify(buildMockBlueprint(normalizedInput, context));

  try {
    const completion = await generateLlmCompletion(
      {
        modelCode: input.modelCode,
        endpoint: reservation.endpoint,
        provider: registry.provider,
        jsonMode: true,
        temperature: 0.7,
        maxOutputTokens: registry.capabilities.maxOutputTokens ?? 2500,
        messages: [
          {
            role: "system",
            content: `${reservation.compiled.systemPrompt} Return strictly valid JSON matching: { title, summary, locationVersionId, before: { outfit, props, time, condition }, after: { outfit, props, time, condition }, transition, shots: [{ title, action, camera, durationMs, characterVersionId, visualPrompt, dialogue: [{ speaker, text, spokenLanguage, startMs, endMs }] }] }. Use only the provided UUIDs or null. CRITICAL CONTINUITY RULE: If previousScene is provided, inherit unresolved outfit/props/time/condition into "before", and ensure Shot 1 explicitly bridges from previousScene's closing action/location (e.g., walking off the bridge toward the room doorway/threshold) rather than teleporting abruptly. Keep each shot durationMs between 3000 and 10000 ms (prefer 5000 ms) so AI video generators stay coherent.`,
          },
          {
            role: "user",
            content: JSON.stringify({
              request: normalizedInput,
              previousScene: reservation.previousSceneContext,
              harnessContext: reservation.compiled.compiledPrompt,
              allowedCharacterVersionIds: context.characters.map((c) => c.versionId),
              allowedLocationVersionId: context.location?.versionId ?? null,
            }),
          },
        ],
      },
      mockJson,
    );

    let decoded: unknown = null;
    try {
      decoded = extractJsonObject(completion.text);
    } catch {
      decoded = null;
    }
    const parsed = decoded !== null ? sceneBlueprintSchema.safeParse(decoded) : null;
    let blueprint: SceneBlueprint;
    if (parsed?.success) {
      blueprint = parsed.data;
    } else if (completion.provider === "mock") {
      blueprint = buildMockBlueprint(normalizedInput, context);
    } else {
      throw new ApiError(502, "PROVIDER_INVALID_OUTPUT", "errors.providerFailed");
    }
    const provider = completion.provider === "mock" ? "mock" as const : "llm" as const;

    const committed = await db.transaction(async (tx) => {
      await lockVerifiedOwner(tx, ownerId);
      const [currentJob] = await tx
        .select({ status: generationJobs.status, cancelRequestedAt: generationJobs.cancelRequestedAt })
        .from(generationJobs)
        .where(eq(generationJobs.id, reservation.jobId))
        .for("update");
      if (!currentJob || currentJob.status !== "PROCESSING" || currentJob.cancelRequestedAt) {
        await settleCredits(tx, ownerId, reservation.jobId, "RELEASE", new Date());
        if (currentJob && currentJob.status === "PROCESSING") {
          await tx
            .update(generationJobs)
            .set({ status: "CANCELLED", leaseUntil: null, updatedAt: new Date() })
            .where(eq(generationJobs.id, reservation.jobId));
        }
        return false;
      }
      await settleCredits(tx, ownerId, reservation.jobId, "COMMIT", new Date());
      await tx
        .update(generationJobs)
        .set({ status: "COMPLETED", leaseUntil: null, updatedAt: new Date() })
        .where(eq(generationJobs.id, reservation.jobId));
      return true;
    });
    if (committed) {
      return {
        provider,
        modelCode: input.modelCode,
        modelDisplayName: registry.displayName,
        creditsCharged: reservation.credits,
        contextSources: reservation.compiled.sources,
        blueprint,
        remainingSceneSlots: reservation.remainingSceneSlots,
        maxShotsPerScene: reservation.maxShotsPerScene,
      };
    }
  } catch (error) {
    await db.transaction(async (tx) => {
      await lockVerifiedOwner(tx, ownerId);
      await settleCredits(tx, ownerId, reservation.jobId, "RELEASE", new Date());
      await tx
        .update(generationJobs)
        .set({ status: "FAILED", errorCode: "LLM_GENERATION_FAILED", leaseUntil: null, updatedAt: new Date() })
        .where(and(eq(generationJobs.id, reservation.jobId), eq(generationJobs.status, "PROCESSING")));
    });
    throw error;
  }

  throw new ApiError(409, "JOB_CANCELLED", "errors.conflict");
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

    const [{ usedScenes }] = await tx.select({
      usedScenes: count(),
    }).from(scenes).where(and(eq(scenes.storyId, storyId), isNull(scenes.deletedAt)));
    const [{ maxPos }] = await tx.select({
      maxPos: max(scenes.position),
    }).from(scenes).where(eq(scenes.storyId, storyId));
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

    // Inherit unresolved state from previous scene & resolve character voice profiles
    const [[prevScene], charVoiceRows] = await Promise.all([
      tx
        .select({ after: scenes.after })
        .from(scenes)
        .where(and(eq(scenes.storyId, storyId), isNull(scenes.deletedAt)))
        .orderBy(desc(scenes.position))
        .limit(1),
      uniqueCharVersions.length > 0
        ? tx
            .select({
              versionId: characterVersions.id,
              name: characters.name,
              profile: characterVersions.profile,
            })
            .from(characterVersions)
            .innerJoin(characters, eq(characters.id, characterVersions.characterId))
            .where(inArray(characterVersions.id, uniqueCharVersions))
        : Promise.resolve([]),
    ]);
    const voiceByVersionId = new Map(
      charVoiceRows.map((r) => [
        r.versionId,
        {
          code: r.profile?.voiceProfileCode?.trim() || "default",
          version: r.profile?.voiceProfileVersion ?? 1,
        },
      ]),
    );
    const voiceBySpeakerName = new Map(
      charVoiceRows.map((r) => [
        r.name.trim().toLowerCase(),
        {
          code: r.profile?.voiceProfileCode?.trim() || "default",
          version: r.profile?.voiceProfileVersion ?? 1,
        },
      ]),
    );

    const inheritedBefore = computeInheritedSceneState(prevScene?.after, blueprint.before).effectiveBefore;

    const [createdScene] = await tx.insert(scenes).values({
      storyId,
      position: (maxPos ?? 0) + 1,
      title: blueprint.title,
      summary: blueprint.summary,
      locationVersionId: blueprint.locationVersionId,
      before: inheritedBefore,
      after: blueprint.after,
      transition: blueprint.transition,
      continuitySnapshot: { cutGrammar: "continuous", audioPreLapMs: 0 },
    }).returning({ id: scenes.id, title: scenes.title });

    const createdShotIds: string[] = [];
    for (let i = 0; i < blueprint.shots.length; i += 1) {
      const shot = blueprint.shots[i];
      const clampedDurationMs = Math.max(1000, Math.min(10_000, shot.durationMs));
      const [createdShot] = await tx.insert(shots).values({
        sceneId: createdScene.id,
        position: i + 1,
        title: shot.title,
        action: shot.action,
        visualPrompt: shot.visualPrompt?.trim() ?? "",
        camera: shot.camera,
        durationMs: clampedDurationMs,
        characterVersionId: shot.characterVersionId,
        production: { status: "draft" },
      }).returning({ id: shots.id });
      createdShotIds.push(createdShot.id);

      for (const line of shot.dialogue) {
        const speakerVoice =
          voiceBySpeakerName.get(line.speaker.trim().toLowerCase())
          ?? (shot.characterVersionId ? voiceByVersionId.get(shot.characterVersionId) : undefined);
        await tx.insert(dialogueLines).values({
          storyId,
          shotId: createdShot.id,
          speaker: line.speaker,
          text: line.text,
          spokenLanguage: line.spokenLanguage,
          voiceProfileCode: speakerVoice?.code ?? "default",
          voiceProfileVersion: speakerVoice?.version ?? 1,
          startMs: Math.min(line.startMs, Math.max(0, clampedDurationMs - 200)),
          endMs: Math.min(clampedDurationMs, Math.max(line.startMs + 200, line.endMs)),
        });
      }
    }

    await tx.update(stories)
      .set({ revision: sql`${stories.revision} + 1`, updatedAt: new Date() })
      .where(eq(stories.id, storyId));

    await recordStorySnapshot(tx, {
      storyId,
      actorUserId: ownerId,
      changeType: "scene_created",
      summary: blueprint.title.slice(0, 120),
    });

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
