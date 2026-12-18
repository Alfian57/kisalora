# Storage, Media Pipeline & Export

## Storage decision
Keep files permanently on own VPS; no AWS S3, MinIO, object storage or public/uploads. Database stores metadata + immutable local key, not binary content. Nginx authorized internal sendfile/Range; app and worker share bind mount. Design storage adapter for future migration without requiring object storage now.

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
The studio can generate mock/Fal image, video, and voice assets; mock video uses a still image and mock audio is a clearly labeled tone. A separate paid-plan MP4 export form accepts an owned image/video clip, optional owned audio and subtitle, duration, aspect ratio, and supported resolution. The Node worker renders H.264/AAC MP4, burns supplied subtitles, probes output, checks the reservation, and stores the result privately for authorized download. Local PostgreSQL integration coverage includes image/audio/subtitle export and the private output path. Fal output transfer is implemented but has not been exercised against an account; real codecs/limits, provider costs, and generated output quality remain to be validated in staging.
 
## Export and backup relation
Portable archive has manifest.json schemaVersion, project/story metadata, character/world/style/scene state and selected reference assets, prompts in human/machine formats, checksums. Exclude passwords, keys, sessions, payment data and provider temporary URLs. For large ZIP generation stream asynchronously; check size and retention; protect path traversal in archive names. Provide JSON-only option. Import of full project pack later subject to schema validation and security review; initial import of media only.
Local file backup must coordinate with DB metadata and job state; 12 covers consistent snapshot, offsite copy and restore drill. Do not treat a Docker volume or same-disk backup as disaster recovery.
