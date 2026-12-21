import { z } from "zod";
import { adminMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { mapDodoPlanProduct, planProductInput } from "@/modules/admin/plans";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminMutation(request, async (adminId) => {
    const planId = z.uuid().parse((await params).id);
    return mapDodoPlanProduct(adminId, planId, planProductInput.parse(await readJson(request)));
  });
}
