import { accountMutation } from "@/lib/auth/api";
import { commentInput, addPortfolioComment } from "@/modules/portfolio/service";
import { readJson } from "@/lib/http";
import { z } from "zod";

const slugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(48);

export function POST(request: Request, context: RouteContext<"/api/v1/creators/[slug]/comments">) {
  return accountMutation(request, async (authorId) => {
    const slug = slugSchema.parse((await context.params).slug);
    const { body } = commentInput.parse(await readJson(request));
    return addPortfolioComment(authorId, slug, body);
  }, 201);
}
