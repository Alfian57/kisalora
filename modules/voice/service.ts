import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  characters,
  characterVersions,
  shots,
  scenes,
  dialogueLines,
  generationJobs,
  stories,
  storedImages,
  universes,
  voiceProfilePaces,
  voiceProfilePitches,
  voiceProfiles,
  voiceProfileVersions,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getGenerationProviderMode } from "@/lib/config";
import { isCuratedVoiceId, LIVE_SYNTHETIC_POLICY, MOCK_SYNTHETIC_POLICY } from "@/modules/generation/content-policy";
import { moderateContent } from "@/modules/generation/moderation";
import {
  createElevenLabsVoiceFromPreview,
  isKnownElevenLabsVoice,
} from "@/modules/generation/providers/elevenlabs";
import { recordAiProviderLog } from "@/modules/generation/providers/usage-logger";
import { assertProviderEnabled, resolveAvailableModel } from "@/modules/generation/provider-availability";
import { buildScopedIdempotencyKey, findExistingIdempotentJob } from "@/modules/generation/character-slot";
import { createQuote, submitJob } from "@/modules/generation/service";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { editUniverseContent, getUniverse } from "@/modules/universe/service";
import { castIds } from "@/modules/story/production";
import { isNarrator } from "@/modules/story/video-guardrails";
import { curatedVoiceCatalog, findCuratedVoice } from "./catalog";

export const createVoiceProfileInput = z.strictObject({
  name: z.string().trim().min(1).max(100),
  code: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9][a-z0-9_-]*$/i, "Use letters, numbers, dashes, or underscores."),
  providerVoiceId: z.string().trim().min(1).max(80).default("Rachel"),
  language: z.enum(["en", "id"]).default("en"),
  style: z.string().trim().min(1).max(80).default("neutral"),
  pace: z.enum(voiceProfilePaces).default("normal"),
  pitch: z.enum(voiceProfilePitches).default("normal"),
  notes: z.string().trim().max(1000).default(""),
  characterId: z.uuid().optional(),
});

export const updateVoiceProfileInput = z.strictObject({
  name: z.string().trim().min(1).max(100).optional(),
  characterId: z.uuid().nullable().optional(),
  unlinkCharacterId: z.uuid().optional(),
});

export const createVoiceProfileVersionInput = z.strictObject({
  providerVoiceId: z.string().trim().min(1).max(80),
  language: z.enum(["en", "id"]).default("en"),
  style: z.string().trim().min(1).max(80).default("neutral"),
  pace: z.enum(voiceProfilePaces).default("normal"),
  pitch: z.enum(voiceProfilePitches).default("normal"),
  notes: z.string().trim().max(1000).default(""),
  approveImmediately: z.boolean().default(false),
});

export const generateDialogueAudioInput = z.strictObject({
  providerProcessingAccepted: z.literal(true).optional(),
  voiceProfileId: z.uuid().optional(),
  quoteOnly: z.literal(true).optional(),
});

export function buildPersonaVoiceDescription(input: {
  characterName: string;
  age?: string;
  role?: string;
  personality?: string;
  speech?: string;
  charisma?: string;
  voiceDirection?: string;
  archetype?: string;
  customVibe?: string;
}): string {
  const parts = [
    input.customVibe?.trim(),
    input.voiceDirection?.trim(),
    input.age ? `Age profile: ${input.age}` : "",
    input.role ? `Role: ${input.role}` : "",
    input.personality ? `Personality vibe: ${input.personality}` : "",
    input.speech ? `Speech cadence: ${input.speech}` : "",
    input.charisma ? `Presence: ${input.charisma}` : "",
    input.archetype ? `Archetype: ${input.archetype}` : "",
  ].filter(Boolean);
  const combined = parts.length
    ? `${parts.join(". ")}. Natural cinematic acting voice with clear diction, emotional authenticity, and studio proximity.`
    : `Expressive cinematic narrative voice for ${input.characterName}, natural warm timbre, grounded pacing, clear diction.`;
  return combined.slice(0, 950);
}

