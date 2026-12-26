import { ApiError } from "@/lib/api-error";
import { accountMutation } from "@/lib/auth/api";
import { getImportPortableMaxBytes } from "@/lib/config";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { importPortableProjectZip } from "@/modules/export/import-portable";

export function POST(request: Request) {
  return accountMutation(
    request,
    async (ownerId) => {
      await enforceDbRateLimit({
        key: `import-portable:${ownerId}`,
        max: 5,
        windowSeconds: 900,
      });

      const maxZipBytes = getImportPortableMaxBytes();
      const maxUploadHeaderBytes = Math.min(255_000_000, maxZipBytes + 2_000_000);
      const contentLength = Number(request.headers.get("content-length"));
      if (Number.isFinite(contentLength) && contentLength > maxUploadHeaderBytes) {
        throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
      }

      const contentType = request.headers.get("content-type") ?? "";
      let zipBuffer: Buffer;
      let nameOverride: string | undefined;

      if (contentType.includes("multipart/form-data")) {
        const form = await request.formData();
        const file = form.get("file");
        const rawName = form.get("name");
        if (!(file instanceof File)) {
          throw new ApiError(400, "MISSING_FILE", "errors.validation");
        }
        if (file.size > maxZipBytes) {
          throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
        }
        if (typeof rawName === "string" && rawName.trim()) {
          nameOverride = rawName.trim().slice(0, 120);
        }
        zipBuffer = Buffer.from(await file.arrayBuffer());
      } else {
        zipBuffer = Buffer.from(await request.arrayBuffer());
      }

      return importPortableProjectZip(ownerId, zipBuffer, { nameOverride });
    },
    201,
  );
}
