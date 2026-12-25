# Storage, Media Pipeline & Export

## Storage decision
For the MVP, keep files on the VPS and use private local storage. Database stores metadata + immutable local key, not binary content. Nginx authorized internal sendfile/Range; app and worker share bind mount. The optional post-MVP adapter below prepares migration to S3-compatible object storage without changing the default.

### Optional S3-compatible migration tooling
The runtime default remains `STORAGE_BACKEND=local`. `modules/asset/storage-adapter.ts` provides private S3-compatible put/get/range/head/delete operations using an operator-configured endpoint and credentials. `bun run storage:migrate copy` validates each ready local file against its database size and SHA-256 before copying it to the private `users/{owner}/{universe}/{type}/{asset}` key; `verify` streams each remote object back through a fresh hash check. Both commands require `KISALORA_STORAGE_MIGRATION_QUIESCED=YES`, a configured maintenance gate containing `CLOSED`, no active generation/render jobs, `STORAGE_BACKEND=s3`, and valid database/S3 settings. Copy is safe to repeat and does not delete local files. A disposable Moto S3-compatible endpoint verified copy, streamed checksum verification, and a 16-byte ranged object read for two app-uploaded PNGs. Keep the application on local storage until its media serving, upload, generation, render, export, and backup paths are switched and verified as one release; these migration commands alone are not a storage cutover.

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
fal may return a temporary CDN URL; use trusted origin allowlist, verified HTTPS, enforce DNS/IP protections including redirects, size/time/byte count, restrict content type. Fetch streamed, validate actual contents, record hash, move local and commit metadata/settlement. Do not expose provider URL as final asset. A system retry downloads same output using same job identity, not another paid generation. Input provider refs need minimal temporary transfer; retention settings per 06.

## Rendering worker
Use FFmpeg and FFprobe as separate spawned child processes with argument array (no shell), allowlisted options, local input paths, safe concat manifest escaping/controlled filenames, no untrusted remote URLs, protocol restrictions, path isolation, cgroup/memory/CPU/time/process/output size limits. Initial one concurrent local render; job queue fairness, cancel signal clean-up. Validate trims and timeline across approved immutable versions, ratio 16:9/9:16/1:1, duration/resolution/count plan cap. Render H.264/AAC MP4 where deployment supports codecs; review distribution/license, audio normalization, subtitles (SRT sidecar or burned when specified). No arbitrary filters/commands. CPU processing only; cap encode presets and preview.
Store immutable manifest input snapshot: asset versions, trims, order, durations, audio gain/subtitle settings, render spec, output hash. Reserve quota/bytes, finalize successful output once. Repeated download not render. Source quality may limit final clarity. Failed renders release count/bytes after reconciliation; temp removal safe.

### Implemented media slice
Studio renders the export range from a persisted timeline revision. Manifest version 2 captures the clips, FPS (`24/30/60`), aspect ratio (`16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `21:9`), canvas background (black/color/blur), speed & piecewise speed curves (`setpts`/`atempo`), reverse playback, freeze-frame holds, extracted video audio, blend modes (`blend`), feathered shape masks (Sharp-rasterized alpha PNG + `alphamerge`), chroma key (`colorkey`), video effects & adjustment layers (`gblur`, `vignette`, `noise`, `rgbashift`, pixelate, letterbox, posterize, tint), vector shape overlays (Sharp-rasterized SVG PNGs), rich animated captions and title overlays (Sharp SVG PNG overlays for styled/karaoke/wordPop/typewriter text + `drawtext` with allowlisted DejaVu fonts), 14 RGBA color presets & grading (`colorchannelmixer`/`lutrgb`/`hue`/`unsharp`), layer transforms & flip/mirror, audio fades with curve shapes, volume envelope keyframes, 3-band EQ, stereo pan, pitch shift, 8 voice effects, denoise, loudness normalization, in/out animations, keyframes, cut-boundary transitions (`tpad` + piecewise expressions), source audio, and mix settings at submission.
When `manifest.watermark` is `true` (enforced server-side from `effectivePlan.limits.renderWatermark`, e.g., Explorer free exports), the worker composites a server-generated semi-transparent Kisalora emblem + wordmark PNG (`public/brand/kisalora-emblem-transparent.png`, baked into the worker Docker image) onto the **top-right corner** at the final post-composition stage so no user track, mask, effect, or adjustment layer can obscure or strip it. Paid plan exports (`renderWatermark: false`) omit the watermark pass completely.
Legacy Quick Export v1 (`legacy-render.ts`) has been removed; timeline normalization retains automatic upgrade from older track layouts. The worker encodes H.264/AAC, validates the dimensions and duration, and stores the final MP4 privately for authorized downloads. Dense timelines render in bounded parts, then concatenate into one MP4. Successful outputs count toward the plan quota, with pending jobs reserving a slot. A failed job can be retried from its original input snapshot while re-evaluating the owner's current plan limits and watermark entitlement. Mock and Fal generation use the existing adapters.

### User avatars and character reference kits
- **User avatars**: Processed with `sharp` into 512px WebP under `STORAGE_ROOT/users/<userId>/avatars/<avatarId>.webp` (never in `public/`) and served via authorized `X-Accel-Redirect: /_private_media/...` for the owner, admins, project collaborators, and viewers of public creator portfolios.
- **Character reference sheets**: `character_reference_slots` stores up to 10 turnaround and detail slots (`front`, `back`, `sideLeft`, `sideRight`, `threeQuarter`, `faceDetail`, `bodyDetail`, `outfitDetail`, `expression`, `pose`) with bilingual/creator `notes` injected into AI RAG context.
 
## Export and backup relation
Portable archive has manifest.json schemaVersion, project/story metadata, character/world/style/scene state and selected reference assets, prompts in human/machine formats, checksums. Exclude passwords, keys, sessions, payment data and provider temporary URLs. For large ZIP generation stream asynchronously; check size and retention; protect path traversal in archive names. Provide JSON-only option. Import of full project pack later subject to schema validation and security review; initial import of media only.
Local file backup must coordinate with DB metadata and job state; 12 covers consistent snapshot, offsite copy and restore drill. Do not treat a Docker volume or same-disk backup as disaster recovery.
