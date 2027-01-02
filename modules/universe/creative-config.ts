import { z } from "zod";
import { activeAiProviders } from "@/modules/generation/model-registry";

export const themePresetIds = [
  "modernDrama",
  "scifi",
  "cyberpunk",
  "sliceOfLife",
  "anime",
  "horrorThriller",
  "mysteryNoir",
  "documentary",
  "historical",
  "comedy",
  "romance",
  "fantasy",
  "custom",
] as const;

export type ThemePresetId = (typeof themePresetIds)[number];

const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/, "Use letters, numbers, hyphens, or underscores");

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Expected hex color");

export const customSpectrumAxisSchema = z.strictObject({
  id: z.string().trim().min(1).max(48),
  leftLabel: z.string().trim().min(1).max(48),
  rightLabel: z.string().trim().min(1).max(48),
  defaultValue: z.number().int().min(0).max(100).default(50),
});

export type CustomSpectrumAxis = z.infer<typeof customSpectrumAxisSchema>;

export const customCharacterFieldSchema = z.strictObject({
  id: z.string().trim().min(1).max(48),
  label: z.string().trim().min(1).max(60),
  placeholder: z.string().trim().max(120).default(""),
});

export type CustomCharacterField = z.infer<typeof customCharacterFieldSchema>;

export const customWorldSectionTemplateSchema = z.strictObject({
  key: z.string().trim().min(1).max(48),
  label: z.string().trim().min(1).max(80),
});

export type CustomWorldSectionTemplate = z.infer<typeof customWorldSectionTemplateSchema>;

export const customWorldCategorySchema = z.strictObject({
  slug: slugSchema,
  label: z.string().trim().min(1).max(60),
  description: z.string().trim().max(200).default(""),
  sections: z.array(customWorldSectionTemplateSchema).max(16).default([]),
});

export type CustomWorldCategory = z.infer<typeof customWorldCategorySchema>;

export const customTaxonomyItemSchema = z.strictObject({
  slug: slugSchema,
  label: z.string().trim().min(1).max(60),
  color: hexColorSchema.optional(),
});

export type CustomTaxonomyItem = z.infer<typeof customTaxonomyItemSchema>;

export const characterFieldOverridesSchema = z.strictObject({
  hideSpecies: z.boolean().default(false),
  speciesLabel: z.string().trim().max(60).default(""),
  customFields: z.array(customCharacterFieldSchema).max(20).default([]),
});

export type CharacterFieldOverrides = z.infer<typeof characterFieldOverridesSchema>;

export const culturalGroundingPresets = [
  "none",
  "nusantara_urban",
  "javanese_heritage",
  "maritime_archipelago",
  "sea_monsoon_street",
  "east_asian_modern",
  "european_historic",
  "custom",
] as const;

export type CulturalGroundingPreset = (typeof culturalGroundingPresets)[number];

export const CULTURAL_GROUNDING_CATALOG: ReadonlyArray<{
  code: CulturalGroundingPreset;
  labelEn: string;
  labelId: string;
  directive: string;
}> = [
  {
    code: "none",
    labelEn: "None (Project Default)",
    labelId: "Tidak ada (Bawaan Proyek)",
    directive: "",
  },
  {
    code: "nusantara_urban",
    labelEn: "Contemporary Indonesian / Nusantara Urban",
    labelId: "Urban Nusantara / Indonesia Kontemporer",
    directive: "Authentic contemporary Indonesian urban texture: warm humid tropical air, weathered tropical stucco and ceramic tile, natural Southeast Asian facial features and warm olive-brown skin undertones, realistic Indonesian neighborhood architecture and street details (no generic Western suburban clichés).",
  },
  {
    code: "javanese_heritage",
    labelEn: "Nusantara / Javanese Timber & Volcanic Stone Heritage",
    labelId: "Warisan Kayu Jati & Batu Vulkanik Nusantara",
    directive: "Authentic Javanese & Nusantara craft materiality: carved aged teakwood joglo beams, porous volcanic andesite stone, hand-dyed soga batik and woven tenun natural drape, warm oil-lamp and diffused tropical veranda daylight (zero pan-Asian fantasy clichés).",
  },
  {
    code: "maritime_archipelago",
    labelEn: "Maritime Archipelago & Coastal Harbor",
    labelId: "Kepulauan Maritim & Pelabuhan Pesisir",
    directive: "Authentic Southeast Asian maritime archipelago setting: salt-weathered ironwood phinisi timber, humid coastal haze, turquoise shallow reef light and monsoon clouds, natural weathered coastal attire and authentic regional faces.",
  },
  {
    code: "sea_monsoon_street",
    labelEn: "Southeast Asian Monsoon Night Street",
    labelId: "Jalanan Malam Musim Hujan Asia Tenggara",
    directive: "Authentic Southeast Asian night street cinema: wet asphalt reflecting warm sodium streetlamps and fluorescent warung interiors, misty tropical rain humidity, corrugated awnings, natural local wardrobe and unexaggerated everyday silhouettes.",
  },
  {
    code: "east_asian_modern",
    labelEn: "Contemporary East Asian Cinema",
    labelId: "Sinema Asia Timur Modern",
    directive: "Grounded contemporary East Asian cinematography: clean overcast daylight, lived-in concrete and cedar interiors, subtle neutral film tones, authentic everyday wardrobe and natural unairbrushed facial features.",
  },
  {
    code: "european_historic",
    labelEn: "Historic European Cobblestone & Stone",
    labelId: "Eropa Historis & Arsitektur Batu",
    directive: "Authentic historic European film craft: lime-plaster and weathered limestone walls, northern overcast soft window light, period-accurate heavy wool and linen weaves, grounded natural skin tones.",
  },
  {
    code: "custom",
    labelEn: "Custom Cultural Grounding Note",
    labelId: "Catatan Latar Budaya Kustom",
    directive: "",
  },
];

export const pronunciationEntrySchema = z.strictObject({
  term: z.string().trim().min(1).max(80),
  phonetic: z.string().trim().min(1).max(120),
});
export type PronunciationEntry = z.infer<typeof pronunciationEntrySchema>;

export const imageEngineLockSchema = z.strictObject({
  enabled: z.boolean().default(false),
  lockedModelCode: z.string().trim().max(40).nullable().default(null),
  lockedProvider: z.enum(activeAiProviders).nullable().default(null),
  enforceOnScene: z.boolean().default(true),
  colorGrainProfile: z.string().trim().max(240).default(""),
});

export type ImageEngineLock = z.infer<typeof imageEngineLockSchema>;

export const universeCreativeConfigSchema = z.strictObject({
  themePreset: z.enum(themePresetIds).default("custom"),
  visualStyleDirective: z.string().trim().max(600).default(""),
  accentColor: hexColorSchema.nullable().default(null),
  personaSpectrumAxes: z.array(customSpectrumAxisSchema).max(16).default([]),
  characterFieldOverrides: characterFieldOverridesSchema.default({
    hideSpecies: false,
    speciesLabel: "",
    customFields: [],
  }),
  customLookKinds: z.array(customTaxonomyItemSchema).max(24).default([]),
  worldCategories: z.array(customWorldCategorySchema).max(24).default([]),
  placeTypes: z.array(customTaxonomyItemSchema).max(24).default([]),
  relationshipCategories: z.array(customTaxonomyItemSchema).max(24).default([]),
  relationshipStatuses: z.array(customTaxonomyItemSchema).max(16).default([]),
  connectionCategories: z.array(customTaxonomyItemSchema).max(24).default([]),
  connectionStatuses: z.array(customTaxonomyItemSchema).max(16).default([]),
  sceneTones: z.array(customTaxonomyItemSchema).max(24).default([]),
  sceneStateFields: z.array(customWorldSectionTemplateSchema).max(12).default([]),
  masterStyleAssetId: z.uuid().nullable().default(null),
  culturalGroundingPreset: z.enum(culturalGroundingPresets).default("none"),
  culturalGroundingCustom: z.string().trim().max(320).default(""),
  pronunciationLexicon: z.array(pronunciationEntrySchema).max(64).default([]),
  imageEngineLock: imageEngineLockSchema.default({
    enabled: false,
    lockedModelCode: null,
    lockedProvider: null,
    enforceOnScene: true,
    colorGrainProfile: "",
  }),
  filmmakingDefaults: z.strictObject({
    headlessSheetDefault: z.boolean().default(true),
    organicRealismDefault: z.boolean().default(true),
  }).default({ headlessSheetDefault: true, organicRealismDefault: true }),
});

export type UniverseCreativeConfig = z.input<typeof universeCreativeConfigSchema>;
export type NormalizedCreativeConfig = z.infer<typeof universeCreativeConfigSchema>;

export const DEFAULT_SPECTRUM_AXES_EN: readonly CustomSpectrumAxis[] = [
  { id: "introvertExtrovert", leftLabel: "Introvert", rightLabel: "Extrovert", defaultValue: 50 },
  { id: "rationalEmotional", leftLabel: "Analytical", rightLabel: "Emotional", defaultValue: 50 },
  { id: "cautiousImpulsive", leftLabel: "Cautious", rightLabel: "Impulsive", defaultValue: 50 },
  { id: "altruisticSelfish", leftLabel: "Altruistic", rightLabel: "Self-driven", defaultValue: 50 },
  { id: "lawfulRebellious", leftLabel: "Orderly", rightLabel: "Rebellious", defaultValue: 50 },
];

export const DEFAULT_SPECTRUM_AXES_ID: readonly CustomSpectrumAxis[] = [
  { id: "introvertExtrovert", leftLabel: "Introvert", rightLabel: "Ekstrovert", defaultValue: 50 },
  { id: "rationalEmotional", leftLabel: "Analitis", rightLabel: "Emosional", defaultValue: 50 },
  { id: "cautiousImpulsive", leftLabel: "Hati-hati", rightLabel: "Impulsif", defaultValue: 50 },
  { id: "altruisticSelfish", leftLabel: "Altruistis", rightLabel: "Egois", defaultValue: 50 },
  { id: "lawfulRebellious", leftLabel: "Taat Aturan", rightLabel: "Pemberontak", defaultValue: 50 },
];

/** Curated brand-compatible workspace accents (no purple). */
export const CURATED_ACCENT_SWATCHES = [
  { id: "gold", hex: "#d6b56e", labelEn: "Antique Gold (Default)", labelId: "Emas Antik (Bawaan)" },
  { id: "sage", hex: "#76b08a", labelEn: "Forest Sage", labelId: "Hijau Sage" },
  { id: "teal", hex: "#5ea7b8", labelEn: "Cine Teal", labelId: "Teal Sinematik" },
  { id: "amber", hex: "#d9924c", labelEn: "Warm Amber", labelId: "Amber Hangat" },
  { id: "terracotta", hex: "#cf7463", labelEn: "Terracotta", labelId: "Terakota" },
  { id: "slate", hex: "#8ea6bd", labelEn: "Steel Slate", labelId: "Abu Baja" },
] as const;

export type ThemeStarterPack = {
  id: ThemePresetId;
  accentColor: string | null;
  en: {
    name: string;
    genre: string;
    tagline: string;
    visualStyleDirective: string;
    personaSpectrumAxes: CustomSpectrumAxis[];
    characterFieldOverrides: CharacterFieldOverrides;
    customLookKinds: CustomTaxonomyItem[];
    worldCategories: CustomWorldCategory[];
    placeTypes: CustomTaxonomyItem[];
    relationshipCategories: CustomTaxonomyItem[];
    connectionCategories: CustomTaxonomyItem[];
    sceneTones: CustomTaxonomyItem[];
  };
  idCopy: {
    name: string;
    genre: string;
    tagline: string;
    visualStyleDirective: string;
    personaSpectrumAxes: CustomSpectrumAxis[];
    characterFieldOverrides: CharacterFieldOverrides;
    customLookKinds: CustomTaxonomyItem[];
    worldCategories: CustomWorldCategory[];
    placeTypes: CustomTaxonomyItem[];
    relationshipCategories: CustomTaxonomyItem[];
    connectionCategories: CustomTaxonomyItem[];
    sceneTones: CustomTaxonomyItem[];
  };
};

