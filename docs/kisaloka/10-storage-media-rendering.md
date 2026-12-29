# Storage, Media Pipeline & Export

## Storage decision: Strictly Mutually Exclusive Dual Storage (`local` vs `s3`)
Kisalora supports **two strictly mutually exclusive runtime storage backends** selected by `STORAGE_BACKEND` (`local` default, or `s3`), unified through `modules/asset/storage-adapter.ts` across all 4 canonical namespaces (`users/{ownerId}/{universeId}/{images|audio|videos}/{assetId}`, `users/{userId}/avatars/{avatarId}.webp`, `templates/{templateId}/{images|audio|videos}/{assetId}`, `exports/{ownerId}/{exportJobId}.zip`):

- **`STORAGE_BACKEND=local`**: Stores and serves all permanent files exclusively under `STORAGE_ROOT` (via Nginx `X-Accel-Redirect` to internal `/_private_media/` and `/_private_exports/` in production, or local ranged stream in dev/test). `S3Client` is **never** initialized or called, and `S3_*` variables are not required.
- **`STORAGE_BACKEND=s3`**: Stores and serves all permanent files exclusively in the configured S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, Backblaze B2 — with AWS SDK v3 `requestChecksumCalculation: "WHEN_REQUIRED"` & `responseChecksumValidation: "WHEN_REQUIRED"` for R2/MinIO compatibility). **Zero permanent files** (`users/`, `templates/`, `exports/`) are ever read from or written to `STORAGE_ROOT`, and `X-Accel-Redirect` is never emitted — all private downloads stream authorized through the app with full `HEAD` / `206 Partial Content` / `416` Range support. Ephemeral local files are created strictly inside `STORAGE_SCRATCH_DIR` (default `os.tmpdir()/kisalora-scratch`) only when binaries (`sharp`, `ffmpeg`, `ffprobe`, `yazl`) require a file descriptor, and are always deleted in `finally`. There is **no silent cross-backend fallback**.

### Storage migration & automated housekeeping
`bun run storage:migrate copy|verify` supports controlled copy/checksum migration between local and S3 (requiring `KISALORA_STORAGE_MIGRATION_QUIESCED=YES`, closed maintenance gate, no active jobs, and `STORAGE_BACKEND=s3`). In addition, the Node.js worker runs `modules/asset/housekeeping.ts` every 60 minutes to clean expired ephemeral scratch files (>2h), expire overdue `export_jobs` archives in the active backend, sample READY assets for integrity, detect orphan keys without touching active assets or avatars, and persist `storage_health_status` into `app_settings` for Admin Overview alerts.

```text
/srv/kisalora/
  storage/
    users/{uuid}/{universe-uuid}/
      images/{uuid}.{ext}
      videos/{uuid}.{ext}
      audio/{uuid}.{ext}
      references/{uuid}.{ext}
      thumbnails/{uuid}.{ext}
      exports/{uuid}.{ext}
    temporary/{job-uuid}/...
  backups/     # optional local staging ONLY, not the offsite backup
```
Use generated UUID/opaque keys, server-controlled extension; original filename metadata sanitized for download. Do not derive paths from raw user input. User bytes and DB data stored in named volumes or explicit host mount, never image/container writable layer. Validate UID/GID permissions; app/worker read/write necessary dirs, Nginx media mount read-only. Host admin inaccessible through application.

```ts
import type { Readable } from 'node:stream';
interface StorageProvider {
  put(key: string, stream: Readable): Promise<void>;
  get(key: string): Promise<Readable>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}
```
Extend with stat, staging, commit, checksum/stream/range helpers if needed; keep domain keys provider-neutral. LocalStorageProvider validates keys, resolves under root (reject absolute/traversal/symlink/path crossing), prevents accidental overwrite, stream to same-filesystem temp file, size/hash limits, atomic rename. Use safe file descriptors/no-follow semantics where appropriate; tightly control parent dirs. No arbitrary external URI/path accepted.
 
