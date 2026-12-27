import type { CharacterPersona } from "@/modules/story/persona";
import type { PlaceProfile } from "@/modules/world/place-contracts";
import type { WorldProfile, WorldRecordKind } from "@/modules/world/world-profile";

export type SeededCharacterCopy = {
  key: "elara" | "bram" | "kaelen";
  name: string;
  identity: string;
  appearance: string;
  graphX: number;
  graphY: number;
  profile: {
    role: string;
    goals: string;
    fears: string;
    charisma: string;
    speech: string;
  };
  persona: Omit<CharacterPersona, "arcs">;
  arc: {
    startingState: string;
    turningPoint: string;
    endingState: string;
  };
  episodeState: {
    knowledge: string;
    emotion: string;
    condition: string;
    outfit: string;
  };
};

export type SeededRelationshipCopy = {
  source: "elara" | "bram" | "kaelen";
  target: "elara" | "bram" | "kaelen";
  label: string;
  reverseLabel: string;
  category: "mentor" | "rival" | "enemy";
  direction: "mutual";
  status: "active" | "strained" | "past";
  strength: number;
  description: string;
  moment: string;
};

export type SeededLocationCopy = {
  key: "crossing" | "observatory" | "archive";
  name: string;
  description: string;
  space: "exterior" | "interior";
  time: string;
  mapX: number;
  mapY: number;
  placeProfile: Omit<PlaceProfile, "linkedCharacterIds" | "linkedStoryIds">;
  linkedCharacters: Array<"elara" | "bram" | "kaelen">;
};

export type SeededLocationConnectionCopy = {
  source: "crossing" | "observatory" | "archive";
  target: "crossing" | "observatory" | "archive";
  label: string;
  reverseLabel: string;
  category: "route" | "secret";
  direction: "mutual" | "oneWay";
  status: "open" | "hidden";
  travelTime: string;
  description: string;
};

export type SeededWorldCopy = {
  key: "style" | "pendant" | "power" | "guild" | "lore";
  kind: WorldRecordKind;
  title: string;
  description: string;
  details: Record<string, string>;
  profile: Omit<WorldProfile, "linkedCharacterIds" | "linkedLocationIds" | "linkedStoryIds" | "relations">;
  linkedCharacters: Array<"elara" | "bram" | "kaelen">;
  linkedLocations: Array<"crossing" | "observatory" | "archive">;
};

export type SeededShotCopy = {
  sceneIndex: 0 | 1 | 2;
  title: string;
  action: string;
  camera: string;
  durationMs: number;
  character: "elara" | "bram" | "kaelen" | null;
  withProp: boolean;
  dialogue?: {
    speaker: "Elara Vance" | "Bram Thornwood" | "Kaelen Voss";
    text: string;
    startMs: number;
    endMs: number;
  };
};

export type VerdantLocaleCopy = {
  story: {
    title: string;
    synopsis: string;
  };
  scenes: Array<{
    title: string;
    summary: string;
    location: "crossing" | "observatory" | "archive";
  }>;
  characters: SeededCharacterCopy[];
  relationships: SeededRelationshipCopy[];
  locations: SeededLocationCopy[];
  locationConnections: SeededLocationConnectionCopy[];
  worldRecords: SeededWorldCopy[];
  worldRelations: Array<{
    from: SeededWorldCopy["key"];
    to: SeededWorldCopy["key"];
    label: string;
    notes: string;
  }>;
  shots: SeededShotCopy[];
  titles: {
    openingTitle: string;
    observatoryLowerThird: string;
    archiveLowerThird: string;
    closingCard: string;
  };
};