/**
 * Vibe/Persona-Based Voice Design: generates a custom ElevenLabs voice from the character's
 * personality/speech vibe (POST /v1/text-to-voice/design) rather than robotic pitch/speed sliders.
 */
export async function designVoiceFromCharacterPersona(
  ownerId: string,
  characterId: string,
  input: {
    customVibe?: string;
    sampleText?: string;
    language?: "en" | "id";
    quoteOnly?: boolean;
    providerProcessingAccepted?: true;
  },
  idempotencyKey?: string,
) {
  const db = getDatabase();
  const [row] = await db
    .select({
      characterId: characters.id,
      universeId: characters.universeId,
      name: characters.name,
      persona: characters.persona,
      activeVersionId: characters.activeVersionId,
      projectLanguage: universes.projectLanguage,
    })
    .from(characters)
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(
      and(
        eq(characters.id, characterId),
        eq(universes.ownerUserId, ownerId),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const [ver] = row.activeVersionId
    ? await db
        .select({ id: characterVersions.id, profile: characterVersions.profile })
        .from(characterVersions)
        .where(eq(characterVersions.id, row.activeVersionId))
        .limit(1)
    : await db
        .select({ id: characterVersions.id, profile: characterVersions.profile })
        .from(characterVersions)
        .where(eq(characterVersions.characterId, characterId))
        .orderBy(desc(characterVersions.version))
        .limit(1);

  const profile = ver?.profile ?? {};
  const persona = (row.persona ?? {}) as Record<string, unknown>;
  const voiceDescription = buildPersonaVoiceDescription({
    characterName: row.name,
    age: profile.age,
    role: profile.role,
    personality: profile.personality,
    speech: profile.speech,
    charisma: profile.charisma,
    voiceDirection: profile.voiceDirection,
    archetype: typeof persona.archetype === "string" ? persona.archetype : undefined,
    customVibe: input.customVibe,
  });

  const lang = input.language ?? (row.projectLanguage.toLowerCase().startsWith("id") ? "id" : "en");
  const sampleText = (
    input.sampleText?.trim()
    || (lang === "id"
      ? `Namaku ${row.name}. Jika kita ingin keluar dari tempat ini sebelum fajar, dengarkan rencanaku baik-baik.`
      : `My name is ${row.name}. If we want to make it past the ridge before dawn, listen closely to the plan.`)
  ).slice(0, 480);

  if (!input.quoteOnly && idempotencyKey) {
    const fullKey = buildScopedIdempotencyKey("voicedesign", [characterId, voiceDescription.slice(0, 48), idempotencyKey]);
    const existing = await findExistingIdempotentJob(db, ownerId, fullKey);
    if (existing) {
      return {
        jobId: existing.jobId,
        status: existing.status,
        creditsReserved: existing.creditsReserved,
        modelCode: existing.modelCode,
        voiceDescription,
      };
    }
  }

  const quote = await createQuote(db, ownerId, {
    universeId: row.universeId,
    modelCode: "audio-voice-design",
    kind: "audio",
    referenceSelection: "manual",
    referenceVersionIds: [],
    providerProcessingAccepted: input.providerProcessingAccepted,
    parameters: {
      feature: "character",
      ...(ver?.id ? { characterVersionId: ver.id } : {}),
      voiceDescription,
      sampleText,
      audioCategory: "voice",
      title: `${row.name} · Designed Voice Preview`.slice(0, 120),
      folder: lang === "id" ? "Suara Karakter AI" : "AI Character Voices",
    },
  });

  if (input.quoteOnly) {
    return { quote, voiceDescription, sampleText };
  }

  const fullKey = buildScopedIdempotencyKey("voicedesign", [
    characterId,
    voiceDescription.slice(0, 48),
    idempotencyKey ?? quote.quoteId,
  ]);
  const job = await submitJob(
    db,
    ownerId,
    { quoteId: quote.quoteId, acknowledgedWarningIds: [] },
    fullKey,
  );
  return {
    jobId: job.jobId,
    status: job.status,
    creditsReserved: job.creditsReserved,
    modelCode: "audio-voice-design",
    voiceDescription,
  };
}

/**
 * Binds an ElevenLabs generated_voice_id (from audio-voice-design) onto a character's
 * canonical voiceProfile + approved version so all future dialogue stays voice-locked.
 */
export async function bindDesignedVoiceToCharacter(
  ownerId: string,
  characterId: string,
  input: {
    providerVoiceId: string;
    sampleAssetId?: string | null;
    language?: "en" | "id";
    vibeNotes?: string;
  },
) {
  const db = getDatabase();
  const [ch] = await db
    .select({ id: characters.id, universeId: characters.universeId, name: characters.name })
    .from(characters)
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(and(eq(characters.id, characterId), eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)))
    .limit(1);
  if (!ch) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  await assertProviderEnabled(db, "elevenlabs");
  const rawVoiceId = input.providerVoiceId.trim();
  if (!isKnownElevenLabsVoice(rawVoiceId)) {
    throw new ApiError(422, "UNSUPPORTED_VOICE", "errors.validation");
  }

  const live = getGenerationProviderMode() === "live";
  const curated = isCuratedVoiceId(rawVoiceId);
  let sampleAssetId: string | null = null;
  if (!curated) {
    if (!input.sampleAssetId) throw new ApiError(422, "UNSUPPORTED_VOICE", "errors.validation");
    const [preview] = await db.select({ id: storedImages.id, result: generationJobs.result })
      .from(storedImages).innerJoin(generationJobs, eq(storedImages.generationJobId, generationJobs.id))
      .where(and(eq(storedImages.id, input.sampleAssetId), eq(storedImages.ownerUserId, ownerId),
        eq(storedImages.universeId, ch.universeId), eq(storedImages.assetType, "audio"),
        eq(storedImages.syntheticPolicyVersion, live ? LIVE_SYNTHETIC_POLICY : MOCK_SYNTHETIC_POLICY),
        isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt),
        eq(generationJobs.ownerUserId, ownerId), eq(generationJobs.modelCode, "audio-voice-design"),
        eq(generationJobs.status, "COMPLETED"))).limit(1);
    const result = z.object({ generatedVoiceId: z.string() }).safeParse(preview?.result);
    if (!preview || !result.success || result.data.generatedVoiceId !== rawVoiceId) {
      throw new ApiError(422, "UNSUPPORTED_VOICE", "errors.validation");
    }
    sampleAssetId = preview.id;
  }
  let resolvedProviderVoiceId = rawVoiceId;
  if (live && !curated) {
    const description = input.vibeNotes?.trim() || `${ch.name} original fictional character voice from Kisalora Studio.`;
    await moderateContent({ live: true, stage: "input", texts: [ch.name, description] });
    const promoted = await createElevenLabsVoiceFromPreview(db, {
      name: `${ch.name} (Kisalora)`.slice(0, 100),
      description,
      generatedVoiceId: rawVoiceId,
      logContext: {
        feature: "voice_promote",
        ownerUserId: ownerId,
        processSource: "web",
      },
    });
    resolvedProviderVoiceId = promoted.voiceId;
  } else if (!live && !curated) {
    await recordAiProviderLog(db, {
      provider: "elevenlabs",
      providerMode: "mock",
      category: "audio_tool",
      operation: "voice_create",
      feature: "voice_promote",
      modelCode: "audio-voice-design",
      providerModelId: "eleven_ttv_v4",
      endpoint: "elevenlabs/text-to-voice",
      status: "SUCCESS",
      httpStatus: 200,
      startedAt: new Date(),
      ownerUserId: ownerId,
      estimatedCostMicroUsd: 0,
      actualCostMicroUsd: 0,
      metadata: {
        authSource: "mock",
        outputKind: "voice",
        processSource: "web",
      },
    });
  }

  const now = new Date();
  const safeSlug = ch.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "character";
  const code = `${safeSlug}_designed_${ch.id.slice(0, 6)}`;

  return editUniverseContent(ownerId, ch.universeId, async (tx) => {
    const [existing] = await tx
      .select({ id: voiceProfiles.id })
      .from(voiceProfiles)
      .where(and(eq(voiceProfiles.universeId, ch.universeId), eq(voiceProfiles.code, code)))
      .limit(1);

    let profileId = existing?.id;
    let nextVersion = 1;
    if (!profileId) {
      const [created] = await tx
        .insert(voiceProfiles)
        .values({
          universeId: ch.universeId,
          name: `${ch.name} (Designed Voice)`.slice(0, 100),
          code,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: voiceProfiles.id });
      profileId = created!.id;
    } else {
      const [latest] = await tx
        .select({ version: voiceProfileVersions.version })
        .from(voiceProfileVersions)
        .where(eq(voiceProfileVersions.profileId, profileId))
        .orderBy(desc(voiceProfileVersions.version))
        .limit(1);
      nextVersion = (latest?.version ?? 0) + 1;
    }

    const [versionRow] = await tx
      .insert(voiceProfileVersions)
      .values({
        profileId,
        version: nextVersion,
        providerVoiceId: resolvedProviderVoiceId,
        language: input.language ?? "en",
        style: "cinematic",
        pace: "normal",
        pitch: "normal",
        notes: (input.vibeNotes ?? "").slice(0, 1000),
        sampleAssetId,
        approvedAt: now,
        createdAt: now,
      })
      .returning({ id: voiceProfileVersions.id, version: voiceProfileVersions.version });

    await tx
      .update(voiceProfiles)
      .set({ activeVersionId: versionRow!.id, updatedAt: now })
      .where(eq(voiceProfiles.id, profileId));

    await tx
      .update(characters)
      .set({ voiceProfileId: profileId })
      .where(eq(characters.id, ch.id));

    return {
      profileId,
      code,
      versionId: versionRow!.id,
      version: versionRow!.version,
      providerVoiceId: resolvedProviderVoiceId,
      sampleAssetId,
    };
  });
}

