import { z } from "zod";
import { ApiError } from "@/lib/api-error";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { findCuratedVoice, synthesizeVoiceSampleWav } from "@/modules/voice/catalog";

const voiceCodeSchema = z.string().trim().regex(/^[a-z0-9_-]{1,40}$/i);

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ voiceCode: string }> },
) {
  try {
    await requireApiAccount();
    const voiceCode = voiceCodeSchema.parse((await params).voiceCode);
    const preset = findCuratedVoice(voiceCode);
    if (!preset) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    const wav = synthesizeVoiceSampleWav(preset.code);
    return new Response(new Uint8Array(wav), {
      status: 200,
      headers: {
        "content-type": "audio/wav",
        "content-length": String(wav.byteLength),
        "cache-control": "private, max-age=86400",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    return apiResponse(() => {
      throw error;
    });
  }
}
