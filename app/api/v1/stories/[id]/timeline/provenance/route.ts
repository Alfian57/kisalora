import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { readTimelineProvenanceReport } from "@/modules/render/provenance-report";
import { universeId } from "@/modules/universe/schemas";

export function GET(
  _request: Request,
  context: RouteContext<"/api/v1/stories/[id]/timeline/provenance">,
) {
  return apiResponse(async () => {
    const { id: actorId } = await requireApiAccount();
    const storyId = universeId.parse((await context.params).id);
    return readTimelineProvenanceReport(actorId, storyId);
  });
}
