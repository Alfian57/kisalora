# Kisalora · Prompt video untuk landing page

Gunakan satu gambar referensi sebagai frame pertama setiap video. Pilih 16:9, durasi 5 detik, tanpa audio, dan 1080p atau lebih tinggi jika tersedia. Jika generator menyediakan kontrolnya, gunakan penguncian kamera, gerakan rendah, dan kemiripan referensi tinggi. Simpan hasil di root proyek agar dapat dioptimalkan sebelum dipasang.

Versi web yang terpasang sekarang berada di `public/marketing/landing/v01.mp4` sampai `v03.mp4`.

## V01 · The Archivist's Reading Room

- Slot di landing page: Dari storyboard ke klip
- Referensi: [v01.png](video-references/v01.png)
- Nama video: `v01.mp4`

```text
Use v01.png as the exact first frame of one five-second, silent, landscape 16:9 shot. Mount the camera on a locked tripod and hold the original framing, focal length, focus, exposure, and perspective from start to finish. Keep every visible shelf, root, book, window, furnishing, and shadow in its original place. The open folio remains flat and its pages stay still. Animate only a few already-visible dust particles drifting slowly through the single existing shaft of light. Keep the daylight steady. Preserve the original set and composition in the final frame.
```

## V02 · Elara beside the stream

- Slot di landing page: Alur produksi · Produksi
- Referensi: [v02.png](video-references/v02.png)
- Nama video: `v02.mp4`

```text
Use v02.png as the exact first frame of one five-second, silent, landscape 16:9 shot. Lock the camera on the original side-profile composition. Elara stays on the same spot, looking in the same direction. Preserve her face, hair, cloak, satchel, pose, and hand placement. The field journal stays closed, held against her chest with the same grip. Animate only a natural slow current in the existing stream and a faint, physically plausible movement at the already visible edge of her cloak. Keep every rock, tree, and prop fixed. Hold the lighting, framing, and focus through the final frame.
```

## V03 · The Bridge at Blue Hour

- Slot di landing page: Penutup
- Referensi: [v03.png](video-references/v03.png)
- Nama video: `v03.mp4`

```text
Use v03.png as the exact first frame of one five-second, silent, landscape 16:9 shot. Lock the camera and keep the bridge, stone post, lantern, trees, and shoreline fixed in their reference positions. Preserve the single lantern at a steady brightness. Animate only tiny ripples moving downstream in the existing water, with a correspondingly subtle distortion in its reflection. Keep any existing mist low and very slow. Maintain the blue-hour exposure, camera angle, focus, and composition through the last frame.
```

## Negative prompt

Gunakan untuk ketiga video bila generator menyediakan kolom negative prompt.

```text
Camera pan, tilt, zoom, orbit or dolly, viewpoint change, rack focus, cuts, transitions, camera shake, opening or closing doors, newly revealed room, altered floor plan, moving furniture, turning pages, object appearance or disappearance, duplicate props, extra people, facial or costume drift, changing fingers or grip, levitating objects, deformation, flicker, exposure pulsing, text, logos, black bars.
```

## Pembuatan gambar

Gambar dibuat dengan ImageGen bawaan. Berikut prompt untuk membuat frame referensi dan ilustrasi yang dipakai di landing page.

- **card-close-up**: Illustration-story for a film storyboard close-up thumbnail. Create a new wide 16:9 cinematic macro insert using the attached image only as the design reference for Elara’s small amber teardrop pendant. The single amber pendant rests naturally on deep forest-green embroidered wool beside the blurred edge of a weathered paper folio. View it from a low oblique angle, with the antique brass bezel and leaf-engraved bail touching the textile and a short section of the same chain trailing out of focus. Place the pendant near 63% from the left and vertically centered, fully within the middle third of the image height so that it remains legible in a very wide crop. Keep the left half dark and uncluttered for a caption. The focal point is the warm amber and the tangible wool, not a person. Soft shafts of natural golden light, tactile photorealism, muted moss green shadows, cinematic shallow depth of field. No hands, face, round brooch, duplicate objects, legible writing, graphics, borders, watermark or stylized sparkle icons.

- **v02, penyempurnaan frame**: Use case: precise-object-edit. This is an AI-generated, fictional movie frame for a commercial-free landing page. Correct the small stray four-point shape in the bottom-right foliage by replacing that tiny patch with naturally matching dark moss, leaves and soil from its surroundings. Preserve the frame and 16:9 aspect ratio, exact position and appearance of Elara, her head, hands, boots, closed journal, satchel, clothing, the stream, trees, foliage, camera framing, lighting, color and texture. Keep the edit absolutely local. Deliver a clean photoreal cinematic image with all natural scene content and no graphic symbols, logos, signature, lettering, border or sparkles anywhere.

