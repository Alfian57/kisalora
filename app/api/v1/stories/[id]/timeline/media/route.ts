import { z } from "zod";
import { requireApiAccount } from "@/lib/auth/session";
import { apiListResponse } from "@/lib/http";
import { listMedia } from "@/modules/timeline/media";

const query = z.object({
  cursor: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  q: z.string().trim().max(120).optional(),
  type: z.enum(["image", "video", "audio"]).optional(),
  ids: z.array(z.uuid()).max(48),
});

export function GET(request: Request, context: RouteContext<"/api/v1/stories/[id]/timeline/media">) {
  return apiListResponse(async () => {
    const actor = await requireApiAccount();
    const storyId = z.uuid().parse((await context.params).id);
    const params = new URL(request.url).searchParams;
    const { cursor, ...filter } = query.parse({ ...Object.fromEntries(params), ids: params.getAll("id") });
    return listMedia(actor.id, storyId, cursor, filter);
  });
}