export const THEME_STARTER_PACKS: readonly ThemeStarterPack[] = [
  {
    id: "modernDrama",
    accentColor: "#d6b56e",
    en: {
      name: "Modern Drama",
      genre: "Modern Drama",
      tagline: "Grounded contemporary film, family & career conflicts, realistic locations.",
      visualStyleDirective: "Grounded contemporary live-action cinematography, naturalistic lighting, 35mm film grain, authentic wardrobe and lived-in locations.",
      personaSpectrumAxes: [
        { id: "guardedOpen", leftLabel: "Guarded", rightLabel: "Open-hearted", defaultValue: 50 },
        { id: "ambitiousContent", leftLabel: "Ambitious", rightLabel: "Content", defaultValue: 50 },
        { id: "pragmaticIdealistic", leftLabel: "Pragmatic", rightLabel: "Idealistic", defaultValue: 50 },
        { id: "forgivingResentful", leftLabel: "Forgiving", rightLabel: "Resentful", defaultValue: 50 },
        { id: "composedVolatile", leftLabel: "Composed", rightLabel: "Volatile", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Occupation",
        customFields: [
          { id: "occupation", label: "Occupation / Career", placeholder: "e.g. Architect, Investigative Reporter" },
          { id: "background", label: "Socioeconomic Background", placeholder: "e.g. Working-class family, Self-made" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Everyday Wardrobe" },
        { slug: "workAttire", label: "Work / Formal" },
        { slug: "expression", label: "Expression" },
        { slug: "pose", label: "Blocking / Pose" },
      ],
      worldCategories: [
        {
          slug: "institution",
          label: "Company / Institution",
          description: "Workplaces, schools, hospitals, or civic groups.",
          sections: [
            { key: "purpose", label: "Mission & Industry" },
            { key: "leadership", label: "Leadership & Power" },
            { key: "culture", label: "Internal Culture" },
            { key: "conflicts", label: "Tensions & Scandals" },
          ],
        },
        {
          slug: "theme",
          label: "Theme & Motif",
          description: "Recurring symbols, dilemmas, and emotional motifs.",
          sections: [
            { key: "centralQuestion", label: "Central Question" },
            { key: "visualMotif", label: "Visual Motif" },
            { key: "payoff", label: "Emotional Payoff" },
          ],
        },
      ],
      placeTypes: [
        { slug: "residence", label: "Apartment / Home" },
        { slug: "office", label: "Office / Workplace" },
        { slug: "cafe", label: "Café / Restaurant" },
        { slug: "street", label: "City Street / District" },
        { slug: "transit", label: "Station / Transit" },
        { slug: "hospital", label: "Clinic / Hospital" },
      ],
      relationshipCategories: [
        { slug: "family", label: "Family", color: "#5ea7b8" },
        { slug: "colleague", label: "Colleague", color: "#76b08a" },
        { slug: "romance", label: "Partner / Ex", color: "#d4798f" },
        { slug: "friend", label: "Close Friend", color: "#d6b56e" },
        { slug: "rival", label: "Rival", color: "#d9924c" },
        { slug: "secret", label: "Hidden Tie", color: "#b6835c" },
      ],
      connectionCategories: [
        { slug: "commute", label: "Daily Commute", color: "#5ea7b8" },
        { slug: "adjacent", label: "Same Neighborhood", color: "#76b08a" },
        { slug: "transit", label: "Train / Bus Line", color: "#d6b56e" },
        { slug: "contains", label: "Inside Building", color: "#8ea6bd" },
      ],
      sceneTones: [
        { slug: "dramatic", label: "Dramatic" },
        { slug: "emotional", label: "Intimate & Emotional" },
        { slug: "cinematic", label: "Grounded Cinema" },
        { slug: "tense", label: "Quiet Tension" },
      ],
    },
    idCopy: {
      name: "Drama Modern",
      genre: "Drama Modern",
      tagline: "Film kontemporer realistis, konflik keluarga & karier, lokasi sehari-hari.",
      visualStyleDirective: "Sinematografi live-action kontemporer realistis, pencahayaan natural, tekstur film 35mm, kostum kasual dan lokasi nyata.",
      personaSpectrumAxes: [
        { id: "guardedOpen", leftLabel: "Tertutup", rightLabel: "Terbuka", defaultValue: 50 },
        { id: "ambitiousContent", leftLabel: "Ambisius", rightLabel: "Sederhana", defaultValue: 50 },
        { id: "pragmaticIdealistic", leftLabel: "Pragmatis", rightLabel: "Idealis", defaultValue: 50 },
        { id: "forgivingResentful", leftLabel: "Pemaaf", rightLabel: "Pendendam", defaultValue: 50 },
        { id: "composedVolatile", leftLabel: "Tenang", rightLabel: "Meledak-ledak", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Pekerjaan",
        customFields: [
          { id: "occupation", label: "Pekerjaan / Profesi", placeholder: "Mis. Arsitek, Jurnalis Investigasi" },
          { id: "background", label: "Latar Belakang Sosial", placeholder: "Mis. Keluarga pekerja, Perantau" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Busana Harian" },
        { slug: "workAttire", label: "Kerja / Formal" },
        { slug: "expression", label: "Ekspresi" },
        { slug: "pose", label: "Blocking / Pose" },
      ],
      worldCategories: [
        {
          slug: "institution",
          label: "Perusahaan / Institusi",
          description: "Kantor, kampus, rumah sakit, atau komunitas lokal.",
          sections: [
            { key: "purpose", label: "Bidang & Misi" },
            { key: "leadership", label: "Kepemimpinan" },
            { key: "culture", label: "Budaya Kerja" },
            { key: "conflicts", label: "Konflik Internal" },
          ],
        },
        {
          slug: "theme",
          label: "Tema & Motif",
          description: "Simbol berulang, dilema utama, dan benang merah cerita.",
          sections: [
            { key: "centralQuestion", label: "Pertanyaan Inti" },
            { key: "visualMotif", label: "Motif Visual" },
            { key: "payoff", label: "Resolusi Emosi" },
          ],
        },
      ],
      placeTypes: [
        { slug: "residence", label: "Rumah / Apartemen" },
        { slug: "office", label: "Kantor / Tempat Kerja" },
        { slug: "cafe", label: "Kafe / Restoran" },
        { slug: "street", label: "Jalan Kota / Distrik" },
        { slug: "transit", label: "Stasiun / Terminal" },
        { slug: "hospital", label: "Klinik / Rumah Sakit" },
      ],
      relationshipCategories: [
        { slug: "family", label: "Keluarga", color: "#5ea7b8" },
        { slug: "colleague", label: "Rekan Kerja", color: "#76b08a" },
        { slug: "romance", label: "Pasangan / Mantan", color: "#d4798f" },
        { slug: "friend", label: "Sahabat", color: "#d6b56e" },
        { slug: "rival", label: "Saingan", color: "#d9924c" },
        { slug: "secret", label: "Hubungan Rahasia", color: "#b6835c" },
      ],
      connectionCategories: [
        { slug: "commute", label: "Rute Harian", color: "#5ea7b8" },
        { slug: "adjacent", label: "Satu Kawasan", color: "#76b08a" },
        { slug: "transit", label: "Jalur Kereta / Bus", color: "#d6b56e" },
        { slug: "contains", label: "Di Dalam Gedung", color: "#8ea6bd" },
      ],
      sceneTones: [
        { slug: "dramatic", label: "Dramatis" },
        { slug: "emotional", label: "Intim & Emosional" },
        { slug: "cinematic", label: "Sinematik Natural" },
        { slug: "tense", label: "Ketegangan Halus" },
      ],
    },
  },
  {
    id: "scifi",
    accentColor: "#5ea7b8",
    en: {
      name: "Sci-Fi",
      genre: "Science Fiction",
      tagline: "Spacefarers, futuristic science, colonies, AI ethics, and engineered worlds.",
      visualStyleDirective: "Grounded cinematic science fiction, clean industrial design, anamorphic lens flares, volumetric spacecraft lighting, tactile alloy and composite surfaces.",
      personaSpectrumAxes: [
        { id: "empiricalIntuitive", leftLabel: "Empirical", rightLabel: "Intuitive", defaultValue: 50 },
        { id: "protocolImproviser", leftLabel: "By-the-Book", rightLabel: "Improviser", defaultValue: 50 },
        { id: "humanistTranshuman", leftLabel: "Humanist", rightLabel: "Post-Human", defaultValue: 50 },
        { id: "cautiousExplorer", leftLabel: "Cautious", rightLabel: "Frontier Seeker", defaultValue: 50 },
        { id: "collectiveSolo", leftLabel: "Crew-First", rightLabel: "Lone Wolf", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: false,
        speciesLabel: "Species / Origin",
        customFields: [
          { id: "specialty", label: "Crew Specialty / Rank", placeholder: "e.g. Astrogator, Xenobiologist" },
          { id: "augmentations", label: "Augmentations / Gear", placeholder: "e.g. Neural link, EVA rig" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Flight Uniform" },
        { slug: "evaSuit", label: "EVA / Armor Suit" },
        { slug: "gear", label: "Tech & Implants" },
        { slug: "expression", label: "Expression" },
      ],
      worldCategories: [
        {
          slug: "technology",
          label: "Technology & Science",
          description: "Drives, AI systems, weapons, and scientific breakthroughs.",
          sections: [
            { key: "principles", label: "Scientific Basis" },
            { key: "specs", label: "Capabilities & Specs" },
            { key: "limitations", label: "Constraints & Failure Modes" },
            { key: "ethics", label: "Social Impact" },
          ],
        },
        {
          slug: "vessel",
          label: "Ship / Vehicle",
          description: "Starships, rovers, stations, and habitats.",
          sections: [
            { key: "classRole", label: "Class & Role" },
            { key: "propulsion", label: "Propulsion & Range" },
            { key: "crew", label: "Crew & Deck Layout" },
            { key: "quirks", label: "Known Quirks" },
          ],
        },
        {
          slug: "faction",
          label: "Faction / Syndicate",
          description: "Governments, corporations, research councils, and colonies.",
          sections: [
            { key: "jurisdiction", label: "Territory & Jurisdiction" },
            { key: "agenda", label: "Agenda" },
            { key: "resources", label: "Fleet & Tech Assets" },
          ],
        },
      ],
      placeTypes: [
        { slug: "spaceship", label: "Starship / Vessel" },
        { slug: "station", label: "Orbital Station" },
        { slug: "colony", label: "Planetary Colony" },
        { slug: "lab", label: "Research Lab" },
        { slug: "frontier", label: "Alien Frontier" },
      ],
      relationshipCategories: [
        { slug: "crew", label: "Crewmate", color: "#5ea7b8" },
        { slug: "command", label: "Command Chain", color: "#d6b56e" },
        { slug: "ally", label: "Alliance", color: "#76b08a" },
        { slug: "rival", label: "Rival Faction", color: "#d9924c" },
        { slug: "creatorCreation", label: "Creator / AI", color: "#8ea6bd" },
      ],
      connectionCategories: [
        { slug: "jumpLane", label: "Jump / Warp Lane", color: "#5ea7b8" },
        { slug: "shuttle", label: "Shuttle Corridor", color: "#76b08a" },
        { slug: "airlock", label: "Airlock / Deck Lift", color: "#8ea6bd" },
        { slug: "commsRelay", label: "Comms Relay", color: "#d6b56e" },
      ],
      sceneTones: [
        { slug: "scifi", label: "Hard Sci-Fi" },
        { slug: "cinematic", label: "Space Opera" },
        { slug: "mystery", label: "Deep-Space Mystery" },
        { slug: "action", label: "Tactical Action" },
      ],
    },
    idCopy: {
      name: "Fiksi Ilmiah (Sci-Fi)",
      genre: "Fiksi Ilmiah · Sci-Fi",
      tagline: "Eksplorasi antariksa, teknologi masa depan, koloni, etika AI, dan dunia futuristik.",
      visualStyleDirective: "Sinematografi fiksi ilmiah realistis, desain industri futuristik bersih, pencahayaan volumetrik kabin pesawat, material logam dan komposit detail.",
      personaSpectrumAxes: [
        { id: "empiricalIntuitive", leftLabel: "Empiris", rightLabel: "Intuitif", defaultValue: 50 },
        { id: "protocolImproviser", leftLabel: "Taat Protokol", rightLabel: "Improvisator", defaultValue: 50 },
        { id: "humanistTranshuman", leftLabel: "Humanis", rightLabel: "Transhumanis", defaultValue: 50 },
        { id: "cautiousExplorer", leftLabel: "Hati-hati", rightLabel: "Penjelajah", defaultValue: 50 },
        { id: "collectiveSolo", leftLabel: "Tim / Kru", rightLabel: "Mandiri", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: false,
        speciesLabel: "Spesies / Asal",
        customFields: [
          { id: "specialty", label: "Peran Kru / Pangkat", placeholder: "Mis. Navigator, Ahli Biologi" },
          { id: "augmentations", label: "Augmentasi / Peralatan", placeholder: "Mis. Implan saraf, Baju EVA" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Seragam Kru" },
        { slug: "evaSuit", label: "Baju EVA / Armor" },
        { slug: "gear", label: "Perangkat & Implan" },
        { slug: "expression", label: "Ekspresi" },
      ],
      worldCategories: [
        {
          slug: "technology",
          label: "Teknologi & Sains",
          description: "Mesin penggerak, AI, perangkat, dan penemuan ilmiah.",
          sections: [
            { key: "principles", label: "Prinsip Ilmiah" },
            { key: "specs", label: "Kemampuan & Spesifikasi" },
            { key: "limitations", label: "Batasan & Risiko" },
            { key: "ethics", label: "Dampak Sosial" },
          ],
        },
        {
          slug: "vessel",
          label: "Pesawat / Kendaraan",
          description: "Kapal antariksa, rover, stasiun orbit, dan habitat.",
          sections: [
            { key: "classRole", label: "Kelas & Fungsi" },
            { key: "propulsion", label: "Propulsi & Jarak" },
            { key: "crew", label: "Kru & Tata Dek" },
            { key: "quirks", label: "Keunikan Mesin" },
          ],
        },
        {
          slug: "faction",
          label: "Faksi / Korporasi",
          description: "Pemerintahan, korporasi riset, dan koloni.",
          sections: [
            { key: "jurisdiction", label: "Wilayah Kekuasaan" },
            { key: "agenda", label: "Agenda Utama" },
            { key: "resources", label: "Armada & Aset" },
          ],
        },
      ],
      placeTypes: [
        { slug: "spaceship", label: "Kapal Antariksa" },
        { slug: "station", label: "Stasiun Orbit" },
        { slug: "colony", label: "Koloni Planet" },
        { slug: "lab", label: "Laboratorium Riset" },
        { slug: "frontier", label: "Perbatasan Planet" },
      ],
      relationshipCategories: [
        { slug: "crew", label: "Rekan Kru", color: "#5ea7b8" },
        { slug: "command", label: "Rantai Komando", color: "#d6b56e" },
        { slug: "ally", label: "Aliansi", color: "#76b08a" },
        { slug: "rival", label: "Faksi Rival", color: "#d9924c" },
        { slug: "creatorCreation", label: "Pencipta / AI", color: "#8ea6bd" },
      ],
      connectionCategories: [
        { slug: "jumpLane", label: "Jalur Warp / Lompatan", color: "#5ea7b8" },
        { slug: "shuttle", label: "Koridor Shuttle", color: "#76b08a" },
        { slug: "airlock", label: "Airlock / Lift Dek", color: "#8ea6bd" },
        { slug: "commsRelay", label: "Relai Komunikasi", color: "#d6b56e" },
      ],
      sceneTones: [
        { slug: "scifi", label: "Sci-Fi Realistis" },
        { slug: "cinematic", label: "Space Opera" },
        { slug: "mystery", label: "Misteri Antariksa" },
        { slug: "action", label: "Aksi Taktis" },
      ],
    },
  },
  {
    id: "cyberpunk",
    accentColor: "#5ea7b8",
    en: {
      name: "Cyberpunk",
      genre: "Cyberpunk · Tech-Noir",
      tagline: "High-tech urban grit, megacorps, netrunners, and street survival.",
      visualStyleDirective: "Rain-slicked nocturnal tech-noir cinematography, sodium and cyan practical reflections on wet asphalt, dense vertical megacity architecture, tactile cyberware.",
      personaSpectrumAxes: [
        { id: "streetCorp", leftLabel: "Street-Level", rightLabel: "Corporate", defaultValue: 50 },
        { id: "meatChrome", leftLabel: "Organic", rightLabel: "Chrome-Heavy", defaultValue: 50 },
        { id: "cynicalDefiant", leftLabel: "Cynical", rightLabel: "Defiant", defaultValue: 50 },
        { id: "ghostLoud", leftLabel: "Ghost / Stealth", rightLabel: "High-Profile", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Handle / Street Role",
        customFields: [
          { id: "handle", label: "Net Handle / Alias", placeholder: "e.g. Zero-K, Vex" },
          { id: "cyberware", label: "Installed Cyberware", placeholder: "e.g. Optic HUD, Subdermal deck" },
        ],
      },
      customLookKinds: [
        { slug: "streetwear", label: "Streetwear" },
        { slug: "tactical", label: "Gig / Tactical" },
        { slug: "cyberware", label: "Cyberware Detail" },
        { slug: "expression", label: "Expression" },
      ],
      worldCategories: [
        {
          slug: "megacorp",
          label: "Megacorp / Syndicate",
          description: "Corporate empires, street gangs, and underground fixers.",
          sections: [
            { key: "sector", label: "Monopoly & Sector" },
            { key: "security", label: "Enforcement & Ops" },
            { key: "leverage", label: "Secrets & Leverage" },
          ],
        },
        {
          slug: "cyberware",
          label: "Tech & Net Architecture",
          description: "Implants, black-market hardware, and network layers.",
          sections: [
            { key: "function", label: "Function" },
            { key: "sideEffects", label: "Glitches & Cost" },
            { key: "access", label: "Black Market Access" },
          ],
        },
      ],
      placeTypes: [
        { slug: "district", label: "Urban Sector" },
        { slug: "clinic", label: "Ripper Clinic / Lab" },
        { slug: "club", label: "Underground Venue" },
        { slug: "tower", label: "Corporate Tower" },
        { slug: "cyberspace", label: "Virtual Node / Net" },
      ],
      relationshipCategories: [
        { slug: "fixer", label: "Fixer / Client", color: "#d6b56e" },
        { slug: "crew", label: "Edgerunner Crew", color: "#5ea7b8" },
        { slug: "enemy", label: "Bounty / Hostile", color: "#cf7463" },
        { slug: "informant", label: "Informant", color: "#76b08a" },
      ],
      connectionCategories: [
        { slug: "maglev", label: "Maglev / Skybridge", color: "#5ea7b8" },
        { slug: "backAlley", label: "Back-Alley Route", color: "#d9924c" },
        { slug: "netLink", label: "Encrypted Net Link", color: "#d6b56e" },
      ],
      sceneTones: [
        { slug: "cyberpunk", label: "Tech-Noir" },
        { slug: "action", label: "High-Octane Heist" },
        { slug: "mystery", label: "Corporate Conspiracy" },
      ],
    },
    idCopy: {
      name: "Cyberpunk",
      genre: "Cyberpunk · Tech-Noir",
      tagline: "Kota futuristik padat, megakorporasi, peretas jaringan, dan perjuangan jalanan.",
      visualStyleDirective: "Sinematografi tech-noir malam basah hujan, pantulan lampu kota pada aspal, arsitektur megakota vertikal padat, detail perangkat siber realistis.",
      personaSpectrumAxes: [
        { id: "streetCorp", leftLabel: "Jalanan", rightLabel: "Korporat", defaultValue: 50 },
        { id: "meatChrome", leftLabel: "Alami", rightLabel: "Full Implan", defaultValue: 50 },
        { id: "cynicalDefiant", leftLabel: "Sinis", rightLabel: "Melawan", defaultValue: 50 },
        { id: "ghostLoud", leftLabel: "Senyap", rightLabel: "Mencolok", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Alias / Peran",
        customFields: [
          { id: "handle", label: "Alias / Net Handle", placeholder: "Mis. Zero-K, Vex" },
          { id: "cyberware", label: "Implan / Cyberware", placeholder: "Mis. Optik HUD, Neural deck" },
        ],
      },
      customLookKinds: [
        { slug: "streetwear", label: "Gaya Jalanan" },
        { slug: "tactical", label: "Perlengkapan Misi" },
        { slug: "cyberware", label: "Detail Implan" },
        { slug: "expression", label: "Ekspresi" },
      ],
      worldCategories: [
        {
          slug: "megacorp",
          label: "Megakorporasi / Sindikat",
          description: "Korporasi raksasa, geng jalanan, dan broker bawah tanah.",
          sections: [
            { key: "sector", label: "Monopoli & Sektor" },
            { key: "security", label: "Keamanan & Operasi" },
            { key: "leverage", label: "Rahasia & Aset" },
          ],
        },
        {
          slug: "cyberware",
          label: "Teknologi & Jaringan",
          description: "Implan, perangkat pasar gelap, dan arsitektur net.",
          sections: [
            { key: "function", label: "Fungsi Utama" },
            { key: "sideEffects", label: "Efek Samping & Risiko" },
            { key: "access", label: "Akses Pasar Gelap" },
          ],
        },
      ],
      placeTypes: [
        { slug: "district", label: "Sektor Kota" },
        { slug: "clinic", label: "Klinik Implan / Lab" },
        { slug: "club", label: "Klub Bawah Tanah" },
        { slug: "tower", label: "Menara Korporasi" },
        { slug: "cyberspace", label: "Ruang Virtual / Net" },
      ],
      relationshipCategories: [
        { slug: "fixer", label: "Broker / Klien", color: "#d6b56e" },
        { slug: "crew", label: "Tim Operasi", color: "#5ea7b8" },
        { slug: "enemy", label: "Target / Musuh", color: "#cf7463" },
        { slug: "informant", label: "Informan", color: "#76b08a" },
      ],
      connectionCategories: [
        { slug: "maglev", label: "Maglev / Skybridge", color: "#5ea7b8" },
        { slug: "backAlley", label: "Gang Belakang", color: "#d9924c" },
        { slug: "netLink", label: "Tautan Jaringan Terenkripsi", color: "#d6b56e" },
      ],
      sceneTones: [
        { slug: "cyberpunk", label: "Tech-Noir" },
        { slug: "action", label: "Aksi Perampokan" },
        { slug: "mystery", label: "Konspirasi Korporat" },
      ],
    },
  },
  {
    id: "sliceOfLife",
    accentColor: "#76b08a",
    en: {
      name: "Slice of Life",
      genre: "Slice of Life",
      tagline: "Warm everyday stories, friendships, school/work routines, and small moments.",
      visualStyleDirective: "Warm sunlit everyday storytelling, soft natural bounce light, inviting cozy spaces, authentic candid expressions and tactile everyday details.",
      personaSpectrumAxes: [
        { id: "shySocial", leftLabel: "Quiet / Shy", rightLabel: "Social Butterfly", defaultValue: 50 },
        { id: "organizedSpontaneous", leftLabel: "Planner", rightLabel: "Spontaneous", defaultValue: 50 },
        { id: "chillPerfectionist", leftLabel: "Easygoing", rightLabel: "Perfectionist", defaultValue: 50 },
        { id: "homebodyAdventurous", leftLabel: "Homebody", rightLabel: "Outdoorsy", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Role / Daily Life",
        customFields: [
          { id: "hobby", label: "Favorite Hobby / Club", placeholder: "e.g. Baking, Film Photography" },
          { id: "dailyRoutine", label: "Daily Routine", placeholder: "e.g. Morning bike ride to campus" },
        ],
      },
      customLookKinds: [
        { slug: "casual", label: "Casual Outfit" },
        { slug: "seasonal", label: "Seasonal / Weather" },
        { slug: "expression", label: "Candid Expressions" },
      ],
      worldCategories: [
        {
          slug: "community",
          label: "Club / Community",
          description: "Neighborhood circles, school clubs, and local hangouts.",
          sections: [
            { key: "activities", label: "Regular Activities" },
            { key: "traditions", label: "Little Traditions" },
            { key: "members", label: "Key Members" },
          ],
        },
        {
          slug: "routine",
          label: "Seasons & Events",
          description: "Festivals, deadlines, weekends, and local milestones.",
          sections: [
            { key: "timing", label: "Season / Date" },
            { key: "vibe", label: "Atmosphere" },
            { key: "memories", label: "Story Significance" },
          ],
        },
      ],
      placeTypes: [
        { slug: "home", label: "Home / Dorm" },
        { slug: "school", label: "School / Campus" },
        { slug: "cafe", label: "Bakery / Café" },
        { slug: "park", label: "Park / Riverside" },
        { slug: "shop", label: "Local Shop" },
      ],
      relationshipCategories: [
        { slug: "friend", label: "Best Friend", color: "#76b08a" },
        { slug: "classmate", label: "Classmate / Coworker", color: "#5ea7b8" },
        { slug: "family", label: "Family", color: "#d6b56e" },
        { slug: "crush", label: "Crush / Romance", color: "#d4798f" },
        { slug: "neighbor", label: "Neighbor", color: "#d9924c" },
      ],
      connectionCategories: [
        { slug: "walk", label: "Walking Path", color: "#76b08a" },
        { slug: "bike", label: "Bike Route", color: "#d6b56e" },
        { slug: "transit", label: "Local Bus / Train", color: "#5ea7b8" },
      ],
      sceneTones: [
        { slug: "sliceOfLife", label: "Cozy & Warm" },
        { slug: "lighthearted", label: "Lighthearted" },
        { slug: "emotional", label: "Heartfelt" },
      ],
    },
    idCopy: {
      name: "Slice of Life",
      genre: "Slice of Life · Keseharian",
      tagline: "Kisah keseharian hangat, persahabatan, rutinitas sekolah/kerja, dan momen sederhana.",
      visualStyleDirective: "Visual keseharian hangat dengan cahaya matahari alami, ruang nyaman penuh detail nyata, ekspresi natural dan palet warna menenangkan.",
      personaSpectrumAxes: [
        { id: "shySocial", leftLabel: "Pemalu / Tenang", rightLabel: "Mudah Bergaul", defaultValue: 50 },
        { id: "organizedSpontaneous", leftLabel: "Terencana", rightLabel: "Spontan", defaultValue: 50 },
        { id: "chillPerfectionist", leftLabel: "Santai", rightLabel: "Perfeksionis", defaultValue: 50 },
        { id: "homebodyAdventurous", leftLabel: "Anak Rumahan", rightLabel: "Suka Jalan", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Kesibukan Harian",
        customFields: [
          { id: "hobby", label: "Hobi / Komunitas", placeholder: "Mis. Membuat kue, Fotografi analog" },
          { id: "dailyRoutine", label: "Rutinitas Harian", placeholder: "Mis. Bersepeda pagi ke kampus" },
        ],
      },
      customLookKinds: [
        { slug: "casual", label: "Pakaian Santai" },
        { slug: "seasonal", label: "Pakaian Musiman" },
        { slug: "expression", label: "Ekspresi Natural" },
      ],
      worldCategories: [
        {
          slug: "community",
          label: "Klub / Komunitas",
          description: "Lingkaran pertemanan, ekskul, atau komunitas lingkungan.",
          sections: [
            { key: "activities", label: "Kegiatan Rutin" },
            { key: "traditions", label: "Kebiasaan Unik" },
            { key: "members", label: "Anggota Penting" },
          ],
        },
        {
          slug: "routine",
          label: "Musim & Acara",
          description: "Festival lokal, liburan, atau momen penting tahunan.",
          sections: [
            { key: "timing", label: "Waktu / Musim" },
            { key: "vibe", label: "Suasana" },
            { key: "memories", label: "Makna dalam Cerita" },
          ],
        },
      ],
      placeTypes: [
        { slug: "home", label: "Rumah / Kos" },
        { slug: "school", label: "Sekolah / Kampus" },
        { slug: "cafe", label: "Kedai Kopi / Toko Roti" },
        { slug: "park", label: "Taman / Tepi Sungai" },
        { slug: "shop", label: "Toko Lingkungan" },
      ],
      relationshipCategories: [
        { slug: "friend", label: "Sahabat", color: "#76b08a" },
        { slug: "classmate", label: "Teman Sekelas / Kerja", color: "#5ea7b8" },
        { slug: "family", label: "Keluarga", color: "#d6b56e" },
        { slug: "crush", label: "Suka / Romansa", color: "#d4798f" },
        { slug: "neighbor", label: "Tetangga", color: "#d9924c" },
      ],
      connectionCategories: [
        { slug: "walk", label: "Jalan Kaki", color: "#76b08a" },
        { slug: "bike", label: "Rute Sepeda", color: "#d6b56e" },
        { slug: "transit", label: "Angkutan / Kereta", color: "#5ea7b8" },
      ],
      sceneTones: [
        { slug: "sliceOfLife", label: "Hangat & Nyaman" },
        { slug: "lighthearted", label: "Ringan & Ceria" },
        { slug: "emotional", label: "Menyentuh Hati" },
      ],
    },
  },
  {
    id: "anime",
    accentColor: "#d9924c",
    en: {
      name: "Anime / Animation",
      genre: "Anime · Animated Series",
      tagline: "Expressive animated storytelling, dynamic action arcs, and stylized art.",
      visualStyleDirective: "High-craft theatrical anime key animation, clean expressive linework, luminous cel shading, painted atmospheric backgrounds, dynamic camera angles.",
      personaSpectrumAxes: [
        { id: "calmHotBlooded", leftLabel: "Cool-Headed", rightLabel: "Hot-Blooded", defaultValue: 50 },
        { id: "seriousComedic", leftLabel: "Deadpan", rightLabel: "Expressive", defaultValue: 50 },
        { id: "loneTeam", leftLabel: "Solo Rival", rightLabel: "Team Heart", defaultValue: 50 },
        { id: "cautiousDaring", leftLabel: "Tactical", rightLabel: "Reckless", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: false,
        speciesLabel: "Archetype / Origin",
        customFields: [
          { id: "signatureMove", label: "Signature Skill / Trait", placeholder: "e.g. Rapid-step footwork, Photographic recall" },
          { id: "catchphrase", label: "Catchphrase", placeholder: "e.g. Leave the opening to me." },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Main Design" },
        { slug: "actionPose", label: "Dynamic Action Pose" },
        { slug: "expression", label: "Expression Sheet" },
        { slug: "casual", label: "Alt Outfit" },
      ],
      worldCategories: [
        {
          slug: "ability",
          label: "Skill / Technique System",
          description: "Signature techniques, disciplines, or mecha/combat rules.",
          sections: [
            { key: "mechanics", label: "Core Mechanics" },
            { key: "tiers", label: "Mastery Levels" },
            { key: "limits", label: "Drawbacks & Counters" },
          ],
        },
        {
          slug: "organization",
          label: "Academy / Guild / Team",
          description: "Schools, squads, rivals, and governing councils.",
          sections: [
            { key: "purpose", label: "Goal & Identity" },
            { key: "ranking", label: "Hierarchy" },
            { key: "rivals", label: "Rival Teams" },
          ],
        },
      ],
      placeTypes: [
        { slug: "academy", label: "Academy / Dojo" },
        { slug: "district", label: "City District" },
        { slug: "arena", label: "Arena / Stage" },
        { slug: "shrine", label: "Landmark / Rooftop" },
      ],
      relationshipCategories: [
        { slug: "rival", label: "Rival", color: "#d9924c" },
        { slug: "ally", label: "Squad / Teammate", color: "#76b08a" },
        { slug: "mentor", label: "Sensei / Mentor", color: "#d6b56e" },
        { slug: "enemy", label: "Antagonist", color: "#cf7463" },
      ],
      connectionCategories: [
        { slug: "route", label: "Travel Route", color: "#76b08a" },
        { slug: "transit", label: "Train Line", color: "#5ea7b8" },
        { slug: "secret", label: "Hidden Shortcut", color: "#d9924c" },
      ],
      sceneTones: [
        { slug: "anime", label: "Theatrical Anime" },
        { slug: "action", label: "Sakuga Action" },
        { slug: "emotional", label: "Emotional Climax" },
        { slug: "comedy", label: "Playful Banter" },
      ],
    },
    idCopy: {
      name: "Anime / Animasi",
      genre: "Anime · Serial Animasi",
      tagline: "Animasi ekspresif, alur aksi dinamis, dan arahan visual bergaya.",
      visualStyleDirective: "Animasi anime layar lebar berkualitas tinggi, garis ekspresif bersih, cel shading bercahaya, latar lukis atmosferik, sudut kamera dinamis.",
      personaSpectrumAxes: [
        { id: "calmHotBlooded", leftLabel: "Tenang / Dingin", rightLabel: "Berapi-api", defaultValue: 50 },
        { id: "seriousComedic", leftLabel: "Serius", rightLabel: "Ekspresif", defaultValue: 50 },
        { id: "loneTeam", leftLabel: "Rival Solo", rightLabel: "Jiwa Tim", defaultValue: 50 },
        { id: "cautiousDaring", leftLabel: "Taktis", rightLabel: "Nekat", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: false,
        speciesLabel: "Asal / Tipe",
        customFields: [
          { id: "signatureMove", label: "Keahlian / Ciri Khas", placeholder: "Mis. Refleks cepat, Ingatan fotografis" },
          { id: "catchphrase", label: "Kalimat Khas", placeholder: "Mis. Serahkan pembukaannya padaku." },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Desain Utama" },
        { slug: "actionPose", label: "Pose Aksi Dinamis" },
        { slug: "expression", label: "Lembar Ekspresi" },
        { slug: "casual", label: "Kostum Alternatif" },
      ],
      worldCategories: [
        {
          slug: "ability",
          label: "Sistem Teknik / Kemampuan",
          description: "Teknik khas, disiplin, atau aturan pertarungan/mecha.",
          sections: [
            { key: "mechanics", label: "Cara Kerja" },
            { key: "tiers", label: "Tingkatan Penguasaan" },
            { key: "limits", label: "Kelemahan & Batasan" },
          ],
        },
        {
          slug: "organization",
          label: "Akademi / Tim / Organisasi",
          description: "Sekolah, regu, rival, dan dewan pengawas.",
          sections: [
            { key: "purpose", label: "Tujuan & Identitas" },
            { key: "ranking", label: "Hierarki" },
            { key: "rivals", label: "Tim Rival" },
          ],
        },
      ],
      placeTypes: [
        { slug: "academy", label: "Akademi / Dojo" },
        { slug: "district", label: "Distrik Kota" },
        { slug: "arena", label: "Arena / Panggung" },
        { slug: "shrine", label: "Atap / Landmark" },
      ],
      relationshipCategories: [
        { slug: "rival", label: "Rival", color: "#d9924c" },
        { slug: "ally", label: "Rekan Tim", color: "#76b08a" },
        { slug: "mentor", label: "Mentor / Guru", color: "#d6b56e" },
        { slug: "enemy", label: "Antagonis", color: "#cf7463" },
      ],
      connectionCategories: [
        { slug: "route", label: "Jalur Perjalanan", color: "#76b08a" },
        { slug: "transit", label: "Jalur Kereta", color: "#5ea7b8" },
        { slug: "secret", label: "Jalan Pintas Rahasia", color: "#d9924c" },
      ],
      sceneTones: [
        { slug: "anime", label: "Anime Layar Lebar" },
        { slug: "action", label: "Aksi Dinamis" },
        { slug: "emotional", label: "Klimaks Emosional" },
        { slug: "comedy", label: "Komedi Ringan" },
      ],
    },
  },
  {
    id: "horrorThriller",
    accentColor: "#cf7463",
    en: {
      name: "Horror & Thriller",
      genre: "Horror · Psychological Thriller",
      tagline: "Suspense, dread, survival mysteries, and eerie atmospheric tension.",
      visualStyleDirective: "Atmospheric psychological horror cinematography, deep negative space shadows, cold tungsten practical lights, uneasy slow-push framing, tactile grit.",
      personaSpectrumAxes: [
        { id: "skepticBeliever", leftLabel: "Skeptic", rightLabel: "Believer", defaultValue: 50 },
        { id: "fightFlight", leftLabel: "Confront", rightLabel: "Evade", defaultValue: 50 },
        { id: "steadyParanoid", leftLabel: "Grounded", rightLabel: "Paranoid", defaultValue: 50 },
        { id: "loyalSelfPreserving", leftLabel: "Protective", rightLabel: "Self-Preserving", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Role / Status",
        customFields: [
          { id: "vulnerability", label: "Vulnerability / Trauma", placeholder: "e.g. Claustrophobia, Insomnia" },
          { id: "survivalSkill", label: "Survival Instinct", placeholder: "e.g. Medical triage, Lockpicking" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Normal State" },
        { slug: "distressed", label: "Weathered / Aftermath" },
        { slug: "expression", label: "Tension & Fear" },
      ],
      worldCategories: [
        {
          slug: "phenomenon",
          label: "Threat / Phenomenon",
          description: "Anomalies, stalkers, curses, or psychological hazards.",
          sections: [
            { key: "signs", label: "Warning Signs" },
            { key: "behavior", label: "Patterns & Rules" },
            { key: "survival", label: "Countermeasures" },
          ],
        },
        {
          slug: "evidence",
          label: "Clue / Case File",
          description: "Recordings, journals, incidents, and cold-case files.",
          sections: [
            { key: "source", label: "Origin & Date" },
            { key: "details", label: "Observed Details" },
            { key: "hiddenTruth", label: "What It Really Means" },
          ],
        },
      ],
      placeTypes: [
        { slug: "house", label: "Isolated House" },
        { slug: "facility", label: "Abandoned Facility" },
        { slug: "woods", label: "Remote Woods" },
        { slug: "basement", label: "Sublevel / Corridor" },
      ],
      relationshipCategories: [
        { slug: "survivor", label: "Co-Survivor", color: "#76b08a" },
        { slug: "suspect", label: "Suspect", color: "#d9924c" },
        { slug: "threat", label: "Threat / Stalker", color: "#cf7463" },
        { slug: "secret", label: "Buried Past", color: "#b6835c" },
      ],
      connectionCategories: [
        { slug: "corridor", label: "Narrow Passage", color: "#cf7463" },
        { slug: "blocked", label: "Sealed / Locked Exit", color: "#d9924c" },
        { slug: "escape", label: "Escape Route", color: "#76b08a" },
      ],
      sceneTones: [
        { slug: "horror", label: "Creeping Dread" },
        { slug: "thriller", label: "High-Stakes Thriller" },
        { slug: "mystery", label: "Unsettling Mystery" },
      ],
    },
    idCopy: {
      name: "Horor & Thriller",
      genre: "Horor · Thriller Psikologis",
      tagline: "Ketegangan mencekam, misteri bertahan hidup, dan atmosfer penuh rasa cemas.",
      visualStyleDirective: "Sinematografi horor psikologis atmosferik, bayangan dalam dan ruang kosong mencekam, cahaya lampu redup dingin, framing perlahan yang gelisah.",
      personaSpectrumAxes: [
        { id: "skepticBeliever", leftLabel: "Skeptis", rightLabel: "Percaya", defaultValue: 50 },
        { id: "fightFlight", leftLabel: "Menghadapi", rightLabel: "Menghindar", defaultValue: 50 },
        { id: "steadyParanoid", leftLabel: "Tenang", rightLabel: "Paranoid", defaultValue: 50 },
        { id: "loyalSelfPreserving", leftLabel: "Melindungi", rightLabel: "Menyelamatkan Diri", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Peran / Status",
        customFields: [
          { id: "vulnerability", label: "Kelemahan / Trauma", placeholder: "Mis. Klaustrofobia, Insomnia" },
          { id: "survivalSkill", label: "Keahlian Bertahan", placeholder: "Mis. Medis darurat, Navigasi gelap" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Kondisi Awal" },
        { slug: "distressed", label: "Kondisi Tertekan" },
        { slug: "expression", label: "Ekspresi Tegang" },
      ],
      worldCategories: [
        {
          slug: "phenomenon",
          label: "Ancaman / Fenomena",
          description: "Anomali, penguntit, atau bahaya psikologis.",
          sections: [
            { key: "signs", label: "Tanda Peringatan" },
            { key: "behavior", label: "Pola & Aturan" },
            { key: "survival", label: "Cara Bertahan" },
          ],
        },
        {
          slug: "evidence",
          label: "Petunjuk / Berkas Kasus",
          description: "Rekaman, catatan lama, dan jejak insiden.",
          sections: [
            { key: "source", label: "Asal & Tanggal" },
            { key: "details", label: "Detail Temuan" },
            { key: "hiddenTruth", label: "Makna Tersembunyi" },
          ],
        },
      ],
      placeTypes: [
        { slug: "house", label: "Rumah Terpencil" },
        { slug: "facility", label: "Gedung Terbengkalai" },
        { slug: "woods", label: "Hutan Sunyi" },
        { slug: "basement", label: "Lorong Bawah Tanah" },
      ],
      relationshipCategories: [
        { slug: "survivor", label: "Rekan Bertahan", color: "#76b08a" },
        { slug: "suspect", label: "Tersangka", color: "#d9924c" },
        { slug: "threat", label: "Ancaman", color: "#cf7463" },
        { slug: "secret", label: "Masa Lalu Gelap", color: "#b6835c" },
      ],
      connectionCategories: [
        { slug: "corridor", label: "Lorong Sempit", color: "#cf7463" },
        { slug: "blocked", label: "Akses Terkunci", color: "#d9924c" },
        { slug: "escape", label: "Jalur Evakuasi", color: "#76b08a" },
      ],
      sceneTones: [
        { slug: "horror", label: "Mencekam" },
        { slug: "thriller", label: "Thriller Tegang" },
        { slug: "mystery", label: "Misteri Gelap" },
      ],
    },
  },
  {
    id: "mysteryNoir",
    accentColor: "#8ea6bd",
    en: {
      name: "Mystery & Noir",
      genre: "Mystery · Crime Noir",
      tagline: "Detectives, clues, alibis, moral grey areas, and twist revelations.",
      visualStyleDirective: "Crisp neo-noir detective cinematography, venetian-blind shadow geometry, rain-glazed windows, muted cool shadows with warm desk-lamp accents.",
      personaSpectrumAxes: [
        { id: "cynicalHopeful", leftLabel: "Cynical", rightLabel: "Hopeful", defaultValue: 50 },
        { id: "methodicalInstinct", leftLabel: "Methodical", rightLabel: "Gut Instinct", defaultValue: 50 },
        { id: "honestDeceptive", leftLabel: "Candid", rightLabel: "Deceptive", defaultValue: 50 },
        { id: "byBookRogue", leftLabel: "By-the-Book", rightLabel: "Off-the-Record", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Case Role",
        customFields: [
          { id: "alibi", label: "Alibi / Motive", placeholder: "e.g. Claims to be at Pier 4 at midnight" },
          { id: "leverage", label: "What They Hide", placeholder: "e.g. Unreported debt to the victim" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Public Persona" },
        { slug: "investigation", label: "Field / Night Look" },
        { slug: "expression", label: "Interrogation Expressions" },
      ],
      worldCategories: [
        {
          slug: "evidence",
          label: "Evidence & Clues",
          description: "Physical exhibits, witness contradictions, and forensics.",
          sections: [
            { key: "foundAt", label: "Where Found" },
            { key: "interpretation", label: "Surface Reading" },
            { key: "realMeaning", label: "Actual Truth" },
          ],
        },
        {
          slug: "caseFile",
          label: "Case / Timeline",
          description: "Cold cases, chronologies, and key incidents.",
          sections: [
            { key: "timeline", label: "Sequence of Events" },
            { key: "suspects", label: "Primary Suspects" },
            { key: "openLeads", label: "Unresolved Leads" },
          ],
        },
      ],
      placeTypes: [
        { slug: "crimeScene", label: "Crime Scene" },
        { slug: "precinct", label: "Office / Precinct" },
        { slug: "lounge", label: "Jazz Bar / Diner" },
        { slug: "docks", label: "Harbor / Warehouse" },
      ],
      relationshipCategories: [
        { slug: "investigator", label: "Partner / Witness", color: "#5ea7b8" },
        { slug: "suspect", label: "Suspect", color: "#d9924c" },
        { slug: "informant", label: "Informant", color: "#d6b56e" },
        { slug: "adversary", label: "Mastermind", color: "#cf7463" },
      ],
      connectionCategories: [
        { slug: "trail", label: "Evidence Trail", color: "#d6b56e" },
        { slug: "surveillance", label: "Line of Sight", color: "#5ea7b8" },
        { slug: "secret", label: "Clandestine Route", color: "#8ea6bd" },
      ],
      sceneTones: [
        { slug: "noir", label: "Moody Noir" },
        { slug: "mystery", label: "Investigative Mystery" },
        { slug: "dramatic", label: "Interrogation Drama" },
      ],
    },
    idCopy: {
      name: "Misteri & Noir",
      genre: "Misteri · Kriminal Noir",
      tagline: "Detektif, barang bukti, alibi, dilema moral, dan pengungkapan tak terduga.",
      visualStyleDirective: "Sinematografi neo-noir detektif tajam, bayangan dramatis, kaca basah hujan, palet dingin dengan aksen lampu meja hangat.",
      personaSpectrumAxes: [
        { id: "cynicalHopeful", leftLabel: "Sinis", rightLabel: "Penuh Harap", defaultValue: 50 },
        { id: "methodicalInstinct", leftLabel: "Metodis", rightLabel: "Naluri", defaultValue: 50 },
        { id: "honestDeceptive", leftLabel: "Jujur", rightLabel: "Penuh Tipu", defaultValue: 50 },
        { id: "byBookRogue", leftLabel: "Prosedural", rightLabel: "Jalur Belakang", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Peran Kasus",
        customFields: [
          { id: "alibi", label: "Alibi / Motif", placeholder: "Mis. Mengaku berada di dermaga saat tengah malam" },
          { id: "leverage", label: "Rahasia yang Disembunyikan", placeholder: "Mis. Utang lama pada korban" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Tampilan Publik" },
        { slug: "investigation", label: "Lapangan / Malam" },
        { slug: "expression", label: "Ekspresi Interogasi" },
      ],
      worldCategories: [
        {
          slug: "evidence",
          label: "Barang Bukti & Petunjuk",
          description: "Bukti fisik, keterangan saksi, dan catatan forensik.",
          sections: [
            { key: "foundAt", label: "Lokasi Ditemukan" },
            { key: "interpretation", label: "Dugaan Awal" },
            { key: "realMeaning", label: "Fakta Sebenarnya" },
          ],
        },
        {
          slug: "caseFile",
          label: "Berkas Kasus / Kronologi",
          description: "Urutan kejadian, kasus lama, dan benang merah.",
          sections: [
            { key: "timeline", label: "Kronologi Kejadian" },
            { key: "suspects", label: "Tersangka Utama" },
            { key: "openLeads", label: "Jejak Belum Terjawab" },
          ],
        },
      ],
      placeTypes: [
        { slug: "crimeScene", label: "TKP / Lokasi Kejadian" },
        { slug: "precinct", label: "Kantor Detektif" },
        { slug: "lounge", label: "Kafe / Bar Malam" },
        { slug: "docks", label: "Dermaga / Gudang" },
      ],
      relationshipCategories: [
        { slug: "investigator", label: "Rekan / Saksi", color: "#5ea7b8" },
        { slug: "suspect", label: "Tersangka", color: "#d9924c" },
        { slug: "informant", label: "Informan", color: "#d6b56e" },
        { slug: "adversary", label: "Dalang", color: "#cf7463" },
      ],
      connectionCategories: [
        { slug: "trail", label: "Jejak Bukti", color: "#d6b56e" },
        { slug: "surveillance", label: "Garis Pengamatan", color: "#5ea7b8" },
        { slug: "secret", label: "Rute Tersembunyi", color: "#8ea6bd" },
      ],
      sceneTones: [
        { slug: "noir", label: "Noir Gelap" },
        { slug: "mystery", label: "Misteri Investigasi" },
        { slug: "dramatic", label: "Drama Interogasi" },
      ],
    },
  },
  {
    id: "documentary",
    accentColor: "#76b08a",
    en: {
      name: "Documentary",
      genre: "Documentary · Non-Fiction",
      tagline: "Real subjects, interviews, archival sources, field footage, and essays.",
      visualStyleDirective: "Observational documentary cinematography, available natural light, honest handheld framing, crisp interview depth-of-field, archival clarity.",
      personaSpectrumAxes: [
        { id: "reservedExpressive", leftLabel: "Reserved", rightLabel: "Expressive", defaultValue: 50 },
        { id: "insiderObserver", leftLabel: "Direct Insider", rightLabel: "Outside Expert", defaultValue: 50 },
        { id: "analyticalPersonal", leftLabel: "Data-Driven", rightLabel: "Personal Story", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Title / Credentials",
        customFields: [
          { id: "credentials", label: "Affiliation / Credentials", placeholder: "e.g. Marine Ecologist, Local Archivist" },
          { id: "interviewTopic", label: "Key Interview Topics", placeholder: "e.g. Coastal restoration 2010–2026" },
        ],
      },
      customLookKinds: [
        { slug: "interview", label: "Interview Setup" },
        { slug: "field", label: "B-Roll / Field" },
        { slug: "archival", label: "Archival Reference" },
      ],
      worldCategories: [
        {
          slug: "research",
          label: "Research & Sources",
          description: "Verified facts, citations, records, and primary data.",
          sections: [
            { key: "keyFacts", label: "Key Facts" },
            { key: "sources", label: "Primary Sources" },
            { key: "visualEvidence", label: "B-Roll / Archival Needs" },
          ],
        },
        {
          slug: "topic",
          label: "Topic / Chapter",
          description: "Documentary thesis pillars and thematic chapters.",
          sections: [
            { key: "thesis", label: "Core Question" },
            { key: "perspectives", label: "Voices & Perspectives" },
            { key: "takeaway", label: "Viewer Takeaway" },
          ],
        },
      ],
      placeTypes: [
        { slug: "interviewSet", label: "Interview Location" },
        { slug: "fieldSite", label: "Field / Site" },
        { slug: "archive", label: "Museum / Archive" },
        { slug: "publicSpace", label: "Public Venue" },
      ],
      relationshipCategories: [
        { slug: "collaborator", label: "Collaborator", color: "#76b08a" },
        { slug: "community", label: "Community Link", color: "#5ea7b8" },
        { slug: "opposingView", label: "Counter-Perspective", color: "#d9924c" },
      ],
      connectionCategories: [
        { slug: "fieldRoute", label: "Field Journey", color: "#76b08a" },
        { slug: "context", label: "Geographic Context", color: "#5ea7b8" },
      ],
      sceneTones: [
        { slug: "documentary", label: "Observational Documentary" },
        { slug: "reflective", label: "Reflective Essay" },
        { slug: "investigative", label: "Investigative Report" },
      ],
    },
    idCopy: {
      name: "Dokumenter",
      genre: "Dokumenter · Non-Fiksi",
      tagline: "Narasumber nyata, wawancara, riset arsip, rekaman lapangan, dan esai visual.",
      visualStyleDirective: "Sinematografi dokumenter observasional, cahaya alami seadanya, framing handheld jujur, wawancara tajam dengan latar kontekstual.",
      personaSpectrumAxes: [
        { id: "reservedExpressive", leftLabel: "Tenang", rightLabel: "Ekspresif", defaultValue: 50 },
        { id: "insiderObserver", leftLabel: "Pelaku Langsung", rightLabel: "Pakar / Pengamat", defaultValue: 50 },
        { id: "analyticalPersonal", leftLabel: "Berbasis Data", rightLabel: "Kisah Personal", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Jabatan / Kredensial",
        customFields: [
          { id: "credentials", label: "Institusi / Kredensial", placeholder: "Mis. Ekolog Kelautan, Sejarawan Lokal" },
          { id: "interviewTopic", label: "Topik Wawancara Utama", placeholder: "Mis. Restorasi pesisir 2010–2026" },
        ],
      },
      customLookKinds: [
        { slug: "interview", label: "Set Wawancara" },
        { slug: "field", label: "B-Roll / Lapangan" },
        { slug: "archival", label: "Referensi Arsip" },
      ],
      worldCategories: [
        {
          slug: "research",
          label: "Riset & Sumber Data",
          description: "Fakta terverifikasi, kutipan, arsip, dan data lapangan.",
          sections: [
            { key: "keyFacts", label: "Fakta Utama" },
            { key: "sources", label: "Sumber Primer" },
            { key: "visualEvidence", label: "Kebutuhan B-Roll / Arsip" },
          ],
        },
        {
          slug: "topic",
          label: "Topik / Babak",
          description: "Pilar argumen dan struktur bab dokumenter.",
          sections: [
            { key: "thesis", label: "Pertanyaan Utama" },
            { key: "perspectives", label: "Sudut Pandang Narasumber" },
            { key: "takeaway", label: "Pesan Utama" },
          ],
        },
      ],
      placeTypes: [
        { slug: "interviewSet", label: "Lokasi Wawancara" },
        { slug: "fieldSite", label: "Lokasi Lapangan" },
        { slug: "archive", label: "Museum / Arsip" },
        { slug: "publicSpace", label: "Ruang Publik" },
      ],
      relationshipCategories: [
        { slug: "collaborator", label: "Kolaborator", color: "#76b08a" },
        { slug: "community", label: "Komunitas", color: "#5ea7b8" },
        { slug: "opposingView", label: "Sudut Pandang Berbeda", color: "#d9924c" },
      ],
      connectionCategories: [
        { slug: "fieldRoute", label: "Rute Liputan", color: "#76b08a" },
        { slug: "context", label: "Konteks Geografis", color: "#5ea7b8" },
      ],
      sceneTones: [
        { slug: "documentary", label: "Dokumenter Observasional" },
        { slug: "reflective", label: "Esai Reflektif" },
        { slug: "investigative", label: "Liputan Investigasi" },
      ],
    },
  },
  {
    id: "historical",
    accentColor: "#d6b56e",
    en: {
      name: "Historical / Period",
      genre: "Historical Drama",
      tagline: "Period authenticity, historical eras, dynasties, voyages, and heritage.",
      visualStyleDirective: "Tactile period drama cinematography, painterly natural window and candlelight, historically researched textiles, weathered wood and stone textures.",
      personaSpectrumAxes: [
        { id: "traditionReform", leftLabel: "Traditionalist", rightLabel: "Reformer", defaultValue: 50 },
        { id: "dutyDesire", leftLabel: "Duty-Bound", rightLabel: "Follows Heart", defaultValue: 50 },
        { id: "diplomaticDirect", leftLabel: "Diplomatic", rightLabel: "Outspoken", defaultValue: 50 },
        { id: "humbleAmbitious", leftLabel: "Humble", rightLabel: "Ambitious", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Social Rank / Era Role",
        customFields: [
          { id: "eraTitle", label: "Title / Estate", placeholder: "e.g. Harbor Merchant, Royal Chronicler" },
          { id: "lineage", label: "House / Lineage", placeholder: "e.g. Maritime Guild of 1890" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Period Attire" },
        { slug: "ceremonial", label: "Ceremonial / Formal" },
        { slug: "travel", label: "Travel Garb" },
      ],
      worldCategories: [
        {
          slug: "era",
          label: "Era & Timeline",
          description: "Historical periods, treaties, wars, and social shifts.",
          sections: [
            { key: "dateRange", label: "Dates & Milestones" },
            { key: "dailyLife", label: "Daily Life & Customs" },
            { key: "politics", label: "Political Climate" },
          ],
        },
        {
          slug: "customs",
          label: "Culture & Etiquette",
          description: "Dress codes, speech norms, festivals, and crafts.",
          sections: [
            { key: "etiquette", label: "Etiquette & Norms" },
            { key: "crafts", label: "Crafts & Architecture" },
            { key: "language", label: "Period Speech Notes" },
          ],
        },
      ],
      placeTypes: [
        { slug: "estate", label: "Manor / Estate" },
        { slug: "port", label: "Harbor / Market" },
        { slug: "hall", label: "Council / Court" },
        { slug: "village", label: "Historic Quarter" },
      ],
      relationshipCategories: [
        { slug: "family", label: "House / Kin", color: "#d6b56e" },
        { slug: "patron", label: "Patron / Ward", color: "#5ea7b8" },
        { slug: "ally", label: "Political Ally", color: "#76b08a" },
        { slug: "rival", label: "Rival House", color: "#cf7463" },
      ],
      connectionCategories: [
        { slug: "trade", label: "Trade Road", color: "#d6b56e" },
        { slug: "waterway", label: "Sea Voyage", color: "#5ea7b8" },
        { slug: "route", label: "Carriage / Post Road", color: "#76b08a" },
      ],
      sceneTones: [
        { slug: "historical", label: "Period Epic" },
        { slug: "dramatic", label: "Court Intrigue" },
        { slug: "emotional", label: "Intimate Period" },
      ],
    },
    idCopy: {
      name: "Sejarah / Periodik",
      genre: "Drama Sejarah",
      tagline: "Keaslian era sejarah, dinasti, pelayaran, tradisi, dan kisah masa lampau.",
      visualStyleDirective: "Sinematografi drama sejarah kaya tekstur, cahaya jendela alami dan lentera hangat, kostum tekstil autentik sesuai era, detail kayu dan batu tua.",
      personaSpectrumAxes: [
        { id: "traditionReform", leftLabel: "Tradisionalis", rightLabel: "Pembaru", defaultValue: 50 },
        { id: "dutyDesire", leftLabel: "Patuh Tugas", rightLabel: "Ikuti Hati", defaultValue: 50 },
        { id: "diplomaticDirect", leftLabel: "Diplomatis", rightLabel: "Blak-blakan", defaultValue: 50 },
        { id: "humbleAmbitious", leftLabel: "Rendah Hati", rightLabel: "Ambisius", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Status / Peran Era",
        customFields: [
          { id: "eraTitle", label: "Gelar / Kedudukan", placeholder: "Mis. Saudagar Pelabuhan, Penulis Kronik" },
          { id: "lineage", label: "Garis Keturunan / Serikat", placeholder: "Mis. Serikat Niaga 1890" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Busana Era" },
        { slug: "ceremonial", label: "Busana Upacara" },
        { slug: "travel", label: "Pakaian Perjalanan" },
      ],
      worldCategories: [
        {
          slug: "era",
          label: "Era & Linimasa",
          description: "Periode sejarah, perjanjian, dan perubahan sosial.",
          sections: [
            { key: "dateRange", label: "Tahun & Peristiwa" },
            { key: "dailyLife", label: "Kehidupan Sehari-hari" },
            { key: "politics", label: "Situasi Politik" },
          ],
        },
        {
          slug: "customs",
          label: "Adat & Tata Krama",
          description: "Aturan busana, bahasa era, festival, dan kerajinan.",
          sections: [
            { key: "etiquette", label: "Etika & Adat" },
            { key: "crafts", label: "Arsitektur & Kriya" },
            { key: "language", label: "Catatan Gaya Bahasa" },
          ],
        },
      ],
      placeTypes: [
        { slug: "estate", label: "Kediaman / Pendopo" },
        { slug: "port", label: "Pelabuhan / Pasar" },
        { slug: "hall", label: "Balai Sidang / Istana" },
        { slug: "village", label: "Kawasan Tua" },
      ],
      relationshipCategories: [
        { slug: "family", label: "Keluarga / Wangsa", color: "#d6b56e" },
        { slug: "patron", label: "Pelindung / Murid", color: "#5ea7b8" },
        { slug: "ally", label: "Sekutu Politik", color: "#76b08a" },
        { slug: "rival", label: "Kubu Rival", color: "#cf7463" },
      ],
      connectionCategories: [
        { slug: "trade", label: "Jalur Dagang", color: "#d6b56e" },
        { slug: "waterway", label: "Jalur Pelayaran", color: "#5ea7b8" },
        { slug: "route", label: "Jalan Pos / Darat", color: "#76b08a" },
      ],
      sceneTones: [
        { slug: "historical", label: "Epik Sejarah" },
        { slug: "dramatic", label: "Intrik Istana" },
        { slug: "emotional", label: "Drama Personal Era" },
      ],
    },
  },
  {
    id: "comedy",
    accentColor: "#d9924c",
    en: {
      name: "Comedy",
      genre: "Comedy · Sitcom",
      tagline: "Sharp comedic timing, ensemble chaos, running gags, and bright visuals.",
      visualStyleDirective: "Crisp high-key comedy cinematography, clean expressive framing that highlights reaction beats, bright balanced color palette, lively staging.",
      personaSpectrumAxes: [
        { id: "deadpanChaotic", leftLabel: "Deadpan Straight-Man", rightLabel: "Chaotic Wildcard", defaultValue: 50 },
        { id: "optimistCynic", leftLabel: "Eternal Optimist", rightLabel: "Dry Cynic", defaultValue: 50 },
        { id: "overthinkerClueless", leftLabel: "Overthinker", rightLabel: "Blissfully Clueless", defaultValue: 50 },
        { id: "dramaticChill", leftLabel: "Melodramatic", rightLabel: "Unbothered", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Comic Archetype",
        customFields: [
          { id: "runningGag", label: "Running Gag / Bit", placeholder: "e.g. Always forgets everyone's name" },
          { id: "petPeeve", label: "Biggest Pet Peeve", placeholder: "e.g. Crooked picture frames" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Signature Outfit" },
        { slug: "reaction", label: "Reaction Faces" },
        { slug: "disguise", label: "Costume / Disguise" },
      ],
      worldCategories: [
        {
          slug: "runningGag",
          label: "Running Gags & Callbacks",
          description: "Recurring jokes, awkward rules, and escalating payoffs.",
          sections: [
            { key: "setup", label: "Original Setup" },
            { key: "variations", label: "Escalations" },
            { key: "payoff", label: "Season Payoff" },
          ],
        },
      ],
      placeTypes: [
        { slug: "hangout", label: "Main Hangout" },
        { slug: "office", label: "Chaotic Workplace" },
        { slug: "apartment", label: "Shared Apartment" },
        { slug: "venue", label: "Event Venue" },
      ],
      relationshipCategories: [
        { slug: "duo", label: "Comedy Duo", color: "#d9924c" },
        { slug: "roommate", label: "Roommate / Neighbor", color: "#76b08a" },
        { slug: "frenemy", label: "Petty Rival", color: "#cf7463" },
        { slug: "boss", label: "Boss / Staff", color: "#5ea7b8" },
      ],
      connectionCategories: [
        { slug: "nextDoor", label: "Across the Hall", color: "#d9924c" },
        { slug: "commute", label: "Usual Spot", color: "#76b08a" },
      ],
      sceneTones: [
        { slug: "comedy", label: "Snappy Comedy" },
        { slug: "lighthearted", label: "Warm Sitcom" },
        { slug: "satire", label: "Deadpan Satire" },
      ],
    },
    idCopy: {
      name: "Komedi",
      genre: "Komedi · Sitkom",
      tagline: "Ritme komedi tajam, kekacauan ansambel, lelucon berulang, dan visual cerah.",
      visualStyleDirective: "Sinematografi komedi terang dan bersih, framing tajam yang menonjolkan ekspresi reaksi, warna seimbang ceria dan tata ruang dinamis.",
      personaSpectrumAxes: [
        { id: "deadpanChaotic", leftLabel: "Datar / Serius", rightLabel: "Kacau / Spontan", defaultValue: 50 },
        { id: "optimistCynic", leftLabel: "Optimis Polos", rightLabel: "Sarkastik", defaultValue: 50 },
        { id: "overthinkerClueless", leftLabel: "Terlalu Mikir", rightLabel: "Santai Tanpa Beban", defaultValue: 50 },
        { id: "dramaticChill", leftLabel: "Lebay / Dramatis", rightLabel: "Cuek", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Peran Komedi",
        customFields: [
          { id: "runningGag", label: "Lelucon Berulang", placeholder: "Mis. Selalu salah sebut nama orang" },
          { id: "petPeeve", label: "Hal Paling Menyebalkan", placeholder: "Mis. Bingkai foto miring" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Gaya Ikonik" },
        { slug: "reaction", label: "Ekspresi Reaksi" },
        { slug: "disguise", label: "Kostum / Penyamaran" },
      ],
      worldCategories: [
        {
          slug: "runningGag",
          label: "Lelucon Berulang & Callback",
          description: "Candaan khas, aturan konyol, dan eskalasi komedi.",
          sections: [
            { key: "setup", label: "Asal Mula" },
            { key: "variations", label: "Eskalasi Variasi" },
            { key: "payoff", label: "Klimaks Lelucon" },
          ],
        },
      ],
      placeTypes: [
        { slug: "hangout", label: "Tempat Nongkrong" },
        { slug: "office", label: "Kantor Penuh Drama" },
        { slug: "apartment", label: "Kos / Apartemen Bersama" },
        { slug: "venue", label: "Lokasi Acara" },
      ],
      relationshipCategories: [
        { slug: "duo", label: "Duo Komedi", color: "#d9924c" },
        { slug: "roommate", label: "Teman Sekos / Tetangga", color: "#76b08a" },
        { slug: "frenemy", label: "Rival Receh", color: "#cf7463" },
        { slug: "boss", label: "Atasan / Bawahan", color: "#5ea7b8" },
      ],
      connectionCategories: [
        { slug: "nextDoor", label: "Sebelah Pintu", color: "#d9924c" },
        { slug: "commute", label: "Langganan Rutin", color: "#76b08a" },
      ],
      sceneTones: [
        { slug: "comedy", label: "Komedi Cepat" },
        { slug: "lighthearted", label: "Sitkom Hangat" },
        { slug: "satire", label: "Satire Datar" },
      ],
    },
  },
  {
    id: "romance",
    accentColor: "#cf7463",
    en: {
      name: "Romance",
      genre: "Romance",
      tagline: "Chemistry, slow-burn tension, intimate close-ups, and heartfelt milestones.",
      visualStyleDirective: "Soft golden-hour romantic cinematography, shallow depth-of-field close-ups, warm skin tones, gentle bokeh, intimate natural camera movement.",
      personaSpectrumAxes: [
        { id: "guardedVulnerable", leftLabel: "Guarded", rightLabel: "Wear Heart on Sleeve", defaultValue: 50 },
        { id: "slowBurnInstant", leftLabel: "Slow-Burn", rightLabel: "Hopeless Romantic", defaultValue: 50 },
        { id: "wordsActions", leftLabel: "Acts of Service", rightLabel: "Verbal Affection", defaultValue: 50 },
        { id: "steadySpontaneous", leftLabel: "Steady", rightLabel: "Spontaneous", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Life Stage / Role",
        customFields: [
          { id: "loveLanguage", label: "How They Show Care", placeholder: "e.g. Remembers coffee orders, Writes notes" },
          { id: "emotionalWall", label: "Emotional Wall", placeholder: "e.g. Afraid of moving away again" },
        ],
      },
      customLookKinds: [
        { slug: "casual", label: "Everyday Look" },
        { slug: "date", label: "Evening / Milestone" },
        { slug: "expression", label: "Soft Expressions" },
      ],
      worldCategories: [
        {
          slug: "keepsake",
          label: "Keepsakes & Promises",
          description: "Meaningful gifts, playlists, letters, and shared memories.",
          sections: [
            { key: "origin", label: "Moment It Began" },
            { key: "meaning", label: "Emotional Meaning" },
            { key: "turningPoint", label: "Story Turning Point" },
          ],
        },
      ],
      placeTypes: [
        { slug: "cafe", label: "First-Meet Café" },
        { slug: "overlook", label: "Scenic Overlook" },
        { slug: "home", label: "Cozy Home" },
        { slug: "station", label: "Train Platform / Airport" },
      ],
      relationshipCategories: [
        { slug: "romance", label: "Love Interest", color: "#cf7463" },
        { slug: "confidant", label: "Best Friend / Confidant", color: "#76b08a" },
        { slug: "ex", label: "Past Flame", color: "#d9924c" },
        { slug: "family", label: "Family", color: "#d6b56e" },
      ],
      connectionCategories: [
        { slug: "walk", label: "Evening Stroll", color: "#cf7463" },
        { slug: "distance", label: "Long-Distance Link", color: "#5ea7b8" },
      ],
      sceneTones: [
        { slug: "romance", label: "Tender Romance" },
        { slug: "emotional", label: "Bittersweet" },
        { slug: "lighthearted", label: "Rom-Com Banter" },
      ],
    },
    idCopy: {
      name: "Romansa",
      genre: "Romansa",
      tagline: "Chemistry kuat, dinamika slow-burn, close-up intim, dan momen menyentuh.",
      visualStyleDirective: "Sinematografi romantis cahaya senja keemasan, close-up depth-of-field dangkal, warna kulit hangat, bokeh lembut dan pergerakan kamera intim.",
      personaSpectrumAxes: [
        { id: "guardedVulnerable", leftLabel: "Menjaga Jarak", rightLabel: "Terbuka Penuh", defaultValue: 50 },
        { id: "slowBurnInstant", leftLabel: "Perlahan", rightLabel: "Romantis Spontan", defaultValue: 50 },
        { id: "wordsActions", leftLabel: "Tindakan Nyata", rightLabel: "Kata-kata Manis", defaultValue: 50 },
        { id: "steadySpontaneous", leftLabel: "Stabil", rightLabel: "Penuh Kejutan", defaultValue: 50 },
      ],
      characterFieldOverrides: {
        hideSpecies: true,
        speciesLabel: "Peran / Kesibukan",
        customFields: [
          { id: "loveLanguage", label: "Cara Menunjukkan Peduli", placeholder: "Mis. Selalu ingat pesanan kopi, Tulis catatan" },
          { id: "emotionalWall", label: "Keraguan Hati", placeholder: "Mis. Takut berpisah jarak lagi" },
        ],
      },
      customLookKinds: [
        { slug: "casual", label: "Kasual Harian" },
        { slug: "date", label: "Acara Spesial" },
        { slug: "expression", label: "Ekspresi Lembut" },
      ],
      worldCategories: [
        {
          slug: "keepsake",
          label: "Kenangan & Janji",
          description: "Benda kenangan, surat, lagu, dan momen berharga.",
          sections: [
            { key: "origin", label: "Awal Mula Momen" },
            { key: "meaning", label: "Makna Emosional" },
            { key: "turningPoint", label: "Titik Balik Cerita" },
          ],
        },
      ],
      placeTypes: [
        { slug: "cafe", label: "Kafe Pertemuan" },
        { slug: "overlook", label: "Spot Senja / Pemandangan" },
        { slug: "home", label: "Rumah Hangat" },
        { slug: "station", label: "Stasiun / Bandara" },
      ],
      relationshipCategories: [
        { slug: "romance", label: "Pasangan / Gebetan", color: "#cf7463" },
        { slug: "confidant", label: "Teman Curhat", color: "#76b08a" },
        { slug: "ex", label: "Masa Lalu", color: "#d9924c" },
        { slug: "family", label: "Keluarga", color: "#d6b56e" },
      ],
      connectionCategories: [
        { slug: "walk", label: "Jalan Sore Bersama", color: "#cf7463" },
        { slug: "distance", label: "Hubungan Jarak Jauh", color: "#5ea7b8" },
      ],
      sceneTones: [
        { slug: "romance", label: "Romantis Hangat" },
        { slug: "emotional", label: "Haru & Manis" },
        { slug: "lighthearted", label: "Komedi Romantis" },
      ],
    },
  },
  {
    id: "fantasy",
    accentColor: "#d6b56e",
    en: {
      name: "Fantasy",
      genre: "Fantasy · Adventure",
      tagline: "Mythic realms, magic systems, ancient lore, quests, and original worlds.",
      visualStyleDirective: "Modern fantasy art direction, painterly atmospheric lighting, intricate natural textiles, carved stone and lantern glow, rich worldbuilding textures.",
      personaSpectrumAxes: [...DEFAULT_SPECTRUM_AXES_EN],
      characterFieldOverrides: {
        hideSpecies: false,
        speciesLabel: "Species / Lineage",
        customFields: [
          { id: "affinity", label: "Magic / Craft Affinity", placeholder: "e.g. Cartography, Storm weaving" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Travel Outfit" },
        { slug: "ceremonial", label: "Ceremonial / Armor" },
        { slug: "expression", label: "Expression" },
        { slug: "pose", label: "Action Pose" },
      ],
      worldCategories: [],
      placeTypes: [
        { slug: "residence", label: "Residence" },
        { slug: "castle", label: "Keep / Citadel" },
        { slug: "settlement", label: "Town / City" },
        { slug: "nature", label: "Wilderness" },
        { slug: "ruins", label: "Ancient Ruins" },
      ],
      relationshipCategories: [],
      connectionCategories: [],
      sceneTones: [
        { slug: "fantasy", label: "Fantasy Wonder" },
        { slug: "cinematic", label: "Epic Adventure" },
        { slug: "mystery", label: "Ancient Mystery" },
      ],
    },
    idCopy: {
      name: "Fantasi",
      genre: "Fantasi · Petualangan",
      tagline: "Dunia mitologi, sistem sihir, lore kuno, ekspedisi, dan kerajaan orisinal.",
      visualStyleDirective: "Arahan seni fantasi modern, pencahayaan atmosferik puitis, tekstil alami detail, pahatan batu dan pendar cahaya hangat.",
      personaSpectrumAxes: [...DEFAULT_SPECTRUM_AXES_ID],
      characterFieldOverrides: {
        hideSpecies: false,
        speciesLabel: "Ras / Garis Keturunan",
        customFields: [
          { id: "affinity", label: "Afinitas Sihir / Keahlian", placeholder: "Mis. Kartografi, Alkimia" },
        ],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Pakaian Perjalanan" },
        { slug: "ceremonial", label: "Upacara / Zirah" },
        { slug: "expression", label: "Ekspresi" },
        { slug: "pose", label: "Pose Aksi" },
      ],
      worldCategories: [],
      placeTypes: [
        { slug: "residence", label: "Kediaman" },
        { slug: "castle", label: "Benteng / Kastil" },
        { slug: "settlement", label: "Kota / Desa" },
        { slug: "nature", label: "Alam Liar" },
        { slug: "ruins", label: "Reruntuhan Kuno" },
      ],
      relationshipCategories: [],
      connectionCategories: [],
      sceneTones: [
        { slug: "fantasy", label: "Keajaiban Fantasi" },
        { slug: "cinematic", label: "Petualangan Epik" },
        { slug: "mystery", label: "Misteri Kuno" },
      ],
    },
  },
  {
    id: "custom",
    accentColor: null,
    en: {
      name: "Custom / Blank",
      genre: "",
      tagline: "Total freedom — start clean and define your own theme, axes, categories, and visual style.",
      visualStyleDirective: "",
      personaSpectrumAxes: [...DEFAULT_SPECTRUM_AXES_EN],
      characterFieldOverrides: {
        hideSpecies: false,
        speciesLabel: "",
        customFields: [],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Wardrobe / Look" },
        { slug: "expression", label: "Expression" },
        { slug: "pose", label: "Pose" },
      ],
      worldCategories: [],
      placeTypes: [],
      relationshipCategories: [],
      connectionCategories: [],
      sceneTones: [],
    },
    idCopy: {
      name: "Kustom / Bebas",
      genre: "",
      tagline: "Kebebasan penuh — mulai bersih dan atur tema, spektrum, kategori, dan gaya visual sendiri.",
      visualStyleDirective: "",
      personaSpectrumAxes: [...DEFAULT_SPECTRUM_AXES_ID],
      characterFieldOverrides: {
        hideSpecies: false,
        speciesLabel: "",
        customFields: [],
      },
      customLookKinds: [
        { slug: "wardrobe", label: "Kostum / Tampilan" },
        { slug: "expression", label: "Ekspresi" },
        { slug: "pose", label: "Pose" },
      ],
      worldCategories: [],
      placeTypes: [],
      relationshipCategories: [],
      connectionCategories: [],
      sceneTones: [],
    },
  },
];

export function getThemeStarterPack(presetId: string): ThemeStarterPack | undefined {
  return THEME_STARTER_PACKS.find((pack) => pack.id === presetId);
}

export function buildCreativeConfigFromPreset(
  presetId: ThemePresetId,
  locale: string = "en",
): NormalizedCreativeConfig {
  const pack = getThemeStarterPack(presetId) ?? getThemeStarterPack("custom")!;
  const localized = locale === "id" ? pack.idCopy : pack.en;
  return universeCreativeConfigSchema.parse({
    themePreset: pack.id,
    visualStyleDirective: localized.visualStyleDirective,
    accentColor: pack.accentColor,
    personaSpectrumAxes: localized.personaSpectrumAxes.map((axis) => ({ ...axis })),
    characterFieldOverrides: {
      hideSpecies: localized.characterFieldOverrides.hideSpecies,
      speciesLabel: localized.characterFieldOverrides.speciesLabel,
      customFields: localized.characterFieldOverrides.customFields.map((field) => ({ ...field })),
    },
    customLookKinds: localized.customLookKinds.map((item) => ({ ...item })),
    worldCategories: localized.worldCategories.map((cat) => ({
      ...cat,
      sections: cat.sections.map((section) => ({ ...section })),
    })),
    placeTypes: localized.placeTypes.map((item) => ({ ...item })),
    relationshipCategories: localized.relationshipCategories.map((item) => ({ ...item })),
    relationshipStatuses: [],
    connectionCategories: localized.connectionCategories.map((item) => ({ ...item })),
    connectionStatuses: [],
    sceneTones: localized.sceneTones.map((item) => ({ ...item })),
    sceneStateFields: [],
  });
}

export function normalizeCreativeConfig(raw?: UniverseCreativeConfig | null): NormalizedCreativeConfig {
  const parsed = universeCreativeConfigSchema.safeParse(raw ?? {});
  if (parsed.success) return parsed.data;
  return universeCreativeConfigSchema.parse({});
}

export function resolveCulturalGroundingDirective(config: NormalizedCreativeConfig | null | undefined): string | undefined {
  if (!config) return undefined;
  if (config.culturalGroundingPreset === "custom") {
    return config.culturalGroundingCustom.trim() || undefined;
  }
  const found = CULTURAL_GROUNDING_CATALOG.find((c) => c.code === config.culturalGroundingPreset);
  return found?.directive || undefined;
}

/**
 * Returns true when a universe uses a 2D anime / hand-drawn / cel-shaded visual style
 * so photorealistic skin-pore tokens are suppressed and 2D cel-shading locks engage instead.
 */
export function is2dStylizedCreativeConfig(
  config: NormalizedCreativeConfig | null | undefined,
  genre = "",
): boolean {
  if (config?.themePreset === "anime") return true;
  const text = `${config?.visualStyleDirective ?? ""} ${genre}`.toLowerCase();
  return /\b(?:anime|2d\s+animat|cel[- ]?shad|hand[- ]?drawn|ghibli|manga|webtoon|komik|2d\s+illustrat)\b/i.test(text);
}

/**
 * Applies a universe's pronunciation dictionary strictly to outbound TTS text
 * without modifying the creator's displayed Storyboard dialogue or C1 subtitles.
 */
export function applyPronunciationLexicon(
  text: string,
  lexicon: readonly PronunciationEntry[] | undefined,
): string {
  if (!text.trim() || !lexicon?.length) return text;
  const ordered = [...lexicon]
    .filter((entry) => entry.term.trim().length > 0 && entry.phonetic.trim().length > 0)
    .sort((a, b) => b.term.length - a.term.length);
  let out = text;
  for (const entry of ordered) {
    const escaped = entry.term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "giu");
    out = out.replace(regex, entry.phonetic);
  }
  return out;
}

export function effectiveUniverseSpectrumAxes(
  config: NormalizedCreativeConfig | null | undefined,
  locale: string = "en",
): CustomSpectrumAxis[] {
  if (config?.personaSpectrumAxes && config.personaSpectrumAxes.length > 0) {
    return config.personaSpectrumAxes;
  }
  return [...(locale === "id" ? DEFAULT_SPECTRUM_AXES_ID : DEFAULT_SPECTRUM_AXES_EN)];
}

export function sanitizeSlug(input: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 44);
  return cleaned || `custom-${Date.now().toString(36).slice(-4)}`;
}
