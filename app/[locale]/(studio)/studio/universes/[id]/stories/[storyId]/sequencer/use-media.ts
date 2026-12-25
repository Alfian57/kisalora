import { useCallback, useEffect, useMemo, useState } from "react";
import { z } from "zod";
import type { Composition } from "@/modules/timeline/composition";
import type { Media } from "@/modules/timeline/assembly";

const page = z.object({
  data: z.array(z.object({
    id: z.uuid(), type: z.enum(["audio", "video", "image"]), durationMs: z.number().nullable(),
    name: z.string(), mock: z.boolean(),
  })),
  meta: z.object({ nextCursor: z.uuid().nullable() }),
});

export async function mediaPage(storyId: string, params: URLSearchParams, signal?: AbortSignal) {
  const res = await fetch(`/api/v1/stories/${storyId}/timeline/media?${params}`, { signal, cache: "no-store" });
  if (!res.ok) throw new Error("Media unavailable");
  return page.parse(await res.json());
}

// A restored checkpoint or a recovered local draft can reference assets that
// were absent from both the initial timeline and the first page of the pool.
export function useMedia(storyId: string, initial: Media[], data: Composition) {
  const [loaded, setLoaded] = useState<Media[]>([]);
  const media = useMemo(() => new Map([...loaded, ...initial].map((item) => [item.id, item])), [initial, loaded]);
  const receive = useCallback((batch: Media[], prepend = false) => {
    if (!batch.length) return;
    setLoaded((previous) => [...new Map((prepend ? [...batch, ...previous] : [...previous, ...batch])
      .map((item) => [item.id, item])).values()]);
  }, []);
  const missing = useMemo(() => [...new Set(data.clips.flatMap((clip) => clip.assetId && !media.has(clip.assetId)
    ? [clip.assetId] : []))].sort().join(","), [data.clips, media]);
  useEffect(() => {
    if (!missing) return;
    const controller = new AbortController();
    async function resolve() {
      const ids = missing.split(",");
      const items: Media[] = [];
      for (let start = 0; start < ids.length; start += 48) {
        const params = new URLSearchParams();
        for (const id of ids.slice(start, start + 48)) params.append("id", id);
        const result = await mediaPage(storyId, params, controller.signal);
        items.push(...result.data);
      }
      if (!controller.signal.aborted) receive(items);
    }
    // Unavailable media is flagged on the monitor and in the inspector.
    void resolve().catch(() => undefined);
    return () => controller.abort();
  }, [storyId, missing, receive]);
  return { media, receive };
}