- **v01**: Illustration-story, new landscape 16:9 cinematic first frame for a video. The reference is architecture and materials inspiration only. Create a distinctly new composition, entirely inside the Verdant Archive forest library at dawn, shot diagonally between tall dark timber bookcases wrapped around living roots. One open parchment folio rests flat on a heavy oak reading table in the center. Unchanging golden light from one high arched leaded window cuts across the table and catches a few fine dust motes. Layered cool forest-green shadow, amber and warm wood. Photoreal modern fantasy, quiet and inviting, 35mm film framing, no exterior entrance in view, no characters, no text, no active magic, no letterbox. All objects physically stable, with the table, book and image focus legible in the center crop.

- **v02**: Illustration-story, create a new landscape 16:9 cinematic first frame for a video with the fictional adult Elara from the reference sheet. The sheet is identity, wardrobe and prop reference only, no grid or studio backdrop. A new camera perspective: medium side-profile shot along a mossy riverbank in a shadowy forest glade. Elara stands still, both feet planted on ground, looking across the flowing stream with her closed brown field journal held securely against her chest. Face, short dark wavy hair, embroidered sage cloak, ivory shirt and brown leather satchel match the reference. Elara is centered slightly to the right, with the river visible in the central crop. Soft green shade, a fine warm raking edge of daylight, cool water reflections. Photo-real live-action fantasy, 35mm lens, composed and tactile. No door, library steps, additional people, text, logo, collage, or letterbox.

- **v03**: Illustration-story. Generate a distinct landscape 16:9 first frame for Kisalora’s closing landscape clip. Use the reference solely for ancient forest materials and restrained photoreal cinematic style. A low wide view along a calm forest river at blue hour, with one elegant mossy stone footbridge crossing the river in the middle distance on the right. A single small antique lantern hangs from a fixed stone post near the bridge and reflects softly on the water. Deep spruce shade and negative space on the left two fifths for webpage text, the bridge and lantern are right of center but within the center-safe crop. Mist is thin and close to the water, blue-green shadows and subtle antique gold, no purple. A scene of quiet anticipation, high-end live-action fantasy cinematography. No people, buildings, doors, floating props, letters, UI, or letterbox.

- **card-wide**: Illustration-story website shot thumbnail, landscape 16:9. Create a new exterior establishing shot of the fictional Verdant Archive from across a dark forest pond. Reference is architecture and world style only. Far in the middle distance a giant ancient tree cradles the tiny warm library doorway on a mossy bluff; use a much wider composition than the reference, foreground still water reflecting the canopy and thin cool morning mist against the trees. Distinct silhouette of monumental roots, boughs framing the top, no close-up stone steps. Center the warm distant landmark for tight thumbnail crops. Restrained green and antique gold, photoreal cinematic shot. No people, text, borders, UI, or collage.

- **card-medium**: Illustration-story website shot thumbnail, landscape 16:9. Use the character sheet as reference for fictional adult Elara's identity, amber pendant, grey-green embroidered wool cloak and worn satchel. New cinematic medium shot from a front three-quarter direction with Elara moving quietly between towering woodland roots, her face and posture visible in profile as she turns her gaze toward a small patch of warm light. Foreground ferns and moss, shallow natural focus, central framing suitable for thumbnails. Keep her face and wardrobe consistent. Deep forest green and soft warm light, live-action photoreal style. No riverbank, archway, stone steps, fantasy effects, other people, text, or borders.

- **post**: Photoreal editorial movie-production artwork for a landscape 16:9 website panel. New scene from above: close view of a worn walnut editing table lit by one amber desk light, a physical black 35mm contact strip with distinct tiny landscape exposures laid diagonally beside three neatly arranged ivory-edged scene prints, a short gold pencil and one corner of an olive linen fabric. This is a fine-art still life about reviewing a cut. Keep the prints and central objects mainly in the middle and on the right so a responsive center crop retains them; deep near-black forest shade at left for webpage copy. Real analog textures, restrained amber light, no people, writing, words, arrows, logos, interface, collage border, or digital screens. Use the reference only for the palette and tactile character of the fictional setting, do not reproduce or paste its contents.
