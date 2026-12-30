# Technical Architecture: Full-stack Next.js

## Architecture decisions
Modular monolith; one repository, one PostgreSQL database, one internal-only ephemeral Redis 7.4 cache (`allkeys-lru`, no disk persistence), and two app processes (web and worker, both running by default in `compose.deploy.yaml`) on a single VPS. Nginx terminates HTTPS and serves private media in local storage mode via `X-Accel-Redirect` (`/_private_media/` and `/_private_exports/`). Storage supports two **strictly mutually exclusive** runtime backends selected via `STORAGE_BACKEND`: `local` (shared persistent host bind mount, never initializes S3) or `s3` (S3-compatible bucket via AWS SDK v3 with authorized app streaming + `206 Range`, never reads/writes permanent files under `STORAGE_ROOT/{users,templates,exports}`). Redis accelerates read-heavy catalogs/public pages/project analytics, Next.js 16 `'use cache: remote'` (`lib/cache/next-cache-handler.cjs`), Better Auth `secondaryStorage` (with `storeSessionInDatabase: true`), atomic Lua fixed-window rate limiting, encrypted Vertex OAuth2 token sharing, and buffered portfolio view increments — all guarded by a fail-open circuit breaker so transient Redis outages gracefully fall back to PostgreSQL/L1 memory without blocking core flows. Credits, reservations, checkout/webhooks, decrypted provider API keys, and private media streams are strictly never cached in Redis. Zero-dependency structured JSON logging (`lib/logger.ts`) redacts secrets (including `redis://`/`rediss://` URLs) and PII across both web and worker processes. No separate backend project, microservices, GPU hosting, or Kubernetes for MVP. Node.js runtime (not static-only or Edge) for routes needing FS, PG, video processing, payment signatures.

```mermaid
flowchart TD
  U[Browser EN/ID] --> NG[Nginx TLS reverse proxy]
  NG --> WEB[Next.js App Router web + REST handlers]
  WEB --> PG[(PostgreSQL + pg-boss)]
  WEB -.->|ephemeral fail-open cache & rate-limit| RD[(Redis 7.4 volatile)]
  WEB --> FS[(Persistent local filesystem)]
  PG --> W[Node.js background worker]
  W -.->|tag invalidation, OAuth2 token, view flush| RD
  W --> FS
  W --> PG
  W --> F[Multi-Provider AI: ElevenLabs + Vertex AI + Alibaba Model Studio]
  WEB --> PAY[Payment provider checkout]
  F -->|verified webhook| WEB
  PAY -->|verified webhook| WEB
  NG -->|authorized internal file transfer| FS
  PG --> B[Coordinated encrypted backup]
  FS --> B
  B --> OFF[Separate backup host over SFTP/SSH]
```

## Stack (initial)
Next.js App Router / strict TypeScript / Node.js LTS (pin compatible version, e.g. Node 22.12+ if relevant for installed pg-boss version); Bun with committed `bun.lock`; Tailwind CSS v4, shadcn/ui, Lucide, next/font; next-intl; TanStack Query for remote query cache/client mutations; Zustand only UI/editor state; React Hook Form + Zod; PostgreSQL 17, Drizzle ORM + migrations; Redis 7.4 + `ioredis` (ephemeral cache, Next.js remote `cacheHandlers`, atomic Lua rate limiting, Better Auth `secondaryStorage`); Better Auth; pg-boss; local stream filesystem or S3-compatible storage; Sharp, FFmpeg/FFprobe; native `fetch` + `google-auth-library` (for Vertex AI OAuth2/ADC/WIF); Dodo Payments adapter; Nodemailer SMTP with Mailpit for dev/test and Postfix for production; Vitest, Playwright, ESLint, Docker Compose, Nginx, GitHub Actions + GHCR.

## Repository layout
```text
app/
  [locale]/
    (marketing)/
    (auth)/
    (studio)/
    (admin)/
  api/auth/[...all]/route.ts
  api/v1/...
  api/webhooks/...
components/{ui,layout,shared}/
modules/{account,admin,ai,asset,billing,credit,export,generation,history,template-library,mcp,plans,portfolio,referral,render,story,support,teams,timeline,universe,voice,world}/
lib/{auth,cache,crypto,net,ui,api-error.ts,config.ts,http.ts,logger.ts,maintenance.ts,rate-limit.ts,seo.ts}
db/{schema,migrations,seeders}/
workers/
stores/
hooks/
i18n/
messages/{en.json,id.json}
public/brand/       # public approved branding only, never user files
tests/{unit,integration,e2e,fixtures}/
scripts/            # ops/backup/restore helpers; protected/safe
docs/
assets/             # design references/demo sources (don't ship heavy mockups as public)
Dockerfile
docker-compose.yml
.env.example
next.config.ts
AGENTS.md
```
No src/. Group routes with App Router route groups; admin pages role-gated. Use modules/domain service / repo / schemas / types / contract where necessary, explicit constructor/factory DI to enable tests. Avoid service calling HTTP endpoint inside same process. Server Components read via server-only domain service with authenticated context; client actions via REST route handlers (no business logic in hooks). Next auth handler/webhooks separate from REST version group. No data fetch in client for server-only secrets. Use server-only imports for sensitive modules.

