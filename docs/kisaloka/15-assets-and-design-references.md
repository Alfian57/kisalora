# Asset Manifest & Design References

This package contains original AI-generated raster assets and layout concept images. The approved original logo is preserved byte-for-byte from earlier branding. The new images were generated using the built-in image generation tool (not external stock) and are not actual screenshots of a working app. Production artwork or trademarks must still be independently reviewed for rights/brand clearance. No real people or proprietary game assets intentionally depicted.

## Manifest
| Path (relative to kit root) | Intended use |
|---|---|
| assets/brand/kisalora-logo-approved.png | Original approved horizontal brand lockup, exact primary source |
| assets/brand/kisalora-app-icon.png | Square generated derivative, favicon/app social avatar (derive required sizes during implementation) |
| assets/marketing/hero-forest-portal.png | Original portal hero artwork for the first landing direction |
| assets/marketing/elara-observatory.png | Wide landing hero illustration of Elara facing a distant observatory |
| assets/marketing/video-references/observatory-portrait.png | Portrait hero and first frame for a future vertical loop |
| assets/marketing/elara-study.png | Costume and pose studies for pre-production |
| assets/marketing/archive-edit.png | Editing table with prints of the Forest Library sequence |
| assets/mockups/landing-desktop.png | Desktop landing layout concept: nav, hero, feature preview |
| assets/mockups/dashboard-desktop.png | Studio overview layout concept |
| assets/mockups/character-studio-desktop.png | Character editor and reference approval UX reference |
| assets/mockups/storyboard-desktop.png | Storyboard, context inspector, model/cost and warning layout |
| assets/demo/elara-character-sheet.png | Six-panel original fictional adult character reference art (use full sheet or derive individual thumbnails in application) |
| assets/demo/verdant-archive-location.png | Original forest-library environment, demo universe cover and shot reference |
| assets/demo/elara-library-approach.png | Storyboard illustration of Elara climbing the Forest Library steps |
| assets/demo/elara-amber-pendant.png | Storyboard close-up of Elara's pendant and cloak |
| assets/demo/peregrine-station-cover.png | Original sci-fi coastal station, sample universe cover, genre variety |

## Usage
- Copy only actual brand/marketing/demo images into suitable public assets or private seed storage when building. Convert web-served illustrations to responsive optimized WebP/AVIF and use next/image (verify quality). Retain original PNG sources and aspect ratios for assets kept in this kit; use object-fit with meaningful crops. Do not put private real user uploads under public/.
- Mockups are instructions, not shipped page images. Build live React markup, real font and CSS tokens, responsive states, keyboard controls. Mockup text, buttons, sample counts and limits are illustrative: **the dashboard mockup incorrectly shows 100 GB storage**, which must be replaced with correct plan/server data; no fabricated user count, testimonials or statistics.
- The landing uses two silent observatory encodes from the same 1280×720 source. Wide viewports use `public/marketing/elara-observatory-desktop.mp4` to preserve more detail, and smaller viewports use `elara-observatory-loop.mp4`. A WebP poster shows the first frame during loading. Portrait screens up to 3:4 start with the [vertical observatory still](../assets/marketing/observatory-portrait.md) and offer playback on demand.
- The scroll-driven storyboard plays the three creator-supplied clips in `public/marketing/films/s01.mp4` through `s03.mp4`. These web copies use the original take lengths and omit audio.
- The public landing storyboard combines the original location illustration with two ImageGen stills derived from the Elara sheet and Forest Library art. The web copies are under `public/demo/` as WebP.
- Each landing placement has its own media. The opening uses clip `v01.mp4`. The three `shot-s01.webp` through `shot-s03.webp` thumbnails come from the four-second mark of the corresponding storyboard clips. Production uses the Elara costume study, clip `v02.mp4` and the editing table with prints of the same shots. The closing section uses clip `v03.mp4`. The three silent 720p encodes, their posters and the new WebP artwork are under `public/marketing/landing/`. See the [current artwork references and prompts](../assets/marketing/observatory-portrait.md).
- The Elara character sheet is a composite reference illustration, not six actual individual provider jobs; demo can use one approved sample sheet, or derive separate views as seed media and label as fictional demo. Show actual uploaded/generated file versions in app. Do not guarantee generated outputs will match.
- App icon: verify legibility and clear space in 32/48/180/192/512px variants. Approved logo uses solid deep forest backdrop. Attempted transparent derivatives were not clean; they have not been included. A production-ready transparent SVG/PNG will need a careful trace/conversion and comparison to approved source. Don't reinterpret icon or use the impure mockup logo as master.
- On a light background, approved logo needs forest container or a future reviewed dark-wordmark variant. Use correct contrast.
- All image rights/trademark and product name clearance remain pending. No licenses for third-party brands/assets are implied.
 
## Demo seed content
Universe: The Verdant Archive, "A living library of lost worlds." Character: Elara, adult 27, warm brown skin, short dark wavy hair, sage forest cloak, bronze clasp, cream shirt, trousers, brown boots, satchel and amber pendant. Location: Forest Library (exterior ancient tree roots and golden doorway). Story: The Archive Reveals. Scene 01 The hidden library; shots establishing (5s), approach (5s), pendant close-up (5s). Scene 02 Inside the archive. Use typed prop state test (pendant present → unexplained absent). Use placeholder licensed voice ID only in mock, no actual speech required. Second demo universe Peregrine Station: remote research outpost on a rocky coastal planet. Demo seed should respect plan limits or explicitly assigned Creator plan. Fake numbers in mockups must not become seeded counts.
 
