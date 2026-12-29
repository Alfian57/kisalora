import busboy from "busboy";
import { ApiError } from "@/lib/api-error";
import { accountMutation } from "@/lib/auth/api";
import { getImportPortableMaxBytes } from "@/lib/config";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { importPortableProjectZip, previewPortableImport } from "@/modules/export/import-portable";

async function readBoundedMultipart(
  request: Request,
  maxZipBytes: number,
): Promise<{
  zipBuffer: Buffer;
  nameOverride?: string;
  preview: boolean;
  acknowledgedArchiveKey?: string;
}> {
  if (!request.body) throw new ApiError(400, "MISSING_FILE", "errors.validation");
  const maxBodyBytes = maxZipBytes + 2_000_000;
  let parser: ReturnType<typeof busboy>;
  try {
    parser = busboy({
      headers: { "content-type": request.headers.get("content-type") ?? "" },
      limits: { files: 1, fields: 8, parts: 9, fileSize: maxZipBytes + 1, fieldSize: 2048 },
    });
  } catch {
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }

  let fileChunks: Buffer[] = [];
  let fileBytes = 0;
  let hasFile = false;
  let nameOverride: string | undefined;
  let preview = false;
  let acknowledgedArchiveKey: string | undefined;
  let problem: unknown;

  parser.on("file", (field, stream) => {
    if (field !== "file") {
      stream.resume();
      return;
    }
    hasFile = true;
    stream.on("limit", () => {
      problem ??= new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
    });
    stream.on("data", (chunk: Buffer) => {
      fileBytes += chunk.length;
      if (fileBytes > maxZipBytes) {
        problem ??= new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
        fileChunks = [];
        stream.destroy();
        return;
      }
      fileChunks.push(chunk);
    });
  });

  parser.on("field", (field, value) => {
    if (field === "name" && value.trim()) {
      nameOverride = value.trim().slice(0, 120);
    } else if (field === "preview" && value === "true") {
      preview = true;
    } else if (field === "acknowledgedArchiveKey") {
      acknowledgedArchiveKey = value;
    }
  });

  parser.on("filesLimit", () => {
    problem ??= new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  });
  parser.on("fieldsLimit", () => {
    problem ??= new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  });
  parser.on("partsLimit", () => {
    problem ??= new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  });

  const finished = new Promise<void>((resolve, reject) => {
    parser.on("close", resolve);
    parser.on("error", reject);
  });

  const reader = request.body.getReader();
  let totalRead = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      totalRead += value.byteLength;
      if (totalRead > maxBodyBytes) {
        problem ??= new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
        await reader.cancel().catch(() => undefined);
        break;
      }
      if (!parser.write(value)) {
        await new Promise<void>((resolve) => parser.once("drain", resolve));
      }
      if (problem) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
    parser.end();
    await finished.catch((error) => {
      problem ??= error;
    });
  } finally {
    reader.releaseLock();
  }

  if (problem) {
    if (problem instanceof ApiError) throw problem;
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }
  if (!hasFile) {
    throw new ApiError(400, "MISSING_FILE", "errors.validation");
  }
  return { zipBuffer: Buffer.concat(fileChunks), nameOverride, preview, acknowledgedArchiveKey };
}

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
        const parsed = await readBoundedMultipart(request, maxZipBytes);
        zipBuffer = parsed.zipBuffer;
        nameOverride = parsed.nameOverride;
        preview = previewRequested || parsed.preview;
        acknowledgedArchiveKey = parsed.acknowledgedArchiveKey;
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
