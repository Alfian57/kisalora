import { ApiError } from "@/lib/api-error";
import { accountMutation } from "@/lib/auth/api";
import { getImportPortableMaxBytes } from "@/lib/config";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { importPortableProjectZip, previewPortableImport } from "@/modules/export/import-portable";

export function POST(request: Request) {
  return accountMutation(
    request,
    async (ownerId) => {
      const previewRequested = new URL(request.url).searchParams.get("preview") === "true";
      await enforceDbRateLimit({
        key: `import-portable${previewRequested ? "-preview" : ""}:${ownerId}`,
        max: previewRequested ? 10 : 5,
        windowSeconds: 900,
      });

      const maxZipBytes = getImportPortableMaxBytes();
      const maxUploadHeaderBytes = maxZipBytes + 2_000_000;
      const contentLength = Number(request.headers.get("content-length"));
      if (Number.isFinite(contentLength) && contentLength > maxUploadHeaderBytes) {
        throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
      }

      const contentType = request.headers.get("content-type") ?? "";
      let zipBuffer: Buffer;
      let nameOverride: string | undefined;
      let preview = previewRequested;
      let acknowledgedArchiveKey: string | undefined;

      if (contentType.includes("multipart/form-data")) {
        const form = await request.formData();
        const file = form.get("file");
        const rawName = form.get("name");
        preview = previewRequested || form.get("preview") === "true";
        const rawKey = form.get("acknowledgedArchiveKey");
        if (typeof rawKey === "string") acknowledgedArchiveKey = rawKey;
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
        if (!request.body) {
          throw new ApiError(400, "MISSING_FILE", "errors.validation");
        }
        const reader = request.body.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            received += value.byteLength;
            if (received > maxZipBytes) {
              await reader.cancel().catch(() => undefined);
              throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
            }
            chunks.push(value);
          }
        } finally {
          reader.releaseLock();
        }
        zipBuffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      }

      if (preview) return previewPortableImport(zipBuffer);
      return importPortableProjectZip(ownerId, zipBuffer, { nameOverride, acknowledgedArchiveKey });
    },
    201,
  );
}