function resolveCuratedProviderVoice(raw: string): string {
  const match = findCuratedVoice(raw);
  if (!match) {
    throw new ApiError(400, "UNSUPPORTED_VOICE", "errors.validation");
  }
  return match.providerVoiceId;
}

export async function listVoiceProfiles(actorId: string, universeId: string) {
  await getUniverse(actorId, universeId);
  const db = getDatabase();
  const profiles = await db
    .select()
    .from(voiceProfiles)
    .where(eq(voiceProfiles.universeId, universeId))
    .orderBy(desc(voiceProfiles.createdAt));

  if (!profiles.length) {
    return { items: [], catalog: curatedVoiceCatalog };
  }

  const profileIds = profiles.map((p) => p.id);
  const [versions, linkedChars] = await Promise.all([
    db
      .select()
      .from(voiceProfileVersions)
      .where(inArray(voiceProfileVersions.profileId, profileIds))
      .orderBy(desc(voiceProfileVersions.version)),
    db
      .select({ id: characters.id, name: characters.name, voiceProfileId: characters.voiceProfileId })
      .from(characters)
      .where(and(eq(characters.universeId, universeId), inArray(characters.voiceProfileId, profileIds))),
  ]);

  const versionsByProfile = Map.groupBy(versions, (v) => v.profileId);
  const charsByProfile = Map.groupBy(linkedChars, (c) => c.voiceProfileId ?? "");

  return {
    items: profiles.map((profile) => ({
      ...profile,
      versions: versionsByProfile.get(profile.id) ?? [],
      characters: (charsByProfile.get(profile.id) ?? []).map(({ id, name }) => ({ id, name })),
    })),
    catalog: curatedVoiceCatalog,
  };
}

