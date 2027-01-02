import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

describe("FFmpeg / FFprobe protocol_whitelist hardening (IT2-02)", () => {
  it("guards all user/provider media inputs with -protocol_whitelist file,pipe", () => {
    const moderation = read("modules/generation/moderation.ts");
    expect(moderation).toContain('run("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe"');
    expect(moderation).toContain('run("ffmpeg", ["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe"');

    const captionTask = read("modules/generation/caption-task.ts");
    expect(captionTask).toContain('execFile("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe"');
    expect(captionTask).toContain('...chunks.flatMap((path) => ["-protocol_whitelist", "file,pipe", "-i", path])');

    const frameExtractor = read("modules/generation/frame-extractor.ts");
    expect(frameExtractor).toContain('"-protocol_whitelist",\n        "file,pipe"');

    const seamlessLoop = read("modules/timeline/seamless-loop-core.ts");
    expect(seamlessLoop).toContain('"-protocol_whitelist",\n      "file,pipe"');

    const videoQuality = read("modules/story/video-quality.ts");
    expect(videoQuality).toContain('["-v", "error", "-protocol_whitelist", "file,pipe", "-select_streams", "a"');

    const nleExport = read("modules/export/nle-export.ts");
    expect(nleExport).toContain('args.push("-protocol_whitelist", "file,pipe", "-ss", seconds(clip.sourceMs), "-t", seconds(sourceSpanMs(clip)), "-i", src.path)');

    const mockMedia = read("modules/generation/mock-media.ts");
    expect(mockMedia).toContain('"-protocol_whitelist", "file,pipe", "-loop", "1", "-framerate", "24", "-i", referencePath');
    expect(mockMedia).toContain('"-protocol_whitelist", "file,pipe", "-i", videoPath');
    expect(mockMedia).toContain('"-protocol_whitelist", "file,pipe", "-i", audioPath');
  });
});
