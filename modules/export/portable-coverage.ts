import { z } from "zod";

export const portableOmission = z.object({
  assetId: z.string().min(1),
  title: z.string(),
  reason: z.enum(["missing", "limit", "selection"]),
  references: z.array(z.string()),
});
export type PortableOmission = z.infer<typeof portableOmission>;

const singleAssetFields = new Set([
  "assetId", "imageId", "referenceId", "pictureId", "videoId", "audioId", "coverAssetId",
  "tailFrameAssetId", "endFrameAssetId", "sampleAssetId", "parentAssetId",
  "masterStyleAssetId", "previewPictureId", "previewVideoId", "videoIdAssetId",
  "masterSheetAssetId", "endAnchorAssetId", "startAnchorAssetId",
]);
const arrayAssetFields = new Set(["takeIds", "referenceImageIds", "videoReferenceIds"]);

/** Collect the reference locations in the portable creative data, including timeline clips. */
export function portableAssetReferences(project: unknown) {
  const references = new Map<string, string[]>();
  function add(id: unknown, path: string) {
    if (typeof id !== "string" || !id) return;
    const paths = references.get(id) ?? [];
    paths.push(path);
    references.set(id, paths);
  }
  function visit(value: unknown, path: string) {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`));
    } else if (value && typeof value === "object") {
      const row = value as Record<string, unknown>;
      const label = typeof row.title === "string" ? row.title : typeof row.name === "string" ? row.name
        : typeof row.trackId === "string" && typeof row.startMs === "number" ? `${row.trackId} @ ${row.startMs} ms` : "";
      const namedPath = label ? `${path} (${label})` : path;
      for (const [field, item] of Object.entries(row)) {
        const childPath = `${namedPath}.${field}`;
        if (singleAssetFields.has(field)) add(item, childPath);
        else if (arrayAssetFields.has(field) && Array.isArray(item)) item.forEach((id) => add(id, childPath));
        else visit(item, childPath);
      }
    }
  }
  visit(project, "project");
  return references;
}
