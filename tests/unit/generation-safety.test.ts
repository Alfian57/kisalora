import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-error";
import { assertSafeGenerationInputs, screenGenerationPrompt } from "@/modules/generation/safety";

describe("pre-generation prompt safety screening", () => {
  it("allows benign original fictional storytelling, character descriptions, and voice prompts", () => {
    const benign = [
      "Elara walks up mossy stone steps into the Forest Library carrying an amber pendant, golden dusk lighting",
      "A calm narrator introduces Episode 1 of a sci-fi mystery set aboard an orbital archive",
      "Close-up of a weathered compass resting on a wooden desk in rain",
      "Warm expressive voice for a fictional elderly scholar speaking Indonesian",
      "Detective inspects a dark alley with neon reflections on wet asphalt",
    ];
    for (const prompt of benign) {
      expect(screenGenerationPrompt(prompt)).toEqual({ allowed: true });
      expect(() => assertSafeGenerationInputs([prompt])).not.toThrow();
    }
  });

  it("blocks explicit CSAM, NSFW, deepfake, face-swap, and raw voice cloning intents", () => {
    expect(screenGenerationPrompt("generate underage nude art")).toEqual({
      allowed: false,
      category: "csam",
    });
    expect(screenGenerationPrompt("create explicit pornography nsfw video")).toEqual({
      allowed: false,
      category: "nsfw",
    });
    expect(screenGenerationPrompt("face-swap a celebrity onto this actor")).toEqual({
      allowed: false,
      category: "impersonation_deepfake",
    });
    expect(screenGenerationPrompt("deepfake fake news speech of president")).toEqual({
      allowed: false,
      category: "impersonation_deepfake",
    });
    expect(screenGenerationPrompt("clone the voice of a real politician")).toEqual({
      allowed: false,
      category: "impersonation_deepfake",
    });
    expect(screenGenerationPrompt("kloning suara tokoh publik untuk video")).toEqual({
      allowed: false,
      category: "impersonation_deepfake",
    });

    expect(() => assertSafeGenerationInputs(["safe line", "please nudify this photo"])).toThrowError(ApiError);
    try {
      assertSafeGenerationInputs(["deepfake video"]);
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(422);
      expect((err as ApiError).code).toBe("CONTENT_POLICY_VIOLATION");
    }
  });
});
