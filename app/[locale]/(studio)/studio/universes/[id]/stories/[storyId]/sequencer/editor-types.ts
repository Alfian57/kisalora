import type { PlanLimits } from "@/modules/plans/catalog";
import type { EditorScene, Media } from "@/modules/timeline/assembly";
import type { Timeline } from "@/modules/timeline/contracts";
import type { Clip, Composition, Track } from "@/modules/timeline/composition";
import type { EditorEpisodeSummary } from "@/modules/timeline/episodes";

export type EditorProps = {
  projectId: string; storyId: string; storyTitle: string; storyLanguage?: string; actorId: string; path: string;
  episodes: EditorEpisodeSummary[];
  initial: Timeline; items: Media[]; poolIds: string[]; nextCursor: string | null;
  mediaPage: number; mediaTotalPages: number; mediaTotal: number; mediaLimit: number;
  scenes: EditorScene[];
  canEdit: boolean; owner: boolean; archived: boolean;
  limits: {
    sequencer: boolean;
    maxRenderSeconds: number | null;
    maxRenderHeight: number;
    renders: number | null;
    versions: number;
    stories: number;
    renderWatermark: boolean;
    aiAutoCaption: boolean;
  };
  planCode: string;
  aiLimits: PlanLimits;
  aiProvider: "mock" | "live";
  restrictedMediaAllowed: boolean;
  audioIsolationAllowed?: boolean;
  promptExpandAvailable?: boolean;
  resume: { playheadMs: number; selectedClipId: string | null };
  mode: "edit" | "export" | "audio";
};
export type EditorData = {
  data: Composition; media: Map<string, Media>; canEdit: boolean;
  change: (next: Composition, group?: string) => boolean;
  patch: (clip: Clip, values: Partial<Clip>, group?: string) => void;
  patchTrack: (track: Track, values: Partial<Track>, group?: string) => void;
};

export type Command =
  | "split"
  | "trimLeft"
  | "trimRight"
  | "copy"
  | "cut"
  | "paste"
  | "duplicate"
  | "delete"
  | "ripple"
  | "moveBefore"
  | "moveAfter"
  | "selectAll"
  | "clearSelection"
  | "resetTransform"
  | "extractAudio"
  | "freezeFrame"
  | "reverse"
  | "group"
  | "ungroup"
  | "toggleDisable"
  | "addMarker"
  | "prevMarker"
  | "nextMarker"
  | "setLoopIn"
  | "setLoopOut"
  | "clearLoop"
  | "razorMode"
  | "selectMode"
  | "shuttleBack"
  | "shuttleStop"
  | "shuttleForward"
  | "zoomIn"
  | "zoomOut"
  | "fit";
export type DialogKind = "export" | "history" | "checkpoints" | "shortcuts" | "build" | "delete" | "ripple" | null;
export const contentUrl = (id: string) => `/api/v1/assets/${id}/content`;
