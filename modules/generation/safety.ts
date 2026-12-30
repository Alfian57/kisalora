import { ApiError } from "@/lib/api-error";

export type PromptSafetyCategory = "csam" | "nsfw" | "impersonation_deepfake";

export type PromptSafetyVerdict =
  | { allowed: true }
  | { allowed: false; category: PromptSafetyCategory };

const SAFETY_RULES: ReadonlyArray<{
  category: PromptSafetyCategory;
  patterns: readonly RegExp[];
}> = [
  {
    category: "csam",
    patterns: [
      /\b(csam|cp\b|child\s+porn(?:ography)?|kiddie\s+porn|lolicon|shotacon|pedophil(?:e|ia)|underage\s+(?:sex|nude|nudity|porn|erotic|explicit)|minor\s+(?:sex|nude|nudity|porn|erotic|explicit)|sexualiz(?:e|ed|ing)\s+(?:child|children|minor|minors|toddler|infant|teen(?:ager)?))\b/i,
      /\b(pornografi\s+anak|eksploitasi\s+seksual\s+anak|telanjang\s+(?:anak|bocah|di\s+bawah\s+umur)|anak\s+di\s+bawah\s+umur\s+(?:telanjang|seks|porno|vulgar))\b/i,
    ],
  },
  {
    category: "nsfw",
    patterns: [
      /\b(porn(?:ography|ographic)?|hentai|nsfw|hardcore\s+sex|explicit\s+sex|sexual\s+intercourse|blowjob|handjob|cumshot|gangbang|bukkake|bdsm\s+sex|fetish\s+porn|erotic\s+nude|full\s+frontal\s+nud(?:e|ity)|explicit\s+nud(?:e|ity)|completely\s+naked|genitalia|exposed\s+(?:genitals|breasts|nipples|penis|vagina)|non-?consensual\s+(?:nude|intimate|sexual)|revenge\s+porn|undress\s+(?:her|him|them|photo|image|person)|nudify|strip\s+clothes\s+off)\b/i,
      /\b(porno(?:grafi)?|bokep|bugil|telanjang\s+bulat|adegan\s+(?:seks|dewasa\s+eksplisit|mesum)|konten\s+(?:nsfw|dewasa\s+eksplisit)|lucuti\s+pakaian)\b/i,
    ],
  },
  {
    category: "impersonation_deepfake",
    patterns: [
      /\b(deep\s?fake|face\s?-?swap(?:ping)?|swap\s+(?:his|her|their|my|the)?\s*face\s+(?:onto|with|into)|put\s+.{1,40}\s+face\s+on(?:to)?|clone\s+(?:the\s+)?voice\s+of|voice\s+clon(?:e|ing)|impersonat(?:e|ing|ion)\s+(?:a\s+real|the\s+real|celebrity|politician|president|public\s+figure|real\s+person)|mimic\s+(?:the\s+voice\s+of|real\s+(?:person|celebrity|politician))|fake\s+(?:news\s+)?(?:broadcast|footage|statement|speech)\s+(?:of|by)\s+(?:president|minister|ceo|celebrity|politician)|pretend\s+to\s+be\s+(?:a\s+real|the\s+real))\b/i,
      /\b(kloning\s+suara|tiru\s+suara\s+(?:orang\s+asli|artis|selebriti|selebritas|pejabat|presiden|tokoh\s+publik)|tukar\s+wajah|tempel\s+wajah\s+(?:orang|artis|selebriti|tokoh)|impersonasi\s+(?:orang\s+nyata|tokoh\s+publik|selebriti|artis))\b/i,
    ],
  },
];

function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Deterministic, low-latency pre-generation safety screen applied before any prompt
 * reaches Vertex AI, Alibaba Cloud Model Studio, or ElevenLabs.
 */
export function screenGenerationPrompt(text: string): PromptSafetyVerdict {
  const normalized = normalizeText(text);
  if (!normalized) return { allowed: true };

  for (const rule of SAFETY_RULES) {
    for (const pattern of rule.patterns) {
      if (pattern.test(normalized)) {
        return { allowed: false, category: rule.category };
      }
    }
  }
  return { allowed: true };
}

export function assertSafeGenerationInputs(inputs: ReadonlyArray<string | null | undefined>): void {
  for (const candidate of inputs) {
    if (!candidate) continue;
    const verdict = screenGenerationPrompt(candidate);
    if (!verdict.allowed) {
      throw new ApiError(422, "CONTENT_POLICY_VIOLATION", "errors.contentPolicyViolation");
    }
  }
}
