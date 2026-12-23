import { z } from "zod";

export const studioModes = [
  "overview", "ai", "characters", "relationships", "places", "world", "assets", "stories",
  "script", "storyboard", "edit", "audio", "export",
] as const;
export type StudioMode = typeof studioModes[number];

export const projectFolderInput = z.strictObject({
  name: z.string().trim().min(1).max(80),
});

export const projectPreferenceInput = z.strictObject({
  favorite: z.boolean().optional(),
  folderId: z.uuid().nullable().optional(),
  lastStoryId: z.uuid().nullable().optional(),
  lastMode: z.enum(studioModes).optional(),
  playheadMs: z.number().int().min(0).max(14_400_000).optional(),
  selectedClipId: z.uuid().nullable().optional(),
}).refine((value) => Object.keys(value).length > 0
  && (value.lastStoryId || (value.playheadMs === undefined && value.selectedClipId === undefined
    && !["edit", "audio", "export", "storyboard", "script"].includes(value.lastMode ?? ""))));

export type ProjectPreferenceInput = z.infer<typeof projectPreferenceInput>;

export function studioPath(projectPath: string, mode: StudioMode, storyId?: string | null) {
  if (mode === "overview") return projectPath;
  if (mode === "ai" || mode === "characters" || mode === "relationships" || mode === "places" || mode === "world" || mode === "assets" || mode === "stories") {
    return `${projectPath}/${mode}`;
  }
  const storiesPath = `${projectPath}/stories`;
  if (!storyId) return storiesPath;
  const story = `${storiesPath}/${storyId}`;
  if (mode === "storyboard") return story;
  if (mode === "script") return `${story}?mode=script`;
  return `${story}/sequencer${mode === "edit" ? "" : `?mode=${mode}`}`;
}
