import { inflateRawSync } from "node:zlib";

export type ZipEntry = {
  path: string;
  compressedSize: number;
  uncompressedSize: number;
  compressionMethod: number;
  data: Buffer;
};

export type ZipReadLimits = {
  maxEntries?: number;
  maxTotalUncompressedBytes?: number;
  maxEntryBytes?: number;
  maxCompressionRatio?: number;
};

export const PORTABLE_MAX_ENTRIES = 200;
const DEFAULT_MAX_TOTAL_BYTES = 500_000_000; // 500 MB
const DEFAULT_MAX_ENTRY_BYTES = 150_000_000; // 150 MB
const DEFAULT_MAX_RATIO = 100;

const EOCD_SIG = 0x06054b50;
const CENTRAL_DIR_SIG = 0x02014b50;
const LOCAL_FILE_SIG = 0x04034b50;

export function sanitizeZipEntryPath(rawPath: string): string {
  if (!rawPath || rawPath.includes("\0")) {
    throw new Error("ZIP entry contains an invalid null or empty path.");
  }
  const normalized = rawPath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error("ZIP entry path must be relative.");
  }
  const segments = normalized.split("/").filter((part) => part.length > 0);
  if (segments.length === 0) {
    throw new Error("ZIP entry path is empty.");
  }
  for (const segment of segments) {
    if (segment === "." || segment === "..") {
      throw new Error("ZIP entry path attempts directory traversal.");
    }
    if (/[\x00-\x1f\x7f]/.test(segment)) {
      throw new Error("ZIP entry path contains control characters.");
    }
  }
  return segments.join("/");
}

function findEndOfCentralDirectory(buffer: Buffer): number {
  const minOffset = Math.max(0, buffer.length - 65_557);
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD_SIG) {
      const commentLength = buffer.readUInt16LE(i + 20);
      if (i + 22 + commentLength === buffer.length) {
        return i;
      }
    }
  }
  throw new Error("Invalid ZIP archive: End of Central Directory not found.");
}

export function readZipArchive(buffer: Buffer, limits?: ZipReadLimits): Map<string, ZipEntry> {
  if (buffer.length < 22) {
    throw new Error("Invalid ZIP archive: file is too small.");
  }
  const maxEntries = limits?.maxEntries ?? PORTABLE_MAX_ENTRIES;
  const maxTotalBytes = limits?.maxTotalUncompressedBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const maxEntryBytes = limits?.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES;
  const maxRatio = limits?.maxCompressionRatio ?? DEFAULT_MAX_RATIO;

  const eocdOffset = findEndOfCentralDirectory(buffer);
  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buffer.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (entryCount === 0xffff || centralDirOffset === 0xffffffff || centralDirSize === 0xffffffff) {
    throw new Error("ZIP64 archives are not supported for project import.");
  }
  if (entryCount > maxEntries) {
    throw new Error(`ZIP archive exceeds maximum entry limit (${maxEntries}).`);
  }
  if (centralDirOffset + centralDirSize > eocdOffset) {
    throw new Error("Invalid ZIP archive: central directory bounds exceed file size.");
  }

  const entries = new Map<string, ZipEntry>();
  let cursor = centralDirOffset;
  let totalUncompressed = 0;
  let actualTotalUncompressed = 0;

  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > centralDirOffset + centralDirSize) {
      throw new Error("Invalid ZIP archive: truncated central directory entry.");
    }
    if (buffer.readUInt32LE(cursor) !== CENTRAL_DIR_SIG) {
      throw new Error("Invalid ZIP archive: bad central directory signature.");
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    if ((flags & 0x01) !== 0) {
      throw new Error("Encrypted ZIP entries are not supported.");
    }
    const compressionMethod = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const fileNameStart = cursor + 46;
    const fileNameEnd = fileNameStart + fileNameLen;
    if (fileNameEnd + extraLen + commentLen > centralDirOffset + centralDirSize) {
      throw new Error("Invalid ZIP archive: central directory entry overflows.");
    }
    const rawName = buffer.subarray(fileNameStart, fileNameEnd).toString("utf8");
    cursor = fileNameEnd + extraLen + commentLen;

    // Skip explicit directory entries
    if (rawName.endsWith("/")) {
      continue;
    }

    const safePath = sanitizeZipEntryPath(rawName);
    if (entries.has(safePath)) {
      throw new Error(`ZIP archive contains duplicate entry: ${safePath}`);
    }
    if (uncompressedSize > maxEntryBytes) {
      throw new Error(`ZIP entry ${safePath} exceeds single-file size limit.`);
    }
    if (compressionMethod === 8 && compressedSize > 0 && uncompressedSize === 0) {
      throw new Error(`ZIP entry ${safePath} declared zero uncompressed size for compressed data.`);
    }
    if (compressionMethod === 8 && compressedSize === 0 && uncompressedSize > 0) {
      throw new Error(`ZIP entry ${safePath} declared zero compressed size for deflated data.`);
    }
    if (uncompressedSize > 64_000 && compressedSize > 0 && uncompressedSize / compressedSize > maxRatio) {
      throw new Error(`ZIP entry ${safePath} exceeded safe compression ratio (zip-bomb guard).`);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxTotalBytes) {
      throw new Error("ZIP archive exceeds maximum total uncompressed size limit.");
    }

    if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== LOCAL_FILE_SIG) {
      throw new Error(`Invalid ZIP local file header for ${safePath}.`);
    }
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw new Error(`ZIP entry ${safePath} data extends past archive bounds.`);
    }

    const compressedSlice = buffer.subarray(dataStart, dataEnd);
    let data: Buffer;
    const remainingBudget = Math.min(maxEntryBytes, Math.max(0, maxTotalBytes - actualTotalUncompressed));
    if (compressionMethod === 0) {
      if (compressedSlice.length > remainingBudget) {
        throw new Error(`ZIP entry ${safePath} exceeds remaining total archive budget.`);
      }
      data = Buffer.from(compressedSlice);
    } else if (compressionMethod === 8) {
      data = inflateRawSync(compressedSlice, { maxOutputLength: remainingBudget });
    } else {
      throw new Error(`Unsupported ZIP compression method (${compressionMethod}) for ${safePath}.`);
    }

    if (data.length > maxEntryBytes) {
      throw new Error(`ZIP entry ${safePath} decompressed size exceeded limit.`);
    }
    if (data.length !== uncompressedSize) {
      throw new Error(`ZIP entry ${safePath} decompressed size did not match header.`);
    }
    if (data.length > 64_000 && compressedSize > 0 && data.length / compressedSize > maxRatio) {
      throw new Error(`ZIP entry ${safePath} exceeded post-inflation compression ratio (zip-bomb guard).`);
    }
    actualTotalUncompressed += data.length;
    if (actualTotalUncompressed > maxTotalBytes) {
      throw new Error("ZIP archive actual uncompressed size exceeded limit.");
    }

    entries.set(safePath, {
      path: safePath,
      compressedSize,
      uncompressedSize: data.length,
      compressionMethod,
      data,
    });
  }

  return entries;
}