## Generation prompt set (reproducible direction)
Original approved logo: "Premium modern fantasy; single horizontal gold geometric arched portal with open-book base and four-point spark, ivory Kisalora serif wordmark, flat deep forest background, no gradient/texture/purple." Built-in image generation; approved source fixed.
App icon: "Isolate approved gold portal/book/spark emblem, square deep forest #10251F, flat antique gold #D6B56E, generous clear space, no text."
Hero: "Wide cinematic enchanted woodland, simple stone arch portal at right opening into golden valley and mountains; dark low-detail forest on left for live copy, atmospheric realistic photography-inspired fantasy, no text/people/purple."
Elara sheet: "Same original fictional adult heroine in six separated studio panels: front, 3/4, profile, back, neutral face, determined expression; warm brown skin, short wavy dark hair, sage cloak with brass clasp, cream shirt, satchel, amber pendant, neutral ivory backdrop, consistent identity, no text."
Verdant Archive: "Ancient library carved into giant tree roots, moss stone stairs, warm golden gateway, stream and ferns, cinematic realistic fantasy, no text/people."
Peregrine Station: "Original near-future research station overlooking rocky green coast, domes and antennas, distant planet, golden daylight, no purple/text."

The two storyboard stills were made with the built-in ImageGen tool using `elara-character-sheet.png` as Image 1 and `verdant-archive-location.png` as Image 2:

- **Elara approaches the library.** Use case: illustration-story. Derive a NEW cinematic establishing-medium storyboard shot, landscape 16:9, for Kisalora's fictional The Verdant Archive. Image 1 is character design and costume reference, image 2 is location composition and lighting reference. Composite the exact fictional adult archivist Elara, from rear three-quarter, walking uphill on the mossy stone stairs toward the forest library's warm doorway. Same short dark wavy hair, embroidered olive-sage wool cloak, diagonal brown leather satchel, cream collared shirt, brown boots, antique gold palette. Elara centered left of the doorway with legible silhouette, entire frame set among roots of the monumental ancient tree in the reference. Moody photorealistic fantasy cinematography, amber sunlight and deep greens. A single full-bleed landscape film still, text-free, no UI, no borders or letterbox, no logos, no additional people, no violet.
- **Amber pendant detail.** Use case: illustration-story. Derive a NEW cinematic insert storyboard shot, landscape 16:9, for fictional The Verdant Archive. Image 1 is character, accessory and material reference; use especially the bottom middle Elara panel, image 2 is forest lighting reference. Single tight close-up of the small oval teardrop warm-amber pendant on a fine dark metal chain resting naturally on Elara's ivory linen collar between her sage embroidered cloak and circular bronze cloak clasp; a diagonal brown leather satchel strap at the lower edge. Pendant center frame and recognizable; no hands and no face, let everything outside chest area fall softly out of focus. Warm light from the Forest Library door catches the engraved metal, natural wool and translucent amber. Rich forest green, ochre, ivory, earthy chiaroscuro, realistic cinematic photo still. No text, UI, labels, borders, logos, or letterbox.

The current landing art was made with built-in ImageGen using the character sheet as Image 1:

- **Observatory.** Use case: stylized-concept. Create a new widescreen 16:9 photoreal cinematic still for Kisalora, a creative worldbuilding studio. Image 1 is costume and character reference only. View from slightly elevated behind a lone small adult archivist Elara in sage cloak, dark short curls and leather satchel, standing near the center of an exposed rocky ridge and looking toward a far ancient observatory on a distant rock pinnacle. Foreground shadowed basalt shelf with dry grass and wrinkled stone, deep atmospheric valley and dramatic towering backlit clouds right of center, brief break of warm gold sunlight casting a diagonal beam through dust, blue-black charcoal sky on upper left. Atmosphere like live-action 35mm film with subtle grain and restrained gold/umber/sage grading. Subject remains in central 35% of frame and above bottom third so it survives narrow mobile crops. Lower third falls into shadow to support pale text overlaid later. Bright golden cloud edges and a readable view to the horizon, honest light and materials. Storyful sense of scale, painterly realism, no laptop, no modern technology, no treetunnel, no magical neon portal, no collage, no text or logos, no UI, no inset border or letterbox.
Landing concept references approved logo + actual hero + demo art: "Premium modern fantasy landing screenshot with deep forest nav, ivory serif tagline Every world begins with a story., gold CTA Create your first world, soft ivory feature preview; generous whitespace, no fake social proof."
Dashboard concept references approved logo + demo art: "Warm ivory productivity dashboard, forest sidebar, gold New universe button, Your universes gallery, Continue working and usage; accessible SaaS, no RPG ornament."
Character concept references approved logo + Elara: "Character Studio references tab, six consistent labeled approved reference views, identity and outfit inspector, Upload reference, Generate kit · 60 credits, compact forest sidebar."
Storyboard concept references Character Studio + Elara and forest library: "The Archive Reveals, three 5s shots establishing/approach/pendant, scene list, right shot inspector with approved refs, continuity warning and 50-credit video quote."
These prompts state creative direction; exact pixel output is not deterministic and reference mockups take priority over regeneration.

### Isolated amber pendant

Built-in ImageGen used `assets/demo/elara-amber-pendant.png` as the reference. The optimized WebP preserves the generated alpha channel.

> Use case: background-extraction. Create one high-fidelity transparent cutout for Kisalora's scroll-driven film website from the attached reference. Isolate and reconstruct only the hanging amber teardrop pendant, including the small antique brass bezel, round connector and engraved leaf-pattern bail shown in the reference. Match the precise teardrop silhouette, natural amber inclusions, warm reflections and slightly off-center three-quarter angle. Omit the long chain, round tree brooch, clothes, skin, scene and any cast shadow outside the object. Center the entire single pendant in a portrait canvas with a small transparent margin. Photorealistic prop photography. Actual transparent alpha around every edge, no backdrop, text, or watermark.
