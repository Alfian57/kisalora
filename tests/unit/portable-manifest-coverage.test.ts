import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { portableAssetReferences } from "@/modules/export/portable-coverage";
import { portableManifestSchema } from "@/modules/export/portable-manifest";
import { readZipArchive, sanitizeZipEntryPath } from "@/modules/export/zip-reader";

function buildZip(entries: Array<{ name: string; data: Buffer; method?: 0 | 8; declaredUncompressedSize?: number }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const method = entry.method ?? 0;
    const nameBuf = Buffer.from(entry.name, "utf8");
    const payload = method === 8 ? deflateRawSync(entry.data) : entry.data;
    const uncompressedSize = entry.declaredUncompressedSize ?? entry.data.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(uncompressedSize, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(uncompressedSize, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

describe("portable manifest, coverage & zip-reader guards (TEST-P1-11)", () => {
  it("accepts schemaVersion 2, rejects legacy v1, and enforces BUG-040 bounds", () => {
    const valid = portableManifestSchema.safeParse({
      schemaVersion: 2,
      complete: true,
      project: { universe: { name: "Test World" } },
      assets: [],
    });
    expect(valid.success).toBe(true);

    // BUG-026: v1 must be rejected
    expect(portableManifestSchema.safeParse({
      schemaVersion: 1,
      complete: true,
      project: { universe: { name: "Old World" } },
      assets: [],
    }).success).toBe(false);

    // BUG-040: oversized string & array caps rejected
    expect(portableManifestSchema.safeParse({
      schemaVersion: 2,
      complete: true,
      project: {
        universe: { name: "Bounded World" },
        relationships: Array.from({ length: 501 }, () => ({})),
      },
      assets: [],
    }).success).toBe(false);

    expect(portableManifestSchema.safeParse({
      schemaVersion: 2,
      complete: true,
      project: { universe: { name: "Bounded World" } },
      assets: [{ id: "a1", type: "image", path: "assets/a1.png", originPrompt: "x".repeat(4001) }],
    }).success).toBe(false);
  });

  it("deep-walks all creative asset reference fields including BUG-045 additions", () => {
    const refs = portableAssetReferences({
      universe: { coverAssetId: "cover-1", creativeConfig: { masterStyleAssetId: "style-1" } },
      characters: [{ versions: [{ profile: { videoIdAssetId: "vid-id-1", referenceImageIds: ["ref-1"] } }] }],
      stories: [{
        title: "Ep 1",
        scenes: [{
          title: "S1",
          shots: [{
            title: "Sh1",
            production: {
              pictureId: "pic-1",
              previewPictureId: "prev-pic-1",
              previewVideoId: "prev-vid-1",
              videoReferenceIds: ["vref-1", "vref-2"],
              takeIds: ["take-1"],
            },
          }],
        }],
        timeline: { composition: { clips: [{ trackId: "V1", startMs: 0, assetId: "clip-asset-1" }] } },
      }],
    });

    for (const id of [
      "cover-1", "style-1", "vid-id-1", "ref-1",
      "pic-1", "prev-pic-1", "prev-vid-1", "vref-1", "vref-2", "take-1", "clip-asset-1",
    ]) {
      expect(refs.has(id), `expected ${id}`).toBe(true);
    }
  });

  it("sanitizes ZIP paths and enforces entry, size, and compression-ratio bomb guards", () => {
    expect(sanitizeZipEntryPath("assets\\hero.png")).toBe("assets/hero.png");
    expect(() => sanitizeZipEntryPath("../evil.txt")).toThrow();
    expect(() => sanitizeZipEntryPath("/etc/passwd")).toThrow();
    expect(() => sanitizeZipEntryPath("C:\\windows\\system32")).toThrow();
    expect(() => sanitizeZipEntryPath("dir\0file")).toThrow();

    const good = buildZip([{ name: "manifest.json", data: Buffer.from("{}"), method: 8 }]);
    const read = readZipArchive(good, { maxTotalUncompressedBytes: 1024, maxEntryBytes: 1024, maxEntries: 5 });
    expect(read.get("manifest.json")?.data.toString("utf8")).toBe("{}");

    // Total uncompressed budget guard
    expect(() => readZipArchive(buildZip([
      { name: "a.bin", data: Buffer.alloc(600, 1) },
      { name: "b.bin", data: Buffer.alloc(600, 2) },
    ]), { maxTotalUncompressedBytes: 1000 })).toThrow();

    // Zip bomb compression ratio guard (>100x on >64KB entry)
    const bomb = buildZip([{ name: "bomb.bin", data: Buffer.alloc(100_000, 0), method: 8 }]);
    expect(() => readZipArchive(bomb, { maxTotalUncompressedBytes: 200_000, maxEntryBytes: 200_000, maxCompressionRatio: 50 })).toThrow();
  });
});