## File limits (decimal MB)
| Media | Max per uploaded file | Allowlist to start |
|---|---:|---|
| Image | 15 MB | JPEG, PNG, WebP |
| Audio | 25 MB | MP3, WAV, AAC/M4A (verify decoders) |
| Video | 100 MB | MP4, WebM |
Do not accept SVG/HTML/scripts, executables or user-provided ZIP extraction initially. Validate magic/MIME, decode, dimensions/pixel/codec/duration limits beyond bytes; reject polyglots where possible. Use Sharp for safe thumbnail/preview, strip location EXIF from derived previews, preserve original privately. Use FFprobe bounded, no remote protocols; max duration/decoded pixel/sample caps configurable, worker resource limits. Streaming multipart parser (e.g. busboy) instead of fully buffering large FormData; verify framework/runtime behavior under load. Nginx client_max_body_size must accommodate 100MB + multipart overhead (e.g. 110M), application enforces exact decimal sizes by bytes.

## Private delivery
GET /api/v1/assets/:id/content or immutable version content validates session + owner via service + ready metadata. For private original:
- Set type from detected media; safe Content-Disposition/filename, cache private/no-store as appropriate, nosniff. Return X-Accel-Redirect to internal Nginx path generated from trusted key; Nginx location internal + alias to readonly storage mount; client cannot access it directly.
- Support HTTP Range/206 for video and audio through Nginx; integration test 206, invalid range, HEAD, cross-owner denied. No path disclosure. Signed limited-scope provider source URLs only when required; never use permanent public URLs for user sources.
- Downloads available if plan downgraded/stored data above quota, unless content removed or account action requires reviewed policy. Public website art belongs in approved public marketing assets, not in private user filesystem.

## Quota and lifecycle
Account bytes include originals, generated versions, thumbnails, persistent exports, recoverable trash. Temporaries reserved and accounted physically; global disk guard counts all files + postgres + backups/temp + headroom. Reserve bytes before upload and AI/render/export using transaction; finalize actual size/release diff atomically. If generated output exceeds per-user estimate/quota, attempt safe bounded reservation adjustment; if no room, quarantine temporarily, never expose uncommitted content or silently charge for unusable file; notify/reconcile and release applicable credits. Need conservative maximum per model to avoid needless waste. Guard against simultaneous uploads/checks. Invariants: no negative usage, per-account and physical capacity, active reservations bounded expiry and reconciliation.
Plan limits see 05. Default trash retention propose 30 days for restorable unreferenced deletions; publish policy only after owner review. Temp incomplete uploads/jobs and generated export TTL configured; cleanup rechecks ready refs, backups and job state before deleting; audit destructive actions. Don't remove assets still referenced by approved versions; show blockers or detach explicitly. Regular scan: DB READY file missing = alert + restore path; unreferenced local objects = quarantine/reconcile after grace; stale temp = safe cleanup. Backup retention may retain deleted data until cycle ends; disclose and restrict access.
Warn disk 70%, take operational action by 80%, block nonessential writes before 85% or minimum-free-bytes threshold whichever first (proposed), reserve headroom for PG/FFmpeg. Separate partition/volume if viable to protect DB. Alert if user total sold quota exceeds realistic capacity; 50 Starter ×1 + 40 Creator ×5 + 10 Studio ×15 = 400 GB potential before Explorer, DB, temporary. 160 GB VPS cannot guarantee that; monitor actual and expand disk/capacity before saturation, don't overpromise.

## AI output transfer
ElevenLabs async flows may return a temporary HTTPS media URL (or direct binary audio stream for synchronous TTS/SFX/Music/Audio Lab endpoints); remote fetches enforce a trusted origin allowlist, verified HTTPS, DNS/IP SSRF protections (including IPv4-mapped IPv6 and NAT64 prefixes), `redirect: "error"`, size/time/byte count caps, and content-type validation. Files are streamed/written privately, validated with Sharp/`ffprobe`, hashed, moved atomically into private storage, and committed with credit settlement. Provider URLs are never exposed to clients. A system retry downloads the same output using the same job identity, not another paid generation.

