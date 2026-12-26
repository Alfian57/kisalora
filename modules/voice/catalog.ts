export type CuratedVoicePreset = {
  code: string;
  providerVoiceId: string;
  name: string;
  tone: string;
  languages: readonly ("en" | "id")[];
  baseHz: number;
};

export const curatedVoiceCatalog: readonly CuratedVoicePreset[] = [
  { code: "rachel", providerVoiceId: "Rachel", name: "Rachel", tone: "Warm narrator", languages: ["en", "id"], baseHz: 260 },
  { code: "adam", providerVoiceId: "Adam", name: "Adam", tone: "Documentary baritone", languages: ["en", "id"], baseHz: 165 },
  { code: "antoni", providerVoiceId: "Antoni", name: "Antoni", tone: "Expressive lead", languages: ["en", "id"], baseHz: 200 },
  { code: "arnold", providerVoiceId: "Arnold", name: "Arnold", tone: "Authoritative elder", languages: ["en", "id"], baseHz: 140 },
  { code: "bella", providerVoiceId: "Bella", name: "Bella", tone: "Bright protagonist", languages: ["en", "id"], baseHz: 310 },
  { code: "charlotte", providerVoiceId: "Charlotte", name: "Charlotte", tone: "Calm strategist", languages: ["en", "id"], baseHz: 240 },
  { code: "clyde", providerVoiceId: "Clyde", name: "Clyde", tone: "Gravelly veteran", languages: ["en", "id"], baseHz: 150 },
  { code: "domi", providerVoiceId: "Domi", name: "Domi", tone: "Energetic sidekick", languages: ["en", "id"], baseHz: 330 },
  { code: "elli", providerVoiceId: "Elli", name: "Elli", tone: "Gentle youth", languages: ["en", "id"], baseHz: 350 },
  { code: "josh", providerVoiceId: "Josh", name: "Josh", tone: "Dynamic storyteller", languages: ["en", "id"], baseHz: 185 },
  { code: "sam", providerVoiceId: "Sam", name: "Sam", tone: "Conversational guide", languages: ["en", "id"], baseHz: 220 },
] as const;

const presetMap = new Map<string, CuratedVoicePreset>(
  curatedVoiceCatalog.map((preset) => [preset.code, preset]),
);

export function findCuratedVoice(codeOrProviderId: string): CuratedVoicePreset | null {
  const normalized = codeOrProviderId.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (presetMap.has(normalized)) return presetMap.get(normalized)!;
  return (
    curatedVoiceCatalog.find((p) => p.providerVoiceId.toLowerCase() === normalized) ?? null
  );
}

/**
 * Generates a deterministic, zero-credit 1.1s preview WAV sample purely in memory
 * so creators can audition voice timbre & cadence without spending AI credits.
 */
export function synthesizeVoiceSampleWav(voiceCode: string): Buffer {
  const preset = findCuratedVoice(voiceCode) ?? curatedVoiceCatalog[0];
  const sampleRate = 22_050;
  const durationSec = 1.1;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataBytes = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataBytes);

  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(dataBytes, 40);

  const notes = [preset.baseHz, preset.baseHz * 1.1892, preset.baseHz * 1.3348];
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const noteIdx = Math.min(notes.length - 1, Math.floor((t / durationSec) * notes.length));
    const localT = (t - (noteIdx * durationSec) / notes.length) / (durationSec / notes.length);
    const freq = notes[noteIdx] ?? preset.baseHz;
    const envelope = Math.sin(Math.min(1, Math.max(0, localT)) * Math.PI);
    const wave =
      0.55 * Math.sin(2 * Math.PI * freq * t)
      + 0.25 * Math.sin(2 * Math.PI * freq * 2 * t)
      + 0.1 * Math.sin(2 * Math.PI * freq * 3 * t);
    const sample = Math.max(-1, Math.min(1, wave * envelope * 0.28));
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  return buffer;
}
