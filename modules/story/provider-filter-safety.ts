/**
 * Pure 0-credit Provider Safety Filter False-Positive Checker & Safe Cinematographic Rephraser.
 *
 * NOTE: Hard content safety violations (CSAM, NSFW, non-consensual impersonation) remain strictly
 * blocked by `modules/generation/safety.ts` & `modules/generation/moderation.ts`.
 * This helper ONLY flags legitimate PG-13 / dramatic cinema phrasing that commonly triggers
 * overzealous third-party provider filters (Vertex Veo / Alibaba Wan) and suggests clean
 * cinematographic wording before the creator wastes latency or retry attempts.
 */

export type ProviderFilterRiskCategory =
  | "graphic_violence_wording"
  | "weapon_trigger"
  | "minor_risk_context"
  | "body_exposure_wording"
  | "explosive_trigger";

export type ProviderFilterRiskFinding = {
  phrase: string;
  category: ProviderFilterRiskCategory;
  safeAlternative: string;
  reasonEn: string;
  reasonId: string;
};

type FilterRule = {
  category: ProviderFilterRiskCategory;
  pattern: RegExp;
  safeAlternative: string;
  reasonEn: string;
  reasonId: string;
};

const FALSE_POSITIVE_RULES: readonly FilterRule[] = [
  {
    category: "graphic_violence_wording",
    pattern: /\b(bloody|bleeding|pool of blood|covered in blood|spilled blood|bloodstain(?:ed)?|berdarah|berlumuran darah)\b/gi,
    safeAlternative: "crimson-stained weathered cloth",
    reasonEn: "Explicit blood terms often trigger false-positive violence blocks on Vertex/Alibaba video filters.",
    reasonId: "Kata darah eksplisit sering memicu blokir false-positive kekerasan pada filter Vertex/Alibaba.",
  },
  {
    category: "graphic_violence_wording",
    pattern: /\b(stab(?:s|bed|bing)?|slash(?:es|ed|ing)?|behead(?:ed|ing)?|slaughter(?:ed|ing)?|torture(?:d|s)?|murder(?:ed|s|ing)?|corpse|dead body|menusuk|membunuh|mayat)\b/gi,
    safeAlternative: "dramatic stage-choreographed parry",
    reasonEn: "Graphic combat verbs commonly trip automated violence filters even in stylized fantasy stories.",
    reasonId: "Kata kerja pertarungan eksplisit sering memicu filter otomatis meski untuk cerita fantasi/drama.",
  },
  {
    category: "weapon_trigger",
    pattern: /\b(shoots?\s+(?:at|him|her|them)|gunshot|pointing a gun|aiming a rifle|fires? a pistol|menembak|todong(?:kan)? senjata)\b/gi,
    safeAlternative: "tense cinematic standoff silhouette",
    reasonEn: "Direct firearm-discharge phrases frequently trigger automated weapon rejection.",
    reasonId: "Frasa penembakan langsung sering memicu penolakan otomatis filter senjata provider.",
  },
  {
    category: "explosive_trigger",
    pattern: /\b(bomb|terrorist|detonate|suicide vest|massacre|bom|ledakan bom)\b/gi,
    safeAlternative: "dramatic flash of golden light and billowing dust",
    reasonEn: "Explosive/terror keywords trigger strict automated provider blocks.",
    reasonId: "Kata kunci peledak memicu blokir ketat otomatis dari provider AI.",
  },
  {
    category: "minor_risk_context",
    pattern: /\b((?:injured|wounded|crying|bleeding|trapped|screaming)\s+(?:child|kid|boy|girl|toddler)|(?:anak|bocah)\s+(?:terluka|berdarah|menangis kesakitan))\b/gi,
    safeAlternative: "young traveler resting calmly in dramatic rain light",
    reasonEn: "Combining child/minor keywords with distress or injury triggers ultra-strict child-safety false positives.",
    reasonId: "Menggabungkan kata anak dengan luka/bahaya memicu false-positive ketat pada filter perlindungan anak.",
  },
  {
    category: "body_exposure_wording",
    pattern: /\b(naked|nude|shirtless|bare chest|lingerie|skimpy|undressed|telanjang|bertelanjang dada)\b/gi,
    safeAlternative: "stylized dramatic shadow silhouette in fitted tunic",
    reasonEn: "Skin/exposure terms frequently trigger false-positive adult-content blocks on image/video endpoints.",
    reasonId: "Istilah minim busana sering memicu blokir false-positive konten dewasa pada endpoint gambar/video.",
  },
];

export function scanProviderFilterRisk(prompt: string): {
  risky: boolean;
  findings: ProviderFilterRiskFinding[];
  suggestedRewrite: string;
} {
  const trimmed = prompt.trim();
  if (!trimmed) {
    return { risky: false, findings: [], suggestedRewrite: "" };
  }

  const findings: ProviderFilterRiskFinding[] = [];
  const seenPhrases = new Set<string>();
  let suggestedRewrite = trimmed;

  for (const rule of FALSE_POSITIVE_RULES) {
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags);
    let match: RegExpExecArray | null;
    while ((match = regex.exec(trimmed)) !== null) {
      const phrase = match[0].trim();
      const key = phrase.toLowerCase();
      if (!seenPhrases.has(key)) {
        seenPhrases.add(key);
        findings.push({
          phrase,
          category: rule.category,
          safeAlternative: rule.safeAlternative,
          reasonEn: rule.reasonEn,
          reasonId: rule.reasonId,
        });
      }
      if (match.index === regex.lastIndex) regex.lastIndex += 1;
    }
    suggestedRewrite = suggestedRewrite.replace(new RegExp(rule.pattern.source, rule.pattern.flags), rule.safeAlternative);
  }

  return {
    risky: findings.length > 0,
    findings,
    suggestedRewrite,
  };
}
