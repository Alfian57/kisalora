import type { EditorScene, Media } from "@/modules/timeline/assembly";
import type { Timeline } from "@/modules/timeline/contracts";
import type { Clip, Composition, Track } from "@/modules/timeline/composition";

export type EditorProps = {
  projectId: string; storyId: string; storyTitle: string; actorId: string; path: string;
  initial: Timeline; items: Media[]; poolIds: string[]; nextCursor: string | null; scenes: EditorScene[];
  canEdit: boolean; owner: boolean; archived: boolean;
  limits: { sequencer: boolean; maxRenderSeconds: number; maxRenderHeight: number; renders: number; versions: number };
  resume: { playheadMs: number; selectedClipId: string | null };
  mode: "edit" | "export" | "audio";
};
export type EditorData = {
  data: Composition; media: Map<string, Media>; canEdit: boolean;
  change: (next: Composition, group?: string) => boolean;
  patch: (clip: Clip, values: Partial<Clip>, group?: string) => void;
  patchTrack: (track: Track, values: Partial<Track>, group?: string) => void;
};

export type Command = "split" | "duplicate" | "delete" | "ripple" | "moveBefore" | "moveAfter";
export type DialogKind = "export" | "history" | "shortcuts" | "build" | "delete" | "ripple" | null;
export const contentUrl = (id: string) => `/api/v1/assets/${id}/content`;