## Rendering worker
Use FFmpeg and FFprobe as separate spawned child processes with argument array (no shell), allowlisted options, local input paths, safe concat manifest escaping/controlled filenames, no untrusted remote URLs, protocol restrictions, path isolation, cgroup/memory/CPU/time/process/output size limits. Initial one concurrent local render; job queue fairness, cancel signal clean-up. Validate trims and timeline across approved immutable versions, ratio 16:9/9:16/1:1, duration/resolution/count plan cap. Render H.264/AAC MP4 where deployment supports codecs; review distribution/license, audio normalization, subtitles (SRT sidecar or burned when specified). No arbitrary filters/commands. CPU processing only; cap encode presets and preview.
Store immutable manifest input snapshot: asset versions, trims, order, durations, audio gain/subtitle settings, render spec, output hash. Reserve quota/bytes, finalize successful output once. Repeated download not render. Source quality may limit final clarity. Failed renders release count/bytes after reconciliation; temp removal safe.

### Implemented media slice
Studio renders the export range from a persisted timeline revision. Manifest version 2 captures the clips, FPS (`24/30/60`), aspect ratio (`16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `21:9`), canvas background (black/color/blur), speed & piecewise speed curves (`setpts`/`atempo`), reverse playback, freeze-frame holds, extracted video audio, blend modes (`blend`), feathered shape masks (Sharp-rasterized alpha PNG + `alphamerge`), chroma key (`colorkey`), video effects & adjustment layers (`gblur`, `vignette`, `noise`, `rgbashift`, pixelate, letterbox, posterize, tint), vector shape overlays (Sharp-rasterized SVG PNGs), rich animated captions and title overlays (Sharp SVG PNG overlays for styled/karaoke/wordPop/typewriter text + `drawtext` with allowlisted DejaVu fonts), 14 RGBA color presets & grading (`colorchannelmixer`/`lutrgb`/`hue`/`unsharp`), layer transforms & flip/mirror, audio fades with curve shapes, volume envelope keyframes, 3-band EQ, stereo pan, pitch shift, 8 voice effects, denoise, loudness normalization, in/out animations, keyframes, cut-boundary transitions (`tpad` + piecewise expressions), source audio, and mix settings at submission.
When `manifest.watermark` is `true` (enforced server-side from `effectivePlan.limits.renderWatermark`, e.g., Explorer free exports), the worker composites a server-generated semi-transparent Kisalora emblem + wordmark PNG (`public/brand/kisalora-emblem-transparent.png`, baked into the worker Docker image) onto the **top-right corner** at the final post-composition stage so no user track, mask, effect, or adjustment layer can obscure or strip it. Paid plan exports (`renderWatermark: false`) omit the watermark pass completely.
Legacy Quick Export v1 (`legacy-render.ts`) and legacy 9-track timeline normalization have been removed; compositions use the canonical 11-track schema. All plans (including Explorer) receive **unlimited monthly MP4 exports** (`renders: null`) and **unlimited export duration** (`maxRenderSeconds: null`), so creators can duplicate generated scenes in Sequencer into arbitrarily long videos. Explorer exports at 720p with the server-side top-right Kisalora watermark (`720×1280` for `9:16` portrait); Starter, Creator, and Studio export 1080p watermark-free (`1080×1920` for `9:16` portrait). Dense timelines render in bounded parts, then concatenate into one MP4. Mock and live multi-provider generation use the existing adapters. Local private media/export serving delegates to Nginx `X-Accel-Redirect` in production while streaming directly in development, test, and local loopback staging previews (`bun run start:all` / `LOCAL_MEDIA_ACCEL_REDIRECT=false`).

### User avatars, public portfolio media, and character reference kits
- **User avatars**: Processed with `sharp` into 512px WebP under `STORAGE_ROOT/users/<userId>/avatars/<avatarId>.webp` (never in `public/`) and served via authorized `X-Accel-Redirect: /_private_media/...` for the owner, admins, project collaborators, and viewers of public creator portfolios. Google OAuth signups safely download & re-encode the Google profile photo into this private WebP store with SSRF protection (never trusting raw third-party URLs in the browser).
- **Opt-in Public Portfolio media**: `GET /api/v1/public/portfolio/:slug/:entrySlug/media/:assetId` serves ONLY assets explicitly attached to `cover_asset_id`, `showcase_video_asset_id`, or `gallery_asset_ids` (max 6) of a published entry belonging to a public creator profile, using `X-Accel-Redirect` in production and Range `206` streaming. Unpublished/private universe assets always return `404`.
- **Character reference sheets & zero-credit Sharp sheet slicing**: `character_reference_slots` uses strictly the 2 consolidated slots: `masterSheet` (1 all-in-one 16:9 sheet) and `accessoriesSheet` (1 consolidated 16:9 flat-lay photo for all accessories). Legacy 10-slot single-angle turnaround slots have been removed. Multi-panel Storyboard Contact Sheets, Lookbook Sheets, and World Props Sheets are sliced into individual WebP panels (`renderSource: "extract"`, `parentAssetId: sheetAssetId`, `asset_dependencies.relation = "reference_to_output"`) at 0 AI credits using Sharp within the owner's active storage quota, and reference images sent to AI providers are downscaled in-memory (`<=1536px` standard / `<=2048px` sheets, WebP q88) without modifying stored originals.
 
## Export and backup relation
Portable archives (`modules/export/jobs.ts`) are generated asynchronously in the worker with `manifest.json` (`schemaVersion: 2`), project/story metadata, `creativeConfig`, character/location/world/voice-profile/scene/shot/dialogue/timeline state, prompts, and verified media files with SHA-256 checksums, excluding passwords, keys, sessions, and payment data. Full Portable Project Pack ZIP import (`modules/export/zip-reader.ts` + `modules/export/import-portable.ts`, `location = /api/v1/universes/import-portable` capped at `95m` in Nginx (including multipart overhead) and `95 MB` of ZIP bytes in every environment) enforces zip-slip/zip-bomb limits, Sharp + `ffprobe` media validation, disk headroom & plan quotas, and full entity/asset/shot/timeline ID remapping. Full portable archives are limited to 95 MB and 200 entries, including the manifest and per-story prompts. Partial archives require explicit approval of omitted media and a separate acknowledgment before import. Older v1 archives display a recovery warning. Downloads expire 24 hours after completion.
Local file backup must coordinate with DB metadata and job state; 12 covers consistent snapshot, offsite copy and restore drill. Do not treat a Docker volume or same-disk backup as disaster recovery.

### Storyboard assembly safeguards

Automatic assembly preserves planned shot offsets, uses at most 500 ms of tail-frame hold when a video ends early and marks the remaining footage gap. If the last clip ends before the storyboard, the optional JSON composition field `plannedEndMs` preserves the planned end for preview and export. Speech that exceeds its scheduled slot or shot boundary is skipped with the existing build warning rather than truncated. J-cut dialogue pre-lap is limited to explicit narrator lines; on-screen dialogue remains at its shot-relative time.

Video audio receives short gain-only fades at clip boundaries. When separately linked dialogue is used, ordinary video sound is muted by default to avoid doubled speech. Audio already embedded by a lip-sync generation is identified through asset provenance and is not added a second time. If linked dialogue or timing no longer matches lip-sync provenance, assembly mutes the stale take and reports the mismatch so the creator can choose a matching take. Creators may edit the resulting audio tracks and gain envelopes in Sequencer.

### Long-Form Previs, Collage, Mask Storage & Adaptive FPS Rendering
- **Private 0-Credit Derivatives**: Smart Reference Collages (`renderSource: "extract"`), 4-Face Casting Funnel sliced face portraits (`sheetLayout.panelCount`), localized PNG inpainting masks (`inpaintMaskAssetId`), 2D Top-Down Spatial Map PNGs, and Three.js Pure Gray-Box (`#808080`) WebM Previs videos are stored strictly inside private user media storage under `STORAGE_ROOT`, quota-checked, and never written to `public/`.
- **Contact-Shot Lead-In & Adaptive FPS**: Storyboard assembly automatically applies `sourceMs: 2000` on shots flagged `contactShotLead: true` (and Automated Rough-Cut trims existing V1 contact-shot openers). Clips marked `fpsEffect: "on_twos"` apply FFmpeg `fps=12` posterize-time before conforming to the output timeline FPS (`modules/render/filters.ts`).
