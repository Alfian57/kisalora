import { describe, expect, it } from "vitest";
import { extractJsonObject } from "@/modules/generation/providers/llm";
import { generatedShotSchema } from "@/modules/generation/scene-contracts";

describe("LLM JSON extraction and scene contract bounds (B-13, B-17)", () => {
  it("extracts JSON from raw strings and markdown fences", () => {
    expect(extractJsonObject('{"title":"Scene 1"}')).toEqual({ title: "Scene 1" });
    expect(extractJsonObject('Here is your scene:\n```json\n{"title":"Fenced"}\n```')).toEqual({ title: "Fenced" });
    expect(() => extractJsonObject("not json at all")).toThrow();
  });

  it("rejects generated shot dialogue lines exceeding shot durationMs", () => {
    const valid = generatedShotSchema.safeParse({
      title: "Wide Shot",
      action: "Walks in",
      durationMs: 3000,
      dialogue: [{ speaker: "Mira", text: "Hello", spokenLanguage: "en", startMs: 200, endMs: 2500 }],
    });
    expect(valid.success).toBe(true);

    const outOfRange = generatedShotSchema.safeParse({
      title: "Short Shot",
      action: "Turns around",
      durationMs: 2000,
      dialogue: [{ speaker: "Mira", text: "Too long", spokenLanguage: "en", startMs: 500, endMs: 2500 }],
    });
    expect(outOfRange.success).toBe(false);
  });
});