## Request pattern
Route Handler receives request → auth/context (userId/role, request/trace ID, locale) → Zod validation DTO → service rules and transaction → repository / provider adapter → safe typed response. Server-only error mapping, generic 500 + requestId. Page cache public only; private content no shared caching, user-specific data not leaked via SSR caching. For Studio state, TanStack Query key includes scoped identifiers; invalidate after mutation, optimistic changes only safe for reversible operations (never credits/payment). Abort long reads as appropriate; UI generation uses persisted jobs/status polling with backoff.

## Internationalization
next-intl locale prefix /en or /id, with English as the default when no saved locale exists. Use the URL locale and persisted preference, and fall back to English. Preserve the current route when switching language without creating redirect loops. Translate validation via safe error codes/message keys; email/templates and billing labels localized. Format time/currency using Intl, display timezone local while store UTC. Project languages independent from UI. No duplicated pages per language; shared translation dictionary.

## Configuration
Use server-side validated config (Zod), fail fast on missing production settings. Example configuration is split under `env/` for development, test, and production. The runtime selects its environment file explicitly.
```dotenv
NODE_ENV=development
APP_URL=http://localhost:3000
DATABASE_URL=
CACHE_BACKEND=redis
REDIS_URL=
REDIS_KEY_PREFIX=kisalora:dev:v1
REDIS_REQUIRED=false
BETTER_AUTH_SECRET=
SECRETS_ENCRYPTION_KEY=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
STORAGE_ROOT=/srv/kisalora/storage
STORAGE_MAX_DISK_BYTES=
STORAGE_MIN_FREE_BYTES=
AI_PROVIDER_MODE=mock
AI_LLM_PROVIDER_MODE=mock
ELEVENLABS_API_KEY=
ELEVENLABS_DAILY_BUDGET_MICRO_USD=
ELEVENLABS_MONTHLY_BUDGET_MICRO_USD=
VERTEX_AI_PROJECT_ID=
VERTEX_AI_LOCATION=global
VERTEX_AI_VIDEO_LOCATION=us-central1
VERTEX_DAILY_BUDGET_MICRO_USD=
VERTEX_MONTHLY_BUDGET_MICRO_USD=
ALIBABA_MODEL_STUDIO_API_KEY=
ALIBABA_MODEL_STUDIO_REGION=ap-southeast-1
ALIBABA_DAILY_BUDGET_MICRO_USD=
ALIBABA_MONTHLY_BUDGET_MICRO_USD=
PAYMENT_PROVIDER_MODE=mock
DODO_PAYMENTS_API_KEY_TEST=
DODO_PAYMENTS_WEBHOOK_KEY_TEST=
DODO_BUSINESS_ID_TEST=
DODO_PAYMENTS_API_KEY_LIVE=
DODO_PAYMENTS_WEBHOOK_KEY_LIVE=
DODO_BUSINESS_ID_LIVE=
DODO_MODERATION_MODE=off
DODO_RESTRICTED_MEDIA_APPROVED=false
MAIL_TRANSPORT=smtp
SMTP_HOST=
SMTP_PORT=
MAIL_FROM=
JOB_WORKER_CONCURRENCY=2
RENDER_WORKER_CONCURRENCY=1
LOG_LEVEL=info
```
Provider-specific variable names adapt to verified SDK; webhook signature verification keys as required by actual provider. CI/test environment uses isolated DB, temp storage, mocks. Production permits only explicit live mode with approved catalog, spending caps, credentials and confirmed account. No NEXT_PUBLIC_ secrets. Use HTTPS secure cookies only when deployment configured. Use env file / secret volume on VPS, never Docker build arg for secrets.

## Processes and consistency
- web serves UI, routes, auth, webhooks; accepts streaming uploads and authorization; responds quickly. worker handles pg-boss domain jobs, provider submit/reconcile/download, Sharp, FFmpeg, export, retention cleanup and backup-safe housekeeping.
- Persist domain job plus outbox atomically; process jobs idempotently, request ID + attempt records; no in-memory-only queue.
- DB and FS cannot have one atomic transaction: write to staging temp, checksum/validate, atomically move into immutable destination, commit metadata/finalization transaction; orphan reconciliation for crash between operations. Use job-specific storage keys and safe retries.
- DB transaction, lock/conditional update for quota/ledger/jobs, unique keys and FKs. Avoid long DB transactions around external API calls. External operations are at-least-once with reconciliation; do not claim exactly-once remote execution.
- Production process restart policies, graceful shutdown (stop taking jobs, finish or checkpoint), health/liveness/readiness endpoints. PostgreSQL local private network only.
- Scale vertically first; local disk makes arbitrary multi-node horizontal deployment unsafe. If expanding, migrate via StorageProvider to shared/object storage and coordinate queue, cache and DB; not part of MVP.

## Development quality
The development/test seed password is a local-only credential. Staging and production mount separate seed password files through Compose secrets in the one-off seed service. The two operator-owned seed addresses are preverified and must rotate temporary passwords before accessing protected features.
Use `bun run` for package scripts. See the root README and `package.json` for current commands. Planned scripts include `worker:dev`, `test`, `test:integration`, `test:e2e`, `db:migrate`, `db:seed:dev`, and `db:seed:prod`. Keep development and production seeders explicit and review versioned migrations. Mock mode + seeded demo actors/projects; no production passwords committed. Logs structured with correlation/job/event IDs, redact payloads and secrets. See 12 for production and backup, 13 for release criteria.
