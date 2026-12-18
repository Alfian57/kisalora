import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { profileInput, readPortfolioWorkspace, savePortfolioProfile } from "@/modules/portfolio/service";

export function GET() {
  return apiResponse(async () => {
    const { id } = await requireApiAccount();
    return readPortfolioWorkspace(id);
  });
}

export function PATCH(request: Request) {
  return accountMutation(request, async (ownerId) =>
    savePortfolioProfile(ownerId, profileInput.parse(await readJson(request))),
  );
}
