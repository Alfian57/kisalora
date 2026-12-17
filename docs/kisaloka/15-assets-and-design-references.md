# Asset Manifest & Design References

This package contains original AI-generated raster assets and layout concept images. The approved original logo is preserved byte-for-byte from earlier branding. The new images were generated using the built-in image generation tool (not external stock) and are not actual screenshots of a working app. Production artwork or trademarks must still be independently reviewed for rights/brand clearance. No real people or proprietary game assets intentionally depicted.

## Manifest
| Path (relative to kit root) | Intended use |
|---|---|
| assets/brand/kisalora-logo-approved.png | Original approved horizontal brand lockup, exact primary source |
| assets/brand/kisalora-app-icon.png | Square generated derivative, favicon/app social avatar (derive required sizes during implementation) |
| assets/marketing/hero-forest-portal.png | Actual text-free landing hero illustration; right-weighted portal, dark left copy area |
| assets/mockups/landing-desktop.png | Desktop landing layout concept: nav, hero, feature preview |
| assets/mockups/dashboard-desktop.png | Studio overview layout concept |
| assets/mockups/character-studio-desktop.png | Character editor and reference approval UX reference |
| assets/mockups/storyboard-desktop.png | Storyboard, context inspector, model/cost and warning layout |
| assets/demo/elara-character-sheet.png | Six-panel original fictional adult character reference art (use full sheet or derive individual thumbnails in application) |
| assets/demo/verdant-archive-location.png | Original forest-library environment, demo universe cover and shot reference |
| assets/demo/peregrine-station-cover.png | Original sci-fi coastal station, sample universe cover, genre variety |

## Usage
- Copy only actual brand/marketing/demo images into suitable public assets or private seed storage when building. Convert web-served illustrations to responsive optimized WebP/AVIF and use next/image (verify quality). Retain original PNG source images and aspect ratios; use object-fit with meaningful crops. Do not put private real user uploads under public/.
- Mockups are instructions, not shipped page images. Build live React markup, real font and CSS tokens, responsive states, keyboard controls. Mockup text, buttons, sample counts and limits are illustrative: **the dashboard mockup incorrectly shows 100 GB storage**, which must be replaced with correct plan/server data; no fabricated user count, testimonials or statistics.
- Hero: dark overlay on left, portal right, responsive layout; avoid cropping portal on mobile, choose separate stacked image if needed. No baked-in text (live UI).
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
Landing concept references approved logo + actual hero + demo art: "Premium modern fantasy landing screenshot with deep forest nav, ivory serif tagline Every world begins with a story., gold CTA Create your first world, soft ivory feature preview; generous whitespace, no fake social proof."
Dashboard concept references approved logo + demo art: "Warm ivory productivity dashboard, forest sidebar, gold New universe button, Your universes gallery, Continue working and usage; accessible SaaS, no RPG ornament."
Character concept references approved logo + Elara: "Character Studio references tab, six consistent labeled approved reference views, identity and outfit inspector, Upload reference, Generate kit · 60 credits, compact forest sidebar."
Storyboard concept references Character Studio + Elara and forest library: "The Archive Reveals, three 5s shots establishing/approach/pendant, scene list, right shot inspector with approved refs, continuity warning and 50-credit video quote."
These prompts state creative direction; exact pixel output is not deterministic and reference mockups take priority over regeneration.
