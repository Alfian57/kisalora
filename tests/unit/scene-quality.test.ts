import { afterEach, describe, expect, it, vi } from "vitest";
import { sceneBlueprintSchema, sceneGeneratePreviewInput } from "@/modules/generation/scene-contracts";
import { evaluateSceneBlueprint, executeSceneTask, type GroundedContext } from "@/modules/generation/scene-task";
import * as llm from "@/modules/generation/providers/llm";

const studioContext: GroundedContext = {
  storyTitle: "Harbor", worldStyle: "Documentary", location: null,
  characters: Array.from({ length: 6 }, (_, index) => ({
    versionId: `11111111-1111-4111-8111-11111111111${index}`,
    name: `Cast ${index}`, identity: "Traveler", appearance: "Blue coat", voiceStyle: "Calm",
  })),
};
const input = sceneGeneratePreviewInput.parse({
  prompt: "Cross the harbor and board the ship", shotCount: 10, language: "en",
  includeDialogue: false, characterVersionIds: studioContext.characters.map((character) => character.versionId),
});
const quote = {
  taskInput: { kind: "scene", input, context: studioContext, storyStamp: "current", systemPrompt: "Use canon.",
    endpoint: "qwen-3.8-flash", remainingSceneSlots: 5, maxShotsPerScene: 10 },
  modelCode: input.modelCode, providerMode: "mock", compiledPrompt: input.prompt,
  negativePrompt: "", parameters: { storyId: "22222222-2222-4222-8222-222222222222" }, credits: 1,
};

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("scene quality and bounded repair", () => {
  it("produces ten distinct beats grounded in all selected cast in mock mode", async () => {
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "mock");
    const result = await executeSceneTask(undefined, quote);
    expect(result.blueprint.shots).toHaveLength(10);
    expect(evaluateSceneBlueprint(result.blueprint, input, studioContext)).toEqual([]);
    expect(result.blueprint.shots.every((shot) => !shot.dialogue.length)).toBe(true);
  });

  it("rejects schema-valid output with wrong cast or shot count and repairs once", async () => {
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "mock");
    const invalid = sceneBlueprintSchema.parse({
      title: "Invalid", shots: [{ title: "Wrong", action: "Wrong", durationMs: 5000,
        characterVersionId: "33333333-3333-4333-8333-333333333333" }],
    });
    expect(evaluateSceneBlueprint(invalid, input, studioContext)).not.toEqual([]);
    const call = vi.spyOn(llm, "generateLlmCompletion").mockResolvedValueOnce({
      text: JSON.stringify(invalid), provider: "mock", model: input.modelCode,
    });
    await expect(executeSceneTask(undefined, quote)).resolves.toMatchObject({ provider: "mock" });
    expect(call).toHaveBeenCalledTimes(2);
    call.mockReset().mockResolvedValue({ text: JSON.stringify(invalid), provider: "mock", model: input.modelCode });
    await expect(executeSceneTask(undefined, quote)).rejects.toMatchObject({ code: "PROVIDER_INVALID_OUTPUT" });
    expect(call).toHaveBeenCalledTimes(2);
  });
});
