import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { dataEnvelopeSchema, listEnvelopeSchema } from "@/lib/api-envelope";
import { encryptSecret } from "@/lib/crypto/secrets";
import { deleteAccountInput } from "@/modules/account/privacy";
import { bulkAssetCommand } from "@/modules/asset/library";
import {
  createElevenLabsVoiceFromPreview,
  resolveDialogueVoiceInputs,
} from "@/modules/generation/providers/elevenlabs";
import { adminUpdateTicketSchema } from "@/modules/support/ticket-contracts";
import { evaluateTicketReopenState, TICKET_REOPEN_WINDOW_DAYS } from "@/modules/support/tickets";
import { updateTeamMemberRoleInput } from "@/modules/teams/service";
import { designTrailerBeats } from "@/modules/trailer/director";
import { updateCollaboratorRoleInput } from "@/modules/universe/collaboration";
import type { Database } from "@/db/connect";

vi.mock("server-only", () => ({}));

describe("Stage 3 pure unit tests — FLOW-001 through FLOW-016", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("FLOW-001: resolveDialogueVoiceInputs per-speaker rotation & preservation", () => {
    it("rotates distinct default voices per unique speaker while preserving speaker consistency", () => {
      const result = resolveDialogueVoiceInputs([
        { speaker: "Elara", text: "We leave at dawn." },
        { speaker: "Kael", text: "Then pack light." },
        { speaker: "elara", text: "Bring the map." },
        { speaker: "Mira", text: "I will scout ahead." },
      ]);
      expect(result).toHaveLength(4);
      // Same speaker (case-insensitive) gets the same resolved voice ID
      expect(result[0]!.voiceId).toBe(result[2]!.voiceId);
      // Distinct speakers get distinct voices
      expect(new Set([result[0]!.voiceId, result[1]!.voiceId, result[3]!.voiceId]).size).toBe(3);
    });

    it("preserves explicit voiceId and treats 'default' as unset for rotation", () => {
      const customId = "AbCdEfGhIjKlMnOpQrSt";
      const result = resolveDialogueVoiceInputs([
        { speaker: "Elara", text: "Custom voice line", voiceId: customId },
        { speaker: "Elara", text: "Follow-up with default", voiceId: "default" },
        { speaker: "Kael", text: "Other speaker with default", voiceId: "default" },
      ]);
      expect(result[0]!.voiceId).toBe(customId);
      // Follow-up from Elara reuses her speaker-mapped explicit voice
      expect(result[1]!.voiceId).toBe(customId);
      expect(result[2]!.voiceId).not.toBe(customId);
    });

    it("uses fallbackVoice when speaker is omitted and rotates when fallback is also default", () => {
      const withFallback = resolveDialogueVoiceInputs(
        [{ text: "Line A" }, { text: "Line B" }],
        "Adam",
      );
      expect(withFallback[0]!.voiceId).toBe(withFallback[1]!.voiceId);

      const rotated = resolveDialogueVoiceInputs(
        [{ text: "Line A" }, { text: "Line B" }],
        "default",
      );
      expect(rotated[0]!.voiceId).not.toBe(rotated[1]!.voiceId);
    });
  });

  describe("FLOW-002: listEnvelopeSchema & dataEnvelopeSchema parity with apiListResponse", () => {
    const itemSchema = z.object({ id: z.string(), status: z.string() });

    it("accepts standard apiListResponse shape { data: T[], nextCursor, total }", () => {
      const parsed = listEnvelopeSchema(itemSchema).parse({
        data: [{ id: "job-1", status: "COMPLETED" }],
        nextCursor: null,
        total: 1,
      });
      expect(parsed.data).toHaveLength(1);
      expect(parsed.total).toBe(1);
    });

    it("rejects drifted { data: { items: [] } } wrapper", () => {
      const drifted = listEnvelopeSchema(itemSchema).safeParse({
        data: { items: [{ id: "job-1", status: "COMPLETED" }] },
      });
      expect(drifted.success).toBe(false);
    });

    it("validates single-object dataEnvelopeSchema", () => {
      const ok = dataEnvelopeSchema(itemSchema).parse({
        data: { id: "job-2", status: "QUEUED" },
      });
      expect(ok.data.id).toBe("job-2");
    });
  });

  describe("FLOW-003: createElevenLabsVoiceFromPreview HTTP contract", () => {
    function makeDbWithEncryptedElevenLabsKey() {
      const encryptedKey = encryptSecret("el-test-key", "provider-credential-elevenlabs-v1");
      return {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: () => Promise.resolve([]),
              orderBy: () =>
                Promise.resolve([
                  {
                    id: "key-el-1",
                    provider: "elevenlabs",
                    credentialType: "api_key",
                    encryptedKey,
                    credentialMetadata: {},
                    priority: 10,
                    enabled: true,
                    isActivePointer: true,
                    cooldownUntil: null,
                    consecutiveErrors: 0,
                  },
                ]),
            }),
          }),
        }),
        update: () => ({
          set: () => ({
            where: () => Promise.resolve([]),
          }),
        }),
      } as unknown as Database;
    }

    it("promotes preview generated_voice_id via POST /v1/text-to-voice and pads short voice descriptions", async () => {
      vi.stubEnv("SECRETS_ENCRYPTION_KEY", "k".repeat(64));
      const fakeDb = makeDbWithEncryptedElevenLabsKey();
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ voice_id: "permVoice1234567890" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      vi.stubGlobal("fetch", fetchMock);
      try {
        const res = await createElevenLabsVoiceFromPreview(fakeDb, {
          name: "Elara",
          description: "Warm alto",
          generatedVoiceId: "prev_abc123",
        });
        expect(res.voiceId).toBe("permVoice1234567890");
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toMatch(/\/v1\/text-to-voice$/);
        expect(init.method).toBe("POST");
        const sent = JSON.parse(String(init.body)) as {
          voice_name: string;
          voice_description: string;
          generated_voice_id: string;
        };
        expect(sent.voice_name).toBe("Elara");
        expect(sent.generated_voice_id).toBe("prev_abc123");
        // ElevenLabs requires >= 20 chars for voice_description
        expect(sent.voice_description.length).toBeGreaterThanOrEqual(20);
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("throws ProviderApiError when ElevenLabs omits voice_id or returns 422/500", async () => {
      vi.stubEnv("SECRETS_ENCRYPTION_KEY", "k".repeat(64));
      const fakeDb = makeDbWithEncryptedElevenLabsKey();
      try {
        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 })),
        );
        await expect(
          createElevenLabsVoiceFromPreview(fakeDb, {
            name: "Elara",
            description: "Warm alto voice with crisp storytelling cadence",
            generatedVoiceId: "prev_missing",
          }),
        ).rejects.toThrow(/Missing voice_id/i);

        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ detail: { message: "Expired preview" } }), { status: 422 }),
          ),
        );
        await expect(
          createElevenLabsVoiceFromPreview(fakeDb, {
            name: "Elara",
            description: "Warm alto voice with crisp storytelling cadence",
            generatedVoiceId: "prev_expired",
          }),
        ).rejects.toThrow(/Expired preview|422/i);
      } finally {
        vi.unstubAllEnvs();
      }
    });
  });

  describe("FLOW-006: designTrailerBeats incorporates sourceStoryTitle, synopsis & scene summaries", () => {
    it("prioritizes source story title and scene summaries in trailer beats", () => {
      const beats = designTrailerBeats({
        universeName: "Aethelgard",
        universeDescription: "Ancient sky kingdoms",
        genre: "Fantasy",
        preset: "higgsfield_hype",
        targetDurationSec: 15,
        tagline: "",
        ctaText: "",
        language: "en",
        sourceStoryTitle: "Episode 3: Siege of Amber Spire",
        sourceStorySynopsis: "Elara defends the floating beacon against storm raiders.",
        sourceSceneSummaries: ["Bridge Ambush: Lightning shatters the eastern span"],
      });
      expect(beats.length).toBeGreaterThan(2);
      const joinedActions = beats.map((b) => b.action).join(" ");
      const joinedPrompts = beats.map((b) => b.visualPrompt).join(" ");
      expect(joinedActions).toContain("Episode 3: Siege of Amber Spire");
      expect(joinedActions).toContain("floating beacon");
      expect(joinedPrompts).toContain("Bridge Ambush");
    });
  });

  describe("FLOW-008 / FLOW-011 / FLOW-015 / FLOW-016 Zod schemas & pure rules", () => {
    it("FLOW-008: bulkAssetCommand accepts 'delete' action and rejects duplicate IDs", () => {
      const id = randomUUID();
      const ok = bulkAssetCommand.parse({ action: "delete", ids: [id] });
      expect(ok.action).toBe("delete");
      expect(bulkAssetCommand.safeParse({ action: "delete", ids: [id, id] }).success).toBe(false);
    });

    it("FLOW-011: team & collaborator role update schemas accept valid roles and reject owner escalation", () => {
      expect(updateTeamMemberRoleInput.parse({ role: "admin" }).role).toBe("admin");
      expect(updateTeamMemberRoleInput.safeParse({ role: "owner" }).success).toBe(false);
      expect(updateCollaboratorRoleInput.parse({ role: "reviewer" }).role).toBe("reviewer");
      expect(updateCollaboratorRoleInput.safeParse({ role: "owner" }).success).toBe(false);
    });

    it("FLOW-015: evaluateTicketReopenState enforces admin lock and 14-day reopen window", () => {
      const now = new Date("2026-06-20T00:00:00.000Z");
      const withinWindow = new Date(now.getTime() - (TICKET_REOPEN_WINDOW_DAYS - 1) * 86_400_000);
      const expired = new Date(now.getTime() - (TICKET_REOPEN_WINDOW_DAYS + 1) * 86_400_000);

      expect(evaluateTicketReopenState({ status: "open", closedAt: null }, false, now)).toEqual({
        canReopen: false,
        reopenBlockedReason: null,
      });
      expect(evaluateTicketReopenState({ status: "closed", closedAt: withinWindow }, false, now)).toEqual({
        canReopen: true,
        reopenBlockedReason: null,
      });
      expect(evaluateTicketReopenState({ status: "closed", closedAt: withinWindow }, true, now)).toEqual({
        canReopen: false,
        reopenBlockedReason: "locked_by_admin",
      });
      expect(evaluateTicketReopenState({ status: "closed", closedAt: expired }, false, now)).toEqual({
        canReopen: false,
        reopenBlockedReason: "window_expired",
      });

      expect(adminUpdateTicketSchema.parse({ lockReopen: true }).lockReopen).toBe(true);
      expect(adminUpdateTicketSchema.safeParse({}).success).toBe(false);
    });

    it("FLOW-016: deleteAccountInput accepts optional acknowledgeSubscriptionCancellation", () => {
      const parsed = deleteAccountInput.parse({
        confirmationText: "DELETE MY ACCOUNT",
        acknowledgeSubscriptionCancellation: true,
      });
      expect(parsed.acknowledgeSubscriptionCancellation).toBe(true);
      expect(
        deleteAccountInput.safeParse({
          confirmationText: "WRONG TEXT",
          acknowledgeSubscriptionCancellation: true,
        }).success,
      ).toBe(false);
    });
  });
});