export const verdantCopy: Record<"en" | "id", VerdantLocaleCopy> = {
  en: {
    story: {
      title: "The Archive Reveals",
      synopsis: "At dusk, archivist Elara Vance receives an ancient amber key from her mentor Bram and races ahead of rival relic hunter Kaelen Voss to unlock the hidden Verdant Archive before forgotten maps vanish forever.",
    },
    scenes: [
      {
        title: "Amberstone Crossing",
        summary: "Dusk settles over the lantern-lit bridge as Elara crosses toward Mistwood Observatory.",
        location: "crossing",
      },
      {
        title: "Warning at the Observatory",
        summary: "Bram entrusts the Amber Resonance Pendant to Elara while Kaelen watches from the misty pines below.",
        location: "observatory",
      },
      {
        title: "Threshold of the Archive",
        summary: "Elara climbs the root-wrapped stone steps and awakens the ancient Archive doorway with the pendant.",
        location: "archive",
      },
    ],
    characters: [
      {
        key: "elara",
        name: "Elara Vance",
        identity: "Dedicated forest archivist who recovers erased histories and forgotten cartographies.",
        appearance: "Mid-20s woman with short dark wavy chestnut hair, sage-green wool hooded cloak with antique brass clasp, ivory linen tunic, leather satchel, and glowing honey-amber pendant.",
        graphX: 380,
        graphY: 130,
        profile: {
          role: "Protagonist · Forest Archivist",
          goals: "Protect the Verdant Archive and restore the names of erased valleys before the Gilded Ledger claims them.",
          fears: "Being the last living witness to histories nobody else remembers.",
          charisma: "Quiet curiosity and steady empathy that make guarded keepers trust her.",
          speech: "Calm, observant, pausing slightly before naming a discovery.",
        },
        persona: {
          archetype: "The Seeker",
          summary: "Methodical yet quietly daring archivist who treats every forgotten map as a promise to the people who lived there.",
          motto: "What the roots remember, no ledger can erase.",
          coreValues: ["Preservation", "Truth", "Stewardship", "Patience"],
          strengths: ["Photographic memory for maps", "Reads ancient root-script", "Calm under pressure"],
          flaws: ["Hesitates to ask for help", "Over-trusts old institutions"],
          quirks: ["Traces brass compasses when thinking", "Keeps dried fern leaves inside field notebooks"],
          spectrum: {
            introvertExtrovert: 32,
            rationalEmotional: 44,
            cautiousImpulsive: 38,
            altruisticSelfish: 18,
            lawfulRebellious: 48,
          },
          motivations: "Believes memory is the anchor of every community; losing a place's history erases its people.",
          goals: "Unlock the outer vault of the Verdant Archive and index its lost valley charts.",
          fears: "Failing Bram's trust and letting the Archive fall into private hands.",
          internalConflict: "Torn between keeping the Archive hidden forever or sharing its truths with the world.",
          greatestSecret: "She already saw her own family's village erased from the Gilded Ledger's latest atlas.",
          speechStyle: "Measured, lyrical, concise.",
          voiceTone: "Warm alto, hushed and deliberate",
          backstory: "Orphaned after a border redraw wiped her coastal village off imperial charts, Elara became Bram Thornwood's apprentice at Mistwood Observatory and spent seven years decoding canopy trails.",
        },
        arc: {
          startingState: "Cautious apprentice who relies on Bram's guidance before taking risks.",
          turningPoint: "Accepts the Amber Pendant knowing Kaelen is already tracking her through the pines.",
          endingState: "Steps across the Archive threshold as its active guardian.",
        },
        episodeState: {
          knowledge: "Knows the Amber Key responds to the Root Sanctuary threshold and suspects Kaelen is already inside Mistwood.",
          emotion: "Quietly resolved despite the weight of stepping out of Bram's shadow.",
          condition: "Alert, mist-dampened cloak from the dusk crossing, uninjured.",
          outfit: "Sage-green wool hooded cloak with antique brass clasp, ivory linen tunic, leather satchel, glowing amber pendant.",
        },
      },
      {
        key: "bram",
        name: "Bram Thornwood",
        identity: "Aging Keeper of Mistwood Observatory and former master cartographer of the canopy.",
        appearance: "Early-60s elder man with silver-streaked beard, round antique brass spectacles, dark slate-green quilted archivist coat with gold trim, carrying a dark oak compass staff.",
        graphX: 160,
        graphY: 320,
        profile: {
          role: "Mentor · Observatory Keeper",
          goals: "Pass stewardship of the Amber Key to Elara before his eyesight fails completely.",
          fears: "Repeating the mistake he made when he trained Kaelen Voss.",
          charisma: "Gentle authority forged from decades of quiet vigilance.",
          speech: "Measured, grave, rich with cartographic metaphors.",
        },
        persona: {
          archetype: "The Sage",
          summary: "Weathered guardian who has watched kingdoms rewrite maps for forty years and knows which secrets must survive the night.",
          motto: "A map is only honest when it remembers what it left out.",
          coreValues: ["Duty", "Humility", "Memory", "Foresight"],
          strengths: ["Encyclopedic knowledge of root tunnels", "Unshakeable moral compass", "Master astrolabe reader"],
          flaws: ["Carries lingering guilt over Kaelen", "Withholds dangers to spare Elara"],
          quirks: ["Polishes his brass spectacles before delivering bad news", "Taps his oak staff twice on stone thresholds"],
          spectrum: {
            introvertExtrovert: 28,
            rationalEmotional: 34,
            cautiousImpulsive: 22,
            altruisticSelfish: 15,
            lawfulRebellious: 30,
          },
          motivations: "Ensure the Verdant Archive outlives both him and the Gilded Ledger.",
          goals: "Prepare Elara to unlock the sanctuary without repeating his own compromises.",
          fears: "Dying before the outer seal is transferred to a worthy keeper.",
          internalConflict: "Still hopes Kaelen might remember the ideals they once shared.",
          greatestSecret: "He deliberately burned the eastern bridge chart five years ago to slow Kaelen down.",
          speechStyle: "Deliberate, resonant, spare with praise.",
          voiceTone: "Deep gravelly baritone, steady and warm",
          backstory: "Once Chief Cartographer to the Highland Council, Bram resigned when ordered to omit three forest settlements and retreated to Mistwood Observatory to protect the hidden Archive.",
        },
        arc: {
          startingState: "Guarded keeper trying to shoulder the threat of the Gilded Ledger alone.",
          turningPoint: "Places the Amber Pendant in Elara's palm and reveals the midnight deadline.",
          endingState: "Trusts the next generation to carry the Archive's lantern forward.",
        },
        episodeState: {
          knowledge: "Knows the Gilded Ledger's auditors gave Kaelen until dawn to locate the unedited valley surveys.",
          emotion: "Solemn urgency softened by deep pride and trust in Elara.",
          condition: "Failing eyesight in low light, leaning steadily on his oak compass staff.",
          outfit: "Dark slate-green quilted archivist coat with gold trim, round brass spectacles, brass oil lantern at his belt.",
        },
      },
      {
        key: "kaelen",
        name: "Kaelen Voss",
        identity: "Calculating relic hunter contracted by the Gilded Ledger to claim forgotten border charts.",
        appearance: "Early-30s sharp-featured man with tousled dark charcoal hair, light stubble, watchful emerald-grey eyes, dark pine-black tailored coat with antique-gold buttons, brass map tube on leather strap.",
        graphX: 600,
        graphY: 320,
        profile: {
          role: "Rival · Relic Hunter",
          goals: "Follow Elara to the Verdant Archive and seize its master survey before dawn.",
          fears: "Being discarded by the Gilded Ledger if he returns empty-handed.",
          charisma: "Wry, composed, dangerously persuasive.",
          speech: "Crisp, ironic, always two steps ahead.",
        },
        persona: {
          archetype: "The Shadow Rival",
          summary: "Brilliant former apprentice who believes knowledge hoarded in shadows is wasted—and intends to sell the Archive's leverage to the highest patron.",
          motto: "History belongs to whoever holds the parchment at sunrise.",
          coreValues: ["Ambition", "Precision", "Autonomy", "Leverage"],
          strengths: ["Master tracker in dense forest", "Decodes ciphered bearings fast", "Reads people's hesitations"],
          flaws: ["Underestimates loyalty and empathy", "Blind to the cost of erasing communities"],
          quirks: ["Spins the brass cap of his map cylinder while waiting", "Never lights a lantern in the woods"],
          spectrum: {
            introvertExtrovert: 54,
            rationalEmotional: 26,
            cautiousImpulsive: 46,
            altruisticSelfish: 80,
            lawfulRebellious: 72,
          },
          motivations: "Buy his own independence from the Gilded Ledger by delivering their greatest prize.",
          goals: "Tail Elara across the canopy to locate the hidden Archive doorway.",
          fears: "Remaining an expendable fixer for wealthy syndicates forever.",
          internalConflict: "Respects Elara's devotion more than he admits and avoids harming her directly.",
          greatestSecret: "He is secretly copying the Archive's lost northern trade routes for himself, not the Ledger.",
          speechStyle: "Cool, incisive, laced with dry wit.",
          voiceTone: "Smooth low tenor, controlled and crisp",
          backstory: "Trained alongside Bram a decade ago, Kaelen stole the Observatory's eastern charts after Bram refused to publish them, forging a lucrative career as the Gilded Ledger's premier field hunter.",
        },
        arc: {
          startingState: "Patient hunter stalking the Observatory from the twilight treeline.",
          turningPoint: "Spots the amber glow in the window and realizes Bram has handed over the key.",
          endingState: "Moves silently into the pines on Elara's trail toward the root sanctuary.",
        },
        episodeState: {
          knowledge: "Confirms the Amber Key is active again and tracks Elara's path down the Mistwood stream.",
          emotion: "Cool, calculating focus masked by wry restraint.",
          condition: "Rested, silent-footed, navigating the twilight mist without a lantern.",
          outfit: "Pine-black double-breasted coat with antique-gold buttons, charcoal hooded cape, fingerless gloves, brass map tube.",
        },
      },
    ],
    relationships: [
      {
        source: "bram",
        target: "elara",
        label: "Mentor",
        reverseLabel: "Apprentice",
        category: "mentor",
        direction: "mutual",
        status: "active",
        strength: 5,
        description: "Bram trained Elara for seven years at Mistwood Observatory and entrusts her with the Amber Resonance Pendant when the Gilded Ledger closes in.",
        moment: "Bram places the glowing amber pendant into Elara's hand in the candlelit study.",
      },
      {
        source: "elara",
        target: "kaelen",
        label: "Uneasy Rival",
        reverseLabel: "Target & Rival",
        category: "rival",
        direction: "mutual",
        status: "strained",
        strength: 4,
        description: "Both inherited Bram's cartographic eye, yet Elara guards forgotten places while Kaelen hunts them for leverage.",
        moment: "Kaelen watches Elara leave the Observatory and silently tracks her through the misty pines.",
      },
      {
        source: "bram",
        target: "kaelen",
        label: "Former Master",
        reverseLabel: "Estranged Student",
        category: "enemy",
        direction: "mutual",
        status: "past",
        strength: 3,
        description: "Once Bram's most gifted pupil, Kaelen fractured their bond by stealing the eastern charts and signing with the Gilded Ledger.",
        moment: "Bram warns Elara that Kaelen and the Ledger will reach the vault before midnight.",
      },
    ],
    locations: [
      {
        key: "crossing",
        name: "Amberstone Crossing",
        description: "An ancient arched stone bridge draped in moss and warm brass lanterns spanning a misty silver forest stream at dusk.",
        space: "exterior",
        time: "Dusk",
        mapX: 160,
        mapY: 260,
        placeProfile: {
          placeType: "landmark",
          summary: "The last public stone crossing before the Mistwood canopy rises into uncharted ridge trails.",
          atmosphere: "Cool evening mist hovering over dark running water, punctuated by warm golden lantern reflections.",
          architecture: "Weathered granite arches bound by iron lantern posts and centuries-old fern roots.",
          history: "Built by early highland surveyors as the mile-zero marker for the western valley charts.",
          secrets: "The keystone beneath the center arch bears a faint compass sigil pointing toward the root tunnel.",
          tags: ["bridge", "lanterns", "twilight", "gateway"],
        },
        linkedCharacters: ["elara", "kaelen"],
      },
      {
        key: "observatory",
        name: "Mistwood Observatory",
        description: "A circular ivy-covered stone watchtower rising above the pine canopy, crowned with a rotating brass astrolabe and warm candlelit study.",
        space: "interior",
        time: "Twilight",
        mapX: 460,
        mapY: 135,
        placeProfile: {
          placeType: "castle",
          summary: "Bram Thornwood's hillside sanctuary where celestial bearings and forbidden valley maps are preserved.",
          atmosphere: "Smells of beeswax, aged cedar, and rain-damp stone; amber candlelight pools over brass astrolabes.",
          architecture: "Spiral stone stairs leading to an open timber-and-brass domed study overlooking the forest ridge.",
          history: "Constructed two centuries ago as a star-chart beacon before Bram turned it into a hidden archive outpost.",
          secrets: "A trapdoor beneath the astrolabe plinth opens onto the root path leading directly to the Verdant Archive.",
          tags: ["observatory", "astrolabe", "study", "candlelight"],
        },
        linkedCharacters: ["bram", "elara", "kaelen"],
      },
      {
        key: "archive",
        name: "The Verdant Archive",
        description: "Colossal ancient tree roots wrap around a warmly glowing golden stone doorway perched above damp mossy steps and a mirrored forest pool.",
        space: "exterior",
        time: "Nightfall",
        mapX: 770,
        mapY: 265,
        placeProfile: {
          placeType: "ruins",
          summary: "The legendary sunken library of living stone and timber holding every map erased from imperial records.",
          atmosphere: "Hushed, reverent stillness broken only by dripping water and the warm hum of amber-lit runes.",
          architecture: "Interlaced giant roots forming a natural cathedral arch over carved sandstone thresholds.",
          history: "Founded by forest cartographers who swore that no settlement would be forgotten twice.",
          secrets: "The stone seal opens only when an amber crystal resonates with someone who speaks a forgotten place's true name.",
          tags: ["sanctuary", "roots", "library", "golden-glow"],
        },
        linkedCharacters: ["elara", "bram"],
      },
    ],
    locationConnections: [
      {
        source: "crossing",
        target: "observatory",
        label: "Lantern Ridge Trail",
        reverseLabel: "Descent to the Crossing",
        category: "route",
        direction: "mutual",
        status: "open",
        travelTime: "20 min uphill",
        description: "Winding mossy stone path climbing from Amberstone Crossing through tall misty pines to Mistwood Observatory.",
      },
      {
        source: "observatory",
        target: "archive",
        label: "Hidden Root Passage",
        reverseLabel: "Return to Observatory",
        category: "secret",
        direction: "oneWay",
        status: "hidden",
        travelTime: "15 min via root steps",
        description: "Concealed descent beneath ancient ferns connecting the Observatory ridge directly to the glowing Archive steps.",
      },
    ],
    worldRecords: [
      {
        key: "style",
        kind: "style",
        title: "Twilight Canopy Visual Bible",
        description: "35mm anamorphic modern-fantasy cinema anchored in deep pine greens, warm antique gold lanterns, misty twilight slate, and ivory highlights.",
        details: {
          medium: "35mm anamorphic live-action fantasy cinema",
          palette: "Deep pine emerald, antique gold, twilight slate, warm ivory",
          lighting: "Warm practical brass lanterns against cool misty twilight ambient",
          aspectRatio: "16:9",
        },
        profile: {
          overview: "Visual continuity guide locking every shot of The Verdant Archive to tactile realism and grounded lantern lighting.",
          tags: ["visual-bible", "cinema", "palette", "continuity"],
          sections: {
            artDirection: "Grounded modern fantasy with weathered stone, wool cloaks, engraved brass instruments, and living forest architecture.",
            colorPhilosophy: "Deep forest greens and charcoal shadows contrasted with warm honey-amber gold; strictly avoid purple or neon hues.",
            lightingRules: "Practical warm lantern and amber crystal key lights balanced against cool twilight mist rim lighting.",
            cameraLanguage: "Deliberate slow tracking shots, wide atmospheric establishing frames, and intimate close-ups on hands and eyes.",
            textureMaterials: "Damp mossy granite, heavy woven wool, brushed antique brass, aged parchment, and translucent amber.",
            avoidList: "No purple magic beams, no glossy sci-fi metal, no modern typography or plastic props.",
          },
          secrets: "",
          continuityNotes: "Elara's amber pendant warms subtly whenever she nears ancient carved root-runes.",
        },
        linkedCharacters: ["elara", "bram", "kaelen"],
        linkedLocations: ["crossing", "observatory", "archive"],
      },
      {
        key: "pendant",
        kind: "prop",
        title: "Amber Resonance Pendant",
        description: "A teardrop of ancient fossilized pine resin set in engraved brass that glows warmly near Archive runes.",
        details: { material: "Fossilized amber & engraved brass" },
        profile: {
          overview: "The living key to the Verdant Archive's outer seal, passed from Keeper to Keeper across generations.",
          tags: ["key", "amber", "artifact", "hero-prop"],
          sections: {
            appearanceMaterial: "Thumb-sized honey-amber teardrop laced with tiny fern filaments, wrapped in a tarnished brass compass clasp on a braided leather cord.",
            originMaker: "Forged by the First Cartographers using sap drawn from the Archive's heart-tree.",
            capabilities: "Emits warm golden light when held near authentic Archive stone carvings and unlocks the outer sanctuary doorway.",
            currentCustodian: "Transferred from Bram Thornwood to Elara Vance at twilight in Episode 1.",
            vulnerabilities: "Dims if carried by someone intending to destroy or sell the memory it guards.",
          },
          secrets: "Contains a microscopic star-map visible only when lantern light passes directly through its core.",
          continuityNotes: "Always worn on a thin leather cord; glows bright warm gold in Shot 2 and Shot 5.",
        },
        linkedCharacters: ["elara", "bram"],
        linkedLocations: ["observatory", "archive"],
      },
      {
        key: "power",
        kind: "power",
        title: "Cartographic Memory",
        description: "The subtle resonance allowing keepers and amber keys to sense erased roads, hidden thresholds, and forgotten place-names.",
        details: { source: "Resonance of ancient forest amber" },
        profile: {
          overview: "A quiet, tactile form of magic rooted in memory and geography rather than flashy spells.",
          tags: ["resonance", "memory", "magic-system"],
          sections: {
            origin: "Born from centuries of cartographers engraving memories of threatened villages into root-stone and amber resin.",
            mechanics: "Touching resonant amber to carved stone awakens warm golden luminescence and reveals hidden script lines.",
            tiers: "1) Faint warmth near hidden markers · 2) Illuminated rune reading · 3) Opening sealed sanctuary doors.",
            costsLimits: "Cannot create new paths or fight—it only reveals what genuinely existed and was remembered.",
            taboosRisks: "Forcing resonance through greed fractures the amber crystal permanently.",
          },
          secrets: "The entire Verdant Archive root network acts as a living map of every vanished settlement.",
          continuityNotes: "Keep visual effects grounded: warm golden glow and floating dust motes, never loud lightning or purple energy.",
        },
        linkedCharacters: ["elara", "bram"],
        linkedLocations: ["archive"],
      },
      {
        key: "guild",
        kind: "organization",
        title: "The Gilded Ledger",
        description: "An influential coastal syndicate that finances imperial atlases—and quietly buys or erases inconvenient border histories.",
        details: { base: "Highland Port Exchange" },
        profile: {
          overview: "Primary antagonistic faction funding Kaelen Voss to secure the Verdant Archive's unedited land surveys.",
          tags: ["faction", "antagonist", "syndicate"],
          sections: {
            purpose: "Monopolize official cartography and land deeds by eliminating conflicting historical records.",
            structure: "Led by seven silent Auditors who hire independent field hunters like Kaelen Voss.",
            headquarters: "A limestone counting house overlooking the southern shipping lanes.",
            resources: "Vast silver reserves, private couriers, and influence over royal mapmakers.",
            alliesRivals: "Bitter ideological rivals of Mistwood Observatory and the hidden Archive Keepers.",
          },
          secrets: "Three lucrative timber concessions sit on valleys whose true deeds are locked inside the Verdant Archive.",
          continuityNotes: "Recognizable by dark tailored coats with antique-gold button trim and sealed brass map tubes.",
        },
        linkedCharacters: ["kaelen"],
        linkedLocations: ["crossing"],
      },
      {
        key: "lore",
        kind: "lore",
        title: "The Erased Cartographies",
        description: "The myth of seven highland valleys removed from official maps—preserved only inside the root walls of the Verdant Archive.",
        details: { era: "Second Cartographic Charter" },
        profile: {
          overview: "Foundational legend driving the entire series: if a place disappears from every chart, its memory survives only inside the Archive.",
          tags: ["myth", "history", "central-mystery"],
          sections: {
            coreMyth: "Seven forest settlements vanished from imperial maps overnight, yet lanterns still burn on old trails leading to them.",
            originSource: "Recorded in Bram's margin notes and whispered among lantern-bearers at Amberstone Crossing.",
            symbolsSigns: "An eight-point compass carved inside interlocking fern roots.",
            culturalImpact: "Travelers leave a pinch of pine resin on stone bridges to honor roads no longer drawn.",
            hiddenTruth: "The valleys were never abandoned—the Archive holds the original treaties proving their inhabitants' rights.",
          },
          secrets: "Elara's birthplace is the seventh erased valley catalogued inside the inner vault.",
          continuityNotes: "Serves as the emotional hook behind Bram's warning and Elara's closing line.",
        },
        linkedCharacters: ["elara", "bram", "kaelen"],
        linkedLocations: ["crossing", "observatory", "archive"],
      },
    ],
    worldRelations: [
      { from: "pendant", to: "power", label: "Channels", notes: "The Amber Pendant focuses Cartographic Memory to unlock stone seals." },
      { from: "guild", to: "lore", label: "Suppresses", notes: "The Gilded Ledger seeks to bury the Erased Cartographies permanently." },
      { from: "pendant", to: "lore", label: "Unlocks", notes: "Only the pendant can open the vault protecting the seven erased valleys." },
    ],
    shots: [
      {
        sceneIndex: 0,
        title: "Dusk Over Amberstone Crossing",
        action: "Wide establishing shot as Elara walks left-to-right across the lantern-lit mossy stone bridge toward the misty silhouette of Mistwood Observatory.",
        camera: "Wide establishing slow dolly-in · 35mm anamorphic",
        durationMs: 5500,
        character: "elara",
        withProp: false,
      },
      {
        sceneIndex: 1,
        title: "Mistwood Observatory from the Ridge",
        action: "Elara stands on a ridge overlooking the distant ivy-draped stone observatory, its warmly lit doorway visible across the misty valley.",
        camera: "Exterior wide shot · from behind Elara",
        durationMs: 5000,
        character: "elara",
        withProp: false,
      },
      {
        sceneIndex: 1,
        title: "Bram's Warning",
        action: "Inside the candlelit Observatory study, Bram gravely lowers the glowing Amber Resonance Pendant into Elara's open upward palm.",
        camera: "Warm medium two-shot · slow push-in",
        durationMs: 6500,
        character: "bram",
        withProp: true,
        dialogue: {
          speaker: "Bram Thornwood",
          text: "Take this, Elara. Its light will guide you through the Mistwood.",
          startMs: 1000,
          endMs: 5600,
        },
      },
      {
        sceneIndex: 1,
        title: "Elara's Resolve",
        action: "Match-on-action medium close-up of Elara cupping the glowing amber pendant to her chest, turning her gaze warily toward the misty window.",
        camera: "Intimate medium close-up · slow 4% push-in",
        durationMs: 5000,
        character: "elara",
        withProp: true,
        dialogue: {
          speaker: "Elara Vance",
          text: "I'll find the way. I'm not afraid.",
          startMs: 1000,
          endMs: 4300,
        },
      },
      {
        sceneIndex: 1,
        title: "Shadow in the Mist",
        action: "Outside in the twilight pines, Kaelen stands beside a mossy trunk watching the Observatory ridge with his brass map tube, then steps into shadow.",
        camera: "Moody medium shot · controlled subtle drift",
        durationMs: 6500,
        character: "kaelen",
        withProp: false,
        dialogue: {
          speaker: "Kaelen Voss",
          text: "The stars are in position, Elara. Now let us see where you lead.",
          startMs: 900,
          endMs: 6300,
        },
      },
      {
        sceneIndex: 2,
        title: "Through the Mistwood Stream",
        action: "Travel bridge shot: Elara pauses beside a cascading mossy forest stream clutching her leather journal, scanning the misty canopy before pressing on.",
        camera: "Medium-wide forest tracking shot",
        durationMs: 5500,
        character: "elara",
        withProp: false,
      },
      {
        sceneIndex: 2,
        title: "The Root Sanctuary",
        action: "Low-angle tracking shot as Elara ascends damp mossy stone steps toward the glowing root doorway of the Archive and reaches for her collar pendant.",
        camera: "Low-angle upward tracking shot",
        durationMs: 6500,
        character: "elara",
        withProp: false,
      },
      {
        sceneIndex: 2,
        title: "Resonance of the Amber Key",
        action: "Match-on-action close-up as Elara lifts the glowing amber pendant from her sage cloak collar, illuminating the ancient sanctuary threshold.",
        camera: "Intimate close-up · slow 5% push-in",
        durationMs: 6500,
        character: "elara",
        withProp: true,
      },
    ],
    titles: {
      openingTitle: "THE VERDANT ARCHIVE",
      observatoryLowerThird: "MISTWOOD OBSERVATORY · TWILIGHT",
      archiveLowerThird: "THE VERDANT ARCHIVE",
      closingCard: "Episode 1 · To be continued",
    },
  },
  id: {
    story: {
      title: "Rahasia Arsip Terungkap",
      synopsis: "Saat senja turun, arsiparis Elara Vance menerima kunci ambar purba dari mentornya Bram dan berpacu mendahului pemburu relik Kaelen Voss untuk membuka Arsip Hijau Purba sebelum peta-peta yang hilang lenyap selamanya.",
    },
    scenes: [
      {
        title: "Jembatan Batu Ambar",
        summary: "Senja menyelimuti jembatan berlentera saat Elara menyeberang menuju Menara Observatorium Kabut.",
        location: "crossing",
      },
      {
        title: "Peringatan di Observatorium",
        summary: "Bram menyerahkan Liontin Resonansi Ambar kepada Elara sementara Kaelen mengintai dari balik kabut pinus.",
        location: "observatory",
      },
      {
        title: "Ambang Pintu Arsip",
        summary: "Elara menaiki tangga batu berlumut dan membangkitkan cahaya pintu Arsip purba dengan liontin ambar.",
        location: "archive",
      },
    ],
    characters: [
      {
        key: "elara",
        name: "Elara Vance",
        identity: "Arsiparis hutan yang berdedikasi memulihkan sejarah dan peta-peta wilayah yang dihapus.",
        appearance: "Perempuan pertengahan 20-an berambut cokelat pendek bergelombang, jubah wol hijau lembut berpeniti kuningan antik, tunik gading, tas kulit, dan liontin ambar madu bercahaya.",
        graphX: 380,
        graphY: 130,
        profile: {
          role: "Protagonis · Arsiparis Hutan",
          goals: "Melindungi Arsip Hijau Purba dan memulihkan nama lembah-lembah yang hilang sebelum direbut Serikat Catatan Emas.",
          fears: "Menjadi satu-satunya saksi hidup bagi sejarah yang dilupakan semua orang.",
          charisma: "Rasa ingin tahu yang tenang dan empati tulus membuat para penjaga arsip memercayainya.",
          speech: "Tenang, teliti, selalu memberi jeda singkat sebelum mengungkap temuan.",
        },
        persona: {
          archetype: "Sang Pencari",
          summary: "Arsiparis yang cermat sekaligus berani, memperlakukan setiap peta yang hilang sebagai janji kepada warga yang pernah tinggal di sana.",
          motto: "Apa yang diingat akar purba takkan bisa dihapus oleh catatan mana pun.",
          coreValues: ["Pelestarian", "Kebenaran", "Amanah", "Kesabaran"],
          strengths: ["Ingatan tajam terhadap peta", "Mampu membaca aksara akar purba", "Tenang dalam tekanan"],
          flaws: ["Ragu meminta bantuan", "Terlalu memercayai lembaga lama"],
          quirks: ["Sering menyentuh kompas kuningan saat berpikir", "Menyimpan daun pakis kering di buku catatan"],
          spectrum: {
            introvertExtrovert: 32,
            rationalEmotional: 44,
            cautiousImpulsive: 38,
            altruisticSelfish: 18,
            lawfulRebellious: 48,
          },
          motivations: "Meyakini bahwa ingatan adalah jangkar setiap komunitas; menghapus sejarah suatu tempat berarti menghapus manusianya.",
          goals: "Membuka ruang luar Arsip Hijau Purba dan mendata ulang peta lembah yang hilang.",
          fears: "Mengecewakan kepercayaan Bram dan membiarkan Arsip jatuh ke tangan yang salah.",
          internalConflict: "Bimbang antara terus menyembunyikan Arsip atau membagikan kebenarannya kepada dunia.",
          greatestSecret: "Ia sudah melihat desa kelahirannya sendiri dihapus dari atlas terbaru Serikat Catatan Emas.",
          speechStyle: "Terukur, puitis, dan ringkas.",
          voiceTone: "Alto hangat, lembut dan mantap",
          backstory: "Tumbuh setelah perubahan batas menghapus desa pesisirnya dari peta resmi, Elara berguru kepada Bram Thornwood di Observatorium Kabut selama tujuh tahun mempelajari jalur hutan.",
        },
        arc: {
          startingState: "Murid yang berhati-hati dan selalu menunggu arahan Bram sebelum melangkah.",
          turningPoint: "Menerima Liontin Ambar meski tahu Kaelen sudah membuntutinya di balik kabut.",
          endingState: "Melangkah ke ambang pintu Arsip sebagai penjaga barunya.",
        },
        episodeState: {
          knowledge: "Mengetahui Kunci Ambar bereaksi terhadap Gerbang Akar Purba dan menduga Kaelen sudah menyusup ke Hutan Kabut.",
          emotion: "Tenang namun bertekad kuat meski memikul amanah baru dari Bram.",
          condition: "Waspada, jubah sedikit lembap oleh kabut senja, fisik bugar tanpa cedera.",
          outfit: "Jubah wol hijau sage berkerudung dengan gesper kuningan antik, tunik linen gading, tas kulit, liontin ambar bercahaya.",
        },
      },
      {
        key: "bram",
        name: "Bram Thornwood",
        identity: "Penjaga sepuh Menara Observatorium Kabut dan mantan kepala kartografer rimba.",
        appearance: "Pria awal 60-an berjanggut perak rapi, berkacamata kuningan bundar, mantel arsiparis hijau gelap bersulam emas, membawa tongkat kayu ek berujung kompas kuningan.",
        graphX: 160,
        graphY: 320,
        profile: {
          role: "Mentor · Penjaga Observatorium",
          goals: "Mewariskan Kunci Ambar kepada Elara sebelum penglihatannya benar-benar memudar.",
          fears: "Mengulangi kesalahan yang sama seperti saat ia mendidik Kaelen Voss.",
          charisma: "Wibawa lembut yang lahir dari puluhan tahun pengabdian sunyi.",
          speech: "Berbobot, tenang, kaya akan metafora peta dan arah angin.",
        },
        persona: {
          archetype: "Sang Bijak",
          summary: "Penjaga kawakan yang telah menyaksikan penguasa menulis ulang peta selama empat dekade dan tahu rahasia mana yang harus diselamatkan malam ini.",
          motto: "Peta baru disebut jujur ketika ia mengingat apa yang sengaja dihilangkan.",
          coreValues: ["Tanggung Jawab", "Kerendahan Hati", "Ingatan", "Ketelitian"],
          strengths: ["Hafal seluruh lorong akar hutan", "Integritas moral kokoh", "Ahli membaca astrolab"],
          flaws: ["Menyimpan rasa bersalah atas Kaelen", "Sering menyembunyikan bahaya demi melindungi Elara"],
          quirks: ["Mengelap kacamata kuningan sebelum menyampaikan kabar buruk", "Mengetuk tongkat kayu dua kali di ambang batu"],
          spectrum: {
            introvertExtrovert: 28,
            rationalEmotional: 34,
            cautiousImpulsive: 22,
            altruisticSelfish: 15,
            lawfulRebellious: 30,
          },
          motivations: "Memastikan Arsip Hijau Purba bertahan melampaui usianya dan ambisi Serikat Catatan Emas.",
          goals: "Menyiapkan Elara membuka ruang arsip tanpa mengulangi komprominya di masa lalu.",
          fears: "Pergi sebelum segel luar berpindah ke penjaga yang tepat.",
          internalConflict: "Masih berharap Kaelen suatu hari mengingat idealisme mereka dahulu.",
          greatestSecret: "Ia sengaja membakar peta jembatan timur lima tahun lalu demi memperlambat langkah Kaelen.",
          speechStyle: "Mantap, dalam, hemat pujian.",
          voiceTone: "Bariton dalam sedikit serak, hangat dan tenang",
          backstory: "Mantan Kepala Kartografer Dewan Dataran Tinggi yang mundur setelah diperintahkan menghapus tiga permukiman hutan, lalu menetap di Observatorium Kabut untuk menjaga Arsip.",
        },
        arc: {
          startingState: "Penjaga tertutup yang mencoba memikul ancaman Serikat Catatan Emas sendirian.",
          turningPoint: "Menyerahkan Liontin Ambar ke telapak tangan Elara dan mengungkap batas waktu tengah malam.",
          endingState: "Memercayakan lentera penjaga Arsip kepada generasi berikutnya.",
        },
        episodeState: {
          knowledge: "Mengetahui para Auditor Serikat Catatan Emas memberi Kaelen batas waktu hingga fajar untuk menemukan peta lembah asli.",
          emotion: "Khidmat dan waspada, diliputi rasa percaya penuh kepada Elara.",
          condition: "Penglihatan kian rabun dalam cahaya redup, bertumpu mantap pada tongkat kompas kayu ek.",
          outfit: "Mantel arsiparis hijau gelap berlapis bersulam emas, kacamata bulat kuningan, lentera minyak kuningan di sabuk.",
        },
      },
      {
        key: "kaelen",
        name: "Kaelen Voss",
        identity: "Pemburu relik penuh perhitungan yang dikontrak Serikat Catatan Emas untuk merebut peta perbatasan purba.",
        appearance: "Pria awal 30-an berwajah tegas dengan rambut gelap agak acak, janggut tipis, mata hijau kelabu tajam, mantel panjang hitam-pinus berkancing emas antik, tabung peta kuningan di bahu.",
        graphX: 600,
        graphY: 320,
        profile: {
          role: "Rival · Pemburu Relik",
          goals: "Membuntuti Elara menuju Arsip Hijau Purba dan merebut peta induknya sebelum fajar.",
          fears: "Dibuang oleh Serikat Catatan Emas jika kembali dengan tangan kosong.",
          charisma: "Tenang, sinis, dan berbahaya karena selalu persuasif.",
          speech: "Tajam, ironis, selalu dua langkah lebih maju.",
        },
        persona: {
          archetype: "Sang Rival Bayangan",
          summary: "Mantan murid brilian yang menganggap pengetahuan yang disembunyikan adalah kesia-siaan—dan bertekad menjual daya tawar Arsip ke penawar tertinggi.",
          motto: "Sejarah adalah milik siapa pun yang memegang perkamen saat matahari terbit.",
          coreValues: ["Ambisi", "Presisi", "Kemandirian", "Daya Tawar"],
          strengths: ["Pelacak ulung di hutan berkabut", "Cepat memecahkan sandi koordinat", "Peka membaca keraguan lawan"],
          flaws: ["Meremehkan kesetiaan dan empati", "Buta terhadap dampak hilangnya permukiman warga"],
          quirks: ["Memutar tutup tabung kuningan saat menunggu", "Tak pernah menyalakan lentera di dalam hutan"],
          spectrum: {
            introvertExtrovert: 54,
            rationalEmotional: 26,
            cautiousImpulsive: 46,
            altruisticSelfish: 80,
            lawfulRebellious: 72,
          },
          motivations: "Membeli kebebasannya sendiri dari Serikat Catatan Emas dengan menyerahkan incaran terbesar mereka.",
          goals: "Menguntit Elara melintasi hutan untuk menemukan lokasi pintu tersembunyi Arsip.",
          fears: "Selamanya menjadi pion suruhan para saudagar berpengaruh.",
          internalConflict: "Diam-diam menghormati keteguhan Elara dan menghindari melukainya secara langsung.",
          greatestSecret: "Ia diam-diam menyalin rute dagang utara dari Arsip untuk kepentingannya sendiri, bukan Serikat.",
          speechStyle: "Dingin, lugas, diselipi sindiran halus.",
          voiceTone: "Tenor rendah yang halus, terkendali dan tajam",
          backstory: "Pernah berguru kepada Bram sepuluh tahun lalu sebelum mencuri peta timur Observatorium ketika Bram menolak menerbitkannya, lalu membangun reputasi sebagai pemburu andalan Serikat.",
        },
        arc: {
          startingState: "Pemburu sabar yang mengawasi Observatorium dari balik pepohonan pinus senja.",
          turningPoint: "Melihat kilau cahaya ambar di jendela dan menyadari Bram telah menyerahkan kuncinya.",
          endingState: "Menyelinap diam-diam ke dalam kabut mengikuti jejak Elara menuju gerbang akar.",
        },
        episodeState: {
          knowledge: "Memastikan Kunci Ambar telah berpindah tangan dan melacak rute Elara menyusuri aliran Hutan Kabut.",
          emotion: "Dingin, penuh perhitungan, dan terkendali.",
          condition: "Prima, melangkah tanpa suara di balik kabut senja tanpa lentera.",
          outfit: "Mantel panjang hitam-pinus berkancing emas antik, jubah bahu gelap, sarung tangan tanpa jari, tabung peta kuningan.",
        },
      },
    ],
    relationships: [
      {
        source: "bram",
        target: "elara",
        label: "Mentor",
        reverseLabel: "Murid",
        category: "mentor",
        direction: "mutual",
        status: "active",
        strength: 5,
        description: "Bram membimbing Elara selama tujuh tahun di Observatorium Kabut dan memercayakan Liontin Resonansi Ambar kepadanya saat Serikat semakin mendekat.",
        moment: "Bram meletakkan liontin ambar bercahaya ke telapak tangan Elara di ruang baca berlilin.",
      },
      {
        source: "elara",
        target: "kaelen",
        label: "Rival Waspada",
        reverseLabel: "Target & Rival",
        category: "rival",
        direction: "mutual",
        status: "strained",
        strength: 4,
        description: "Keduanya mewarisi ketajaman kartografi Bram, namun Elara menjaga tempat yang terlupakan sementara Kaelen memburunya demi kekuasaan.",
        moment: "Kaelen mengamati Elara meninggalkan Observatorium lalu membuntutinya di balik kabut pinus.",
      },
      {
        source: "bram",
        target: "kaelen",
        label: "Mantan Guru",
        reverseLabel: "Mantan Murid",
        category: "enemy",
        direction: "mutual",
        status: "past",
        strength: 3,
        description: "Dahulu murid paling berbakat milik Bram, Kaelen memutus ikatan mereka setelah mencuri peta timur dan bergabung dengan Serikat Catatan Emas.",
        moment: "Bram memperingatkan Elara bahwa Kaelen dan Serikat akan mencapai ruang arsip sebelum tengah malam.",
      },
    ],
    locations: [
      {
        key: "crossing",
        name: "Jembatan Batu Ambar",
        description: "Jembatan batu melengkung berlumut dengan deretan lentera kuningan hangat di atas aliran sungai hutan berkabut saat senja.",
        space: "exterior",
        time: "Senja",
        mapX: 160,
        mapY: 260,
        placeProfile: {
          placeType: "landmark",
          summary: "Penyeberangan batu umum terakhir sebelum jalur menanjak ke rimba Observatorium yang tak terpetakan.",
          atmosphere: "Kabut senja dingin melayang di atas air gelap, diselingi pantulan emas hangat dari lentera kuningan.",
          architecture: "Lengkungan granit tua bertiang besi tempa yang dililit akar pakis berusia ratusan tahun.",
          history: "Dibangun para surveyor dataran tinggi sebagai patok nol mil untuk peta lembah barat.",
          secrets: "Batu kunci di bawah lengkungan tengah menyimpan ukiran kompas halus yang menunjuk ke lorong akar.",
          tags: ["jembatan", "lentera", "senja", "gerbang"],
        },
        linkedCharacters: ["elara", "kaelen"],
      },
      {
        key: "observatory",
        name: "Menara Observatorium Kabut",
        description: "Menara batu bundar berselimut ivy di atas kanopi pinus, bermahkota astrolab kuningan berputar dengan ruang baca hangat berlilin.",
        space: "interior",
        time: "Petang",
        mapX: 460,
        mapY: 135,
        placeProfile: {
          placeType: "castle",
          summary: "Tempat persembunyian Bram Thornwood di puncak bukit tempat koordinat bintang dan peta lembah terlarang disimpan.",
          atmosphere: "Beraroma lilin lebah, kayu aras tua, dan batu lembap hujan; cahaya ambar membasuh instrumen kuningan.",
          architecture: "Tangga batu melingkar menuju ruang kubah kayu-kuningan terbuka yang menghadap punggung hutan.",
          history: "Didirikan dua abad lalu sebagai menara pemetaan bintang sebelum diubah Bram menjadi pos penjaga Arsip.",
          secrets: "Pintu rahasia di bawah alas astrolab membuka jalur lorong akar langsung menuju Arsip Hijau Purba.",
          tags: ["observatorium", "astrolab", "ruang-baca", "lilin"],
        },
        linkedCharacters: ["bram", "elara", "kaelen"],
      },
      {
        key: "archive",
        name: "Perpustakaan Hutan Purba",
        description: "Akar pohon raksasa melingkari pintu batu keemasan yang memancarkan cahaya hangat di atas tangga berlumut dan kolam hutan tenang.",
        space: "exterior",
        time: "Malam",
        mapX: 770,
        mapY: 265,
        placeProfile: {
          placeType: "ruins",
          summary: "Perpustakaan tersembunyi dari batu dan kayu hidup yang menyimpan seluruh peta yang dihapus dari arsip resmi.",
          atmosphere: "Hening dan khidmat, hanya terdengar tetesan air dan dengung halus ukiran batu bercahaya emas.",
          architecture: "Jalinan akar pohon purba membentuk lengkungan katedral alami di atas ambang batu pahatan.",
          history: "Didirikan para kartografer rimba yang bersumpah takkan membiarkan satu permukiman pun dilupakan dua kali.",
          secrets: "Segel batu hanya terbuka bila kristal ambar beresonansi dengan seseorang yang menyebut nama asli tempat yang hilang.",
          tags: ["suaka", "akar-purba", "perpustakaan", "cahaya-emas"],
        },
        linkedCharacters: ["elara", "bram"],
      },
    ],
    locationConnections: [
      {
        source: "crossing",
        target: "observatory",
        label: "Jalur Punggung Lentera",
        reverseLabel: "Turunan ke Jembatan",
        category: "route",
        direction: "mutual",
        status: "open",
        travelTime: "20 menit mendaki",
        description: "Jalan setapak batu berlumut yang berkelok mendaki dari Jembatan Batu Ambar menembus hutan pinus berkabut menuju Observatorium.",
      },
      {
        source: "observatory",
        target: "archive",
        label: "Lorong Akar Rahasia",
        reverseLabel: "Kembali ke Observatorium",
        category: "secret",
        direction: "oneWay",
        status: "hidden",
        travelTime: "15 menit lewat tangga akar",
        description: "Jalur menurun tersembunyi di balik rumpun pakis yang menghubungkan bukit Observatorium langsung ke tangga Arsip.",
      },
    ],
    worldRecords: [
      {
        key: "style",
        kind: "style",
        title: "Panduan Visual: Sinema Kanopi Senja",
        description: "Sinema fantasi modern anamorfik 35mm dengan hijau pinus pekat, lentera emas antik, kabut senja sabak, dan aksen gading.",
        details: {
          medium: "Sinema live-action fantasi anamorfik 35mm",
          palette: "Hijau zamrud pinus, emas antik, abu senja, putih gading",
          lighting: "Lentera kuningan hangat berpadu cahaya senja berkabut sejuk",
          aspectRatio: "16:9",
        },
        profile: {
          overview: "Panduan kontinuitas visual yang menjaga seluruh shot Arsip Hijau Purba tetap realistis, hangat, dan sinematis.",
          tags: ["visual-bible", "sinema", "palet", "kontinuitas"],
          sections: {
            artDirection: "Fantasi modern membumi dengan batu berlumut, jubah wol tebal, instrumen kuningan ukir, dan arsitektur hutan hidup.",
            colorPhilosophy: "Hijau hutan dalam dan bayangan arang dipadukan emas madu hangat; hindari sepenuhnya warna ungu atau neon.",
            lightingRules: "Sumber cahaya praktis dari lentera dan liontin ambar diseimbangkan dengan cahaya tepi kabut senja sejuk.",
            cameraLanguage: "Gerakan kamera pelan terukur, shot pembuka atmosferik lebar, serta close-up intim pada tangan dan mata.",
            textureMaterials: "Granit basah berlumut, wol tenun tebal, kuningan antik teroksidasi, perkamen tua, dan ambar tembus cahaya.",
            avoidList: "Tanpa sinar sihir ungu, tanpa logam futuristik mengilap, tanpa tipografi atau properti modern.",
          },
          secrets: "",
          continuityNotes: "Liontin ambar Elara menghangat dan berpendar lembut setiap kali mendekati ukiran batu Arsip.",
        },
        linkedCharacters: ["elara", "bram", "kaelen"],
        linkedLocations: ["crossing", "observatory", "archive"],
      },
      {
        key: "pendant",
        kind: "prop",
        title: "Liontin Resonansi Ambar",
        description: "Tetesan resin pinus fosil purba berbalut kuningan ukir yang berpendar hangat saat mendekati ukiran pintu Arsip.",
        details: { material: "Ambar fosil & kuningan ukir" },
        profile: {
          overview: "Kunci hidup pembuka segel luar Arsip Hijau Purba yang diwariskan turun-temurun antar Penjaga.",
          tags: ["kunci", "ambar", "artefak", "properti-utama"],
          sections: {
            appearanceMaterial: "Ambar madu seukuran ibu jari berisi serat pakis purba, dibingkai kait kompas kuningan antik pada tali kulit kepang.",
            originMaker: "Ditempa para Kartografer Pertama dari getah pohon jantung Arsip.",
            capabilities: "Memancarkan pendar emas hangat di dekat ukiran batu Arsip asli dan membuka pintu gerbang luar.",
            currentCustodian: "Diserahkan dari Bram Thornwood kepada Elara Vance saat senja di Episode 1.",
            vulnerabilities: "Meredup bila dibawa oleh seseorang yang berniat menghancurkan atau memperjualbelikan ingatan.",
          },
          secrets: "Menyimpan peta bintang mikroskopis yang hanya tampak bila ditembus langsung cahaya lentera.",
          continuityNotes: "Selalu dikenakan dengan tali kulit tipis; berpendar emas hangat terang pada Shot 2 dan Shot 5.",
        },
        linkedCharacters: ["elara", "bram"],
        linkedLocations: ["observatory", "archive"],
      },
      {
        key: "power",
        kind: "power",
        title: "Memori Kartografi",
        description: "Resonansi halus yang memungkinkan penjaga dan kunci ambar merasakan jalur yang dihapus, ambang tersembunyi, dan nama tempat terlupakan.",
        details: { source: "Resonansi ambar hutan purba" },
        profile: {
          overview: "Sistem sihir tenang dan membumi yang berakar pada ingatan serta geografi, bukan ledakan energi.",
          tags: ["resonansi", "ingatan", "sistem-sihir"],
          sections: {
            origin: "Lahir dari ratusan tahun para kartografer menanamkan ingatan desa terancam ke dalam batu akar dan resin ambar.",
            mechanics: "Menyentuhkan ambar beresonansi ke pahatan batu membangkitkan cahaya emas lembut dan menampakkan aksara tersembunyi.",
            tiers: "1) Hangat lembut di dekat penanda · 2) Membaca aksara menyala · 3) Membuka segel pintu suaka.",
            costsLimits: "Tidak bisa menciptakan jalan baru atau menyerang—hanya menyingkap apa yang sungguh pernah ada.",
            taboosRisks: "Memaksa resonansi demi keserakahan akan meretakkan kristal ambar secara permanen.",
          },
          secrets: "Seluruh jaringan akar Arsip Hijau Purba adalah peta hidup dari setiap permukiman yang pernah dihapus.",
          continuityNotes: "Jaga efek visual tetap halus: cahaya emas hangat dan partikel debu melayang, tanpa petir atau warna ungu.",
        },
        linkedCharacters: ["elara", "bram"],
        linkedLocations: ["archive"],
      },
      {
        key: "guild",
        kind: "organization",
        title: "Serikat Catatan Emas",
        description: "Sindikat pelabuhan berpengaruh yang mendanai atlas resmi—sekaligus diam-diam membeli atau menghapus sejarah perbatasan yang menghalangi mereka.",
        details: { base: "Bursa Pelabuhan Dataran Tinggi" },
        profile: {
          overview: "Faksi antagonis utama yang mendanai Kaelen Voss untuk merebut arsip survei lahan asli milik Arsip Hijau Purba.",
          tags: ["faksi", "antagonis", "sindikat"],
          sections: {
            purpose: "Memonopoli kartografi resmi dan akta lahan dengan melenyapkan catatan sejarah yang bertentangan.",
            structure: "Dipimpin tujuh Auditor anonim yang menyewa pemburu lapangan independen seperti Kaelen Voss.",
            headquarters: "Gedung batu kapur megah yang menghadap jalur pelayaran selatan.",
            resources: "Cadangan perak melimpah, kurir pribadi, dan pengaruh besar atas pembuat peta kerajaan.",
            alliesRivals: "Lawan ideologis bebuyutan Observatorium Kabut dan para Penjaga Arsip.",
          },
          secrets: "Tiga konsesi kayu paling menguntungkan berdiri di atas lembah yang akta aslinya terkunci di dalam Arsip.",
          continuityNotes: "Dikenali lewat mantel gelap berpotongan rapi dengan kancing emas antik dan tabung peta kuningan tersegel.",
        },
        linkedCharacters: ["kaelen"],
        linkedLocations: ["crossing"],
      },
      {
        key: "lore",
        kind: "lore",
        title: "Peta-Peta yang Dihapus",
        description: "Legenda tujuh lembah dataran tinggi yang lenyap dari peta resmi—hanya tersimpan di balik dinding akar Arsip Hijau Purba.",
        details: { era: "Piagam Kartografi Kedua" },
        profile: {
          overview: "Mitos inti penggerak cerita: ketika suatu tempat hilang dari semua peta, ingatannya hanya bertahan di dalam Arsip.",
          tags: ["mitos", "sejarah", "misteri-utama"],
          sections: {
            coreMyth: "Tujuh permukiman hutan menghilang dari atlas resmi dalam semalam, namun lentera tua masih menyala di jalan menuju ke sana.",
            originSource: "Tercatat di pinggir catatan Bram dan diceritakan berbisik oleh para penjaga lentera di Jembatan Batu Ambar.",
            symbolsSigns: "Kompas delapan penjuru yang terukir di dalam jalinan akar pakis.",
            culturalImpact: "Para pelancong meletakkan sejumput resin pinus di jembatan batu untuk menghormati jalan yang tak lagi digambar.",
            hiddenTruth: "Ketujuh lembah itu tak pernah ditinggalkan—Arsip menyimpan perjanjian asli yang membuktikan hak warganya.",
          },
          secrets: "Kampung halaman Elara adalah lembah ketujuh yang tercatat di ruang terdalam Arsip.",
          continuityNotes: "Menjadi jangkar emosional di balik peringatan Bram dan dialog penutup Elara.",
        },
        linkedCharacters: ["elara", "bram", "kaelen"],
        linkedLocations: ["crossing", "observatory", "archive"],
      },
    ],
    worldRelations: [
      { from: "pendant", to: "power", label: "Menyalurkan", notes: "Liontin Ambar memfokuskan Memori Kartografi untuk membuka segel batu." },
      { from: "guild", to: "lore", label: "Membungkam", notes: "Serikat Catatan Emas berupaya mengubur Peta-Peta yang Dihapus selamanya." },
      { from: "pendant", to: "lore", label: "Membuka", notes: "Hanya liontin ini yang dapat membuka ruang penyimpanan tujuh lembah yang hilang." },
    ],
    shots: [
      {
        sceneIndex: 0,
        title: "Senja di Jembatan Batu Ambar",
        action: "Shot lebar pembuka saat Elara berjalan dari kiri ke kanan melintasi jembatan batu berlentera menuju siluet Menara Observatorium Kabut.",
        camera: "Wide establishing slow dolly-in · 35mm anamorfik",
        durationMs: 5500,
        character: "elara",
        withProp: false,
      },
      {
        sceneIndex: 1,
        title: "Menara Observatorium dari Punggung Bukit",
        action: "Elara berdiri di punggung bukit menghadap observatorium batu berselimut ivy di kejauhan, dengan cahaya hangat pintunya terlihat di seberang lembah berkabut.",
        camera: "Eksterior wide shot · dari belakang Elara",
        durationMs: 5000,
        character: "elara",
        withProp: false,
      },
      {
        sceneIndex: 1,
        title: "Peringatan Bram",
        action: "Di ruang baca Observatorium berlilin hangat, Bram dengan serius menurunkan Liontin Resonansi Ambar bercahaya ke telapak tangan Elara.",
        camera: "Medium two-shot hangat · slow push-in",
        durationMs: 6500,
        character: "bram",
        withProp: true,
        dialogue: {
          speaker: "Bram Thornwood",
          text: "Ambil ini, Elara. Cahayanya akan menuntunmu melewati Hutan Kabut.",
          startMs: 1000,
          endMs: 5600,
        },
      },
      {
        sceneIndex: 1,
        title: "Tekad Elara",
        action: "Match-on-action medium close-up saat Elara menangkup liontin ambar bercahaya di dadanya lalu menoleh waspada ke jendela berkabut.",
        camera: "Intimate medium close-up · slow 4% push-in",
        durationMs: 5000,
        character: "elara",
        withProp: true,
        dialogue: {
          speaker: "Elara Vance",
          text: "Aku akan menemukan jalannya. Aku tidak takut.",
          startMs: 1000,
          endMs: 4300,
        },
      },
      {
        sceneIndex: 1,
        title: "Bayangan di Balik Kabut",
        action: "Di luar di antara pinus senja berkabut, Kaelen berdiri di kanan batang pinus mengawasi arah bukit Observatorium dengan tabung peta, lalu melangkah ke bayangan.",
        camera: "Medium shot muram · drift halus terkendali",
        durationMs: 6500,
        character: "kaelen",
        withProp: false,
        dialogue: {
          speaker: "Kaelen Voss",
          text: "Bintang-bintang sudah pada posisinya, Elara. Mari kita lihat ke mana kau menuntun kami.",
          startMs: 900,
          endMs: 6300,
        },
      },
      {
        sceneIndex: 2,
        title: "Menyusuri Aliran Hutan Kabut",
        action: "Shot jembatan perjalanan: Elara melangkah cepat menyusuri tepi aliran sungai hutan berlumut sambil mendekap buku catatannya menuju lorong akar.",
        camera: "Medium-wide forest tracking shot",
        durationMs: 5500,
        character: "elara",
        withProp: false,
      },
      {
        sceneIndex: 2,
        title: "Gerbang Akar Purba",
        action: "Shot mengikuti sudut rendah saat Elara menaiki tangga batu basah menuju pintu batu keemasan Arsip dan tangannya meraih liontin di kerah jubahnya.",
        camera: "Low-angle upward tracking shot",
        durationMs: 6500,
        character: "elara",
        withProp: false,
      },
      {
        sceneIndex: 2,
        title: "Resonansi Kunci Ambar",
        action: "Match-on-action close-up saat jari Elara mengangkat liontin ambar bercahaya dari kerah jubahnya, menerangi ambang gerbang purba.",
        camera: "Intimate close-up · slow 5% push-in",
        durationMs: 6500,
        character: "elara",
        withProp: true,
      },
    ],
    titles: {
      openingTitle: "ARSIP HIJAU PURBA",
      observatoryLowerThird: "OBSERVATORIUM KABUT · SENJA",
      archiveLowerThird: "PERPUSTAKAAN HUTAN PURBA",
      closingCard: "Episode 1 · Bersambung",
    },
  },
};
