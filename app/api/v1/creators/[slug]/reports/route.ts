import { accountMutation } from "@/lib/auth/api";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { reportInput, reportPortfolio } from "@/modules/portfolio/service";
import { readJson } from "@/lib/http";
import { z } from "zod";

const slugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(48);

export function POST(request: Request, context: RouteContext<"/api/v1/creators/[slug]/reports">) {
  return accountMutation(request, async (reporterId) => {
    await enforceDbRateLimit({
      key: `portfolio-report:${reporterId}`,
      max: 10,
      windowSeconds: 3600,
    });
    const slug = slugSchema.parse((await context.params).slug);
    return reportPortfolio(reporterId, slug, reportInput.parse(await readJson(request)));
  }, 201);
}
