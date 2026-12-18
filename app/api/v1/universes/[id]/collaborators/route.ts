import { hasLocale } from "next-intl";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { routing } from "@/i18n/routing";
import { createInvitation, listCollaborators } from "@/modules/universe/collaboration";
import { universeId } from "@/modules/universe/schemas";

export function GET(request: Request, context: RouteContext<"/api/v1/universes/[id]/collaborators">) {
  return apiResponse(async () => {
    const { id: ownerId } = await requireApiAccount();
    return listCollaborators(ownerId, universeId.parse((await context.params).id));
  });
}

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/collaborators">) {
  return accountMutation(request, async (ownerId) => {
    const localeHeader = request.headers.get("x-kisalora-locale");
    const locale = hasLocale(routing.locales, localeHeader) ? localeHeader : routing.defaultLocale;
    return createInvitation(ownerId, universeId.parse((await context.params).id), await readJson(request), locale);
  }, 201);
}
