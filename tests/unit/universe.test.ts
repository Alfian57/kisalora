import { describe, expect, it } from "vitest";
import {
  projectFolderInput,
  projectPreferenceInput,
  studioPath,
} from "@/modules/universe/preferences";
import {
  universeId,
  universeInput,
  universeListQuery,
  universeUpdate,
} from "@/modules/universe/schemas";
import {
  adminCreateTemplateInput,
  adminUpdateTemplateInput,
  emptyTemplateSnapshot,
  emptyTemplateStats,
  saveTemplateInput,
  updateTemplateInput,
} from "@/modules/universe/template-contracts";

const UUID_1 = "11111111-1111-4111-8111-111111111111";

describe("universe preferences, schemas, and template contracts", () => {
  it("enforces project preference invariants and builds studioPath routes", () => {
    expect(projectFolderInput.safeParse({ name: "  " }).success).toBe(false);
    expect(projectPreferenceInput.safeParse({}).success).toBe(false);
    expect(projectPreferenceInput.safeParse({ lastMode: "edit" }).success).toBe(false);
    expect(projectPreferenceInput.safeParse({ playheadMs: 100 }).success).toBe(false);
    expect(projectPreferenceInput.safeParse({ lastMode: "edit", lastStoryId: UUID_1, playheadMs: 100 }).success).toBe(true);
    expect(projectPreferenceInput.safeParse({ favorite: true }).success).toBe(true);

    expect(studioPath("/en/p/1", "overview")).toBe("/en/p/1");
    expect(studioPath("/en/p/1", "characters")).toBe("/en/p/1/characters");
    expect(studioPath("/en/p/1", "edit")).toBe("/en/p/1/stories");
    expect(studioPath("/en/p/1", "storyboard", "st1")).toBe("/en/p/1/stories/st1");
    expect(studioPath("/en/p/1", "script", "st1")).toBe("/en/p/1/stories/st1?mode=script");
    expect(studioPath("/en/p/1", "edit", "st1")).toBe("/en/p/1/stories/st1/sequencer");
    expect(studioPath("/en/p/1", "audio", "st1")).toBe("/en/p/1/stories/st1/sequencer?mode=audio");
  });

  it("canonicalizes projectLanguage and rejects invalid universe payloads", () => {
    const parsed = universeInput.parse({ name: "Nusantara", projectLanguage: "ID-id" });
    expect(parsed.projectLanguage).toBe("id-ID");
    expect(parsed.template).toBe("blank");

    expect(universeInput.safeParse({ name: "Test", projectLanguage: "not_a_locale!!" }).success).toBe(false);
    expect(universeInput.safeParse({ name: "Test", projectLanguage: "en", ownerId: UUID_1 }).success).toBe(false);
    expect(universeUpdate.safeParse({ revision: 1 }).success).toBe(false);
    expect(universeUpdate.safeParse({ revision: 1, name: "New" }).success).toBe(true);
    expect(universeId.safeParse("not-a-uuid").success).toBe(false);
    expect(universeListQuery.safeParse({ limit: "101" }).success).toBe(false);
  });

  it("validates personal and admin template contracts strictly", () => {
    expect(emptyTemplateSnapshot().schemaVersion).toBe(1);
    expect(emptyTemplateStats().totalBytes).toBe(0);

    expect(saveTemplateInput.safeParse({ universeId: UUID_1, name: "Starter" }).success).toBe(true);
    expect(saveTemplateInput.safeParse({ universeId: UUID_1, name: "Starter", scope: "global" }).success).toBe(false);
    expect(updateTemplateInput.safeParse({ revision: 1 }).success).toBe(false);
    expect(updateTemplateInput.safeParse({ revision: 1, category: "series" }).success).toBe(true);

    expect(adminCreateTemplateInput.safeParse({ source: "custom", name: "My Pack", projectLanguage: "en-us" }).success).toBe(true);
    expect(adminCreateTemplateInput.safeParse({ source: "universe", name: "From Universe" }).success).toBe(false);
    expect(adminUpdateTemplateInput.safeParse({ revision: 1 }).success).toBe(false);
    expect(adminUpdateTemplateInput.safeParse({ revision: 1, published: false }).success).toBe(true);
  });
});
