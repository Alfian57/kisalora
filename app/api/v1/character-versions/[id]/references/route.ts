import { z } from "zod";
import { referenceSlots } from "@/db/schema";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { setCharacterReferenceSlot } from "@/modules/story/references";

const inputSchema = z.strictObject({ slot: z.enum(referenceSlots), assetId: z.uuid().nullable() });

export function POST(request: Request, context: RouteContext<"/api/v1/character-versions/[id]/references">) {
  return accountMutation(request, async (ownerId) => {
    const { slot, assetId } = inputSchema.parse(await readJson(request));
    return setCharacterReferenceSlot(ownerId, z.uuid().parse((await context.params).id), slot, assetId);
  });
}
