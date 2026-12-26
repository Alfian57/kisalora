import { z } from "zod";
import { adminMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import {
  reconciliationJobResolutionInput,
  resolveReconciliationJob,
} from "@/modules/admin/operations";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminMutation(request, async (adminId) => {
    await enforceDbRateLimit({
      key: `admin-reconcile:${adminId}`,
      max: 30,
      windowSeconds: 60,
    });
    const jobId = z.uuid().parse((await params).id);
    return resolveReconciliationJob(
      adminId,
      jobId,
      reconciliationJobResolutionInput.parse(await readJson(request)),
    );
  });
}