export async function createVoiceProfile(
  actorId: string,
  universeId: string,
  input: z.infer<typeof createVoiceProfileInput>,
) {
  const providerVoiceId = resolveCuratedProviderVoice(input.providerVoiceId);
  const normalizedCode = input.code.toLowerCase();
  const now = new Date();

  return editUniverseContent(actorId, universeId, async (tx) => {
    const [existing] = await tx
      .select({ id: voiceProfiles.id })
      .from(voiceProfiles)
      .where(and(eq(voiceProfiles.universeId, universeId), eq(voiceProfiles.code, normalizedCode)))
      .limit(1);
    if (existing) {
      throw new ApiError(409, "VOICE_PROFILE_EXISTS", "errors.validation");
    }

    const [profile] = await tx
      .insert(voiceProfiles)
      .values({
        universeId,
        name: input.name,
        code: normalizedCode,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const [v1] = await tx
      .insert(voiceProfileVersions)
      .values({
        profileId: profile!.id,
        version: 1,
        providerVoiceId,
        language: input.language,
        style: input.style,
        pace: input.pace,
        pitch: input.pitch,
        notes: input.notes,
        approvedAt: now,
        createdAt: now,
      })
      .returning();

    await tx
      .update(voiceProfiles)
      .set({ activeVersionId: v1!.id, updatedAt: now })
      .where(eq(voiceProfiles.id, profile!.id));

    if (input.characterId) {
      const [charRow] = await tx
        .select({ id: characters.id })
        .from(characters)
        .where(and(eq(characters.id, input.characterId), eq(characters.universeId, universeId)))
        .limit(1);
      if (!charRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
      await tx
        .update(characters)
        .set({ voiceProfileId: profile!.id })
        .where(eq(characters.id, charRow.id));
    }

    return { ...profile!, activeVersionId: v1!.id, versions: [v1!] };
  });
}

export async function updateVoiceProfile(
  actorId: string,
  profileId: string,
  input: z.infer<typeof updateVoiceProfileInput>,
) {
  const db = getDatabase();
  const [profile] = await db
    .select()
    .from(voiceProfiles)
    .where(eq(voiceProfiles.id, profileId))
    .limit(1);
  if (!profile) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(actorId, profile.universeId, async (tx) => {
    const now = new Date();
    let updated = profile;
    if (input.name !== undefined) {
      const [row] = await tx
        .update(voiceProfiles)
        .set({ name: input.name, updatedAt: now })
        .where(eq(voiceProfiles.id, profileId))
        .returning();
      if (row) updated = row;
    }
    if (input.unlinkCharacterId) {
      await tx.update(characters).set({ voiceProfileId: null }).where(and(
        eq(characters.id, input.unlinkCharacterId), eq(characters.universeId, profile.universeId),
        eq(characters.voiceProfileId, profileId),
      ));
    }
    if (input.characterId !== undefined) {
      if (input.characterId === null) {
        await tx
          .update(characters)
          .set({ voiceProfileId: null })
          .where(and(eq(characters.universeId, profile.universeId), eq(characters.voiceProfileId, profileId)));
      } else {
        const [charRow] = await tx
          .select({ id: characters.id })
          .from(characters)
          .where(and(eq(characters.id, input.characterId), eq(characters.universeId, profile.universeId)))
          .limit(1);
        if (!charRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
        await tx
          .update(characters)
          .set({ voiceProfileId: profileId })
          .where(eq(characters.id, charRow.id));
      }
    }
    return updated;
  });
}

export async function deleteVoiceProfile(actorId: string, profileId: string) {
  const db = getDatabase();
  const [profile] = await db
    .select()
    .from(voiceProfiles)
    .where(eq(voiceProfiles.id, profileId))
    .limit(1);
  if (!profile) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(actorId, profile.universeId, async (tx) => {
    await tx.delete(voiceProfiles).where(eq(voiceProfiles.id, profileId));
    return { id: profileId, deleted: true };
  });
}

export async function createVoiceProfileVersion(
  actorId: string,
  profileId: string,
  input: z.infer<typeof createVoiceProfileVersionInput>,
) {
  const providerVoiceId = resolveCuratedProviderVoice(input.providerVoiceId);
  const db = getDatabase();
  const [profile] = await db
    .select()
    .from(voiceProfiles)
    .where(eq(voiceProfiles.id, profileId))
    .limit(1);
  if (!profile) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(actorId, profile.universeId, async (tx) => {
    const now = new Date();
    const [{ nextVersion }] = await tx
      .select({ nextVersion: sql<number>`coalesce(max(${voiceProfileVersions.version}), 0) + 1`.mapWith(Number) })
      .from(voiceProfileVersions)
      .where(eq(voiceProfileVersions.profileId, profileId));

    const [created] = await tx
      .insert(voiceProfileVersions)
      .values({
        profileId,
        version: nextVersion,
        providerVoiceId,
        language: input.language,
        style: input.style,
        pace: input.pace,
        pitch: input.pitch,
        notes: input.notes,
        approvedAt: input.approveImmediately ? now : null,
        createdAt: now,
      })
      .returning();

    if (input.approveImmediately) {
      await tx
        .update(voiceProfiles)
        .set({ activeVersionId: created!.id, updatedAt: now })
        .where(eq(voiceProfiles.id, profileId));
    }

    return created!;
  });
}

export async function approveVoiceProfileVersion(actorId: string, versionId: string) {
  const db = getDatabase();
  const [row] = await db
    .select({
      version: voiceProfileVersions,
      universeId: voiceProfiles.universeId,
    })
    .from(voiceProfileVersions)
    .innerJoin(voiceProfiles, eq(voiceProfiles.id, voiceProfileVersions.profileId))
    .where(eq(voiceProfileVersions.id, versionId))
    .limit(1);
  if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(actorId, row.universeId, async (tx) => {
    const now = new Date();
    const [approved] = await tx
      .update(voiceProfileVersions)
      .set({ approvedAt: now })
      .where(eq(voiceProfileVersions.id, versionId))
      .returning();
    await tx
      .update(voiceProfiles)
      .set({ activeVersionId: versionId, updatedAt: now })
      .where(eq(voiceProfiles.id, row.version.profileId));
    return approved!;
  });
}

export async function quoteDialogueAudio(
  ownerId: string,
  dialogueId: string,
  input: z.infer<typeof generateDialogueAudioInput>,
) {
  const db = getDatabase();
  const [lineRow] = await db
    .select({
      line: dialogueLines,
      shot: shots,
      universeId: stories.universeId,
      universeOwnerId: universes.ownerUserId,
    })
    .from(dialogueLines)
    .innerJoin(shots, eq(shots.id, dialogueLines.shotId))
    .innerJoin(scenes, eq(scenes.id, shots.sceneId))
    .innerJoin(stories, eq(stories.id, dialogueLines.storyId))
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(
      and(
        eq(dialogueLines.id, dialogueId),
        isNull(shots.deletedAt), isNull(scenes.deletedAt),
        eq(universes.ownerUserId, ownerId),
        isNull(stories.deletedAt),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);

  if (!lineRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const { line, universeId, shot } = lineRow;

  // An explicitly selected profile uses its approved active version; a saved dialogue uses its exact version.
  let resolvedProviderVoice = line.voiceProfileCode;
  const language = line.spokenLanguage.toLowerCase().split("-")[0];
  if (language !== "en" && language !== "id") throw new ApiError(422, "UNSUPPORTED_VOICE_LANGUAGE", "errors.validation");
  const resolvedLanguage = language;
  let resolvedVersionId: string | undefined;
  let voiceSpeed: number | undefined;
  const cast = castIds(shot);
  const linkedCharacters = !input.voiceProfileId && !line.voiceProfileVersionId
    && line.voiceProfileCode === "default" && !isNarrator(line.speaker) && cast.length
    ? await db.select({ name: characters.name, voiceProfileId: characters.voiceProfileId })
      .from(characters).innerJoin(characterVersions, eq(characterVersions.characterId, characters.id))
      .where(and(eq(characters.universeId, universeId), inArray(characterVersions.id, cast))) : [];
  const matching = linkedCharacters.filter((person) => person.name.trim().toLowerCase() === line.speaker.trim().toLowerCase());
  const linkedProfileId = matching.length === 1 ? matching[0].voiceProfileId : null;
  const requestedProfileId = input.voiceProfileId ?? linkedProfileId;
  const [profile] = await db.select().from(voiceProfiles).where(and(
    eq(voiceProfiles.universeId, universeId),
    requestedProfileId ? eq(voiceProfiles.id, requestedProfileId) : eq(voiceProfiles.code, line.voiceProfileCode.toLowerCase()),
  )).limit(1);

  if (requestedProfileId && !profile) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  if (profile) {
    const [version] = await db.select().from(voiceProfileVersions).where(and(
      eq(voiceProfileVersions.profileId, profile.id),
      requestedProfileId
        ? eq(voiceProfileVersions.id, profile.activeVersionId ?? "00000000-0000-0000-0000-000000000000")
        : line.voiceProfileVersionId ? eq(voiceProfileVersions.id, line.voiceProfileVersionId) : eq(voiceProfileVersions.version, line.voiceProfileVersion),
      isNotNull(voiceProfileVersions.approvedAt),
    )).limit(1);
    if (!version) throw new ApiError(409, "VOICE_VERSION_UNAVAILABLE", "errors.validation");
    resolvedProviderVoice = version.providerVoiceId;
    resolvedVersionId = version.id;
    voiceSpeed = { slow: 0.85, normal: 1, fast: 1.15 }[version.pace];
  } else if (line.voiceProfileVersionId || !isKnownElevenLabsVoice(line.voiceProfileCode)) {
    throw new ApiError(409, "VOICE_VERSION_UNAVAILABLE", "errors.validation");
  }

  const effective = await db.transaction((tx) => readEffectivePlan(tx, ownerId));
  const preferredTtsCodes = resolvedLanguage === "id"
    ? (["voice-id", "voice-flash", "voice-v3", "voice-en", "voice-nexabot"] as const)
    : (["voice-en", "voice-flash", "voice-v3", "voice-id", "voice-nexabot"] as const);
  const resolvedTts = await resolveAvailableModel(db, {
    kind: "audio",
    preferredCodes: preferredTtsCodes,
    allowedModelCodes: effective.limits.allowedModelCodes,
    predicate: (m) =>
      m.capabilities.operation === "tts" || m.capabilities.operation === "nexabot_voice",
  });
  if (!resolvedTts) {
    throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
  }
  const modelCode = resolvedTts.code;
  const quote = await createQuote(db, ownerId, {
    universeId,
    shotId: line.shotId,
    modelCode,
    kind: "audio",
    providerProcessingAccepted: input.providerProcessingAccepted,
    parameters: {
      text: line.text,
      language: resolvedLanguage,
      voiceProfileCode: resolvedProviderVoice,
      dialogueId: line.id,
      dialogueRevision: line.revision,
      ...(voiceSpeed === undefined ? {} : { voiceSpeed }),
      ...(resolvedVersionId ? { voiceProfileVersionId: resolvedVersionId } : {}),
      title: `${line.speaker}: ${line.text.slice(0, 48)}`,
      folder: "Dialogue TTS",
    },
    referenceVersionIds: [],
  });

  return { ...quote, dialogueId: line.id, modelCode, voiceProfileCode: resolvedProviderVoice };
}

export async function generateDialogueAudio(
  ownerId: string,
  dialogueId: string,
  idempotencyKey: string,
  input: z.infer<typeof generateDialogueAudioInput>,
) {
  const quote = await quoteDialogueAudio(ownerId, dialogueId, input);
  const accepted = await submitJob(getDatabase(), ownerId, { quoteId: quote.quoteId, acknowledgedWarningIds: [] }, idempotencyKey);
  return { ...accepted, dialogueId, modelCode: quote.modelCode, voiceProfileCode: quote.voiceProfileCode };
}
