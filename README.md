<p align="center">
  <img src="public/brand/kisalora-emblem-transparent.png" alt="Kisalora" width="84" />
</p>

<h1 align="center">Kisalora</h1>

<p align="center">
  Bilingual Creative Universe Studio — Build original worlds, lock character continuity, plan storyboards, and produce media from approved creative references.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16.5-1C2224?style=flat-square&logo=nextdotjs&logoColor=F4EFE6" alt="Next.js 16.5" />
  <img src="https://img.shields.io/badge/React-19-1C2224?style=flat-square&logo=react&logoColor=C9A45C" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-1F4E3D?style=flat-square&logo=typescript&logoColor=F4EFE6" alt="TypeScript Strict" />
  <img src="https://img.shields.io/badge/Bun-1.4.5-1C2224?style=flat-square&logo=bun&logoColor=F4EFE6" alt="Bun 1.4.5" />
  <img src="https://img.shields.io/badge/PostgreSQL_17-Drizzle_+_pg--boss-1F4E3D?style=flat-square&logo=postgresql&logoColor=F4EFE6" alt="PostgreSQL 17" />
  <img src="https://img.shields.io/badge/Redis-7.4_Fail--Open-1C2224?style=flat-square&logo=redis&logoColor=C9A45C" alt="Redis 7.4" />
  <img src="https://img.shields.io/badge/i18n-EN_%2F_ID-C9A45C?style=flat-square&labelColor=1C2224" alt="Bilingual EN / ID" />
</p>

<p align="center">
  <a href="#product-tour">Product Tour</a> ·
  <a href="#core-capabilities">Capabilities</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#testing--quality-gates">Testing</a> ·
  <a href="#mcp-integration">MCP</a> ·
  <a href="#operations--security">Operations</a> ·
  <a href="#documentation">Docs</a>
</p>

---

![Kisalora Landing Page — Modern Fantasy Creative Universe Studio](docs/assets/screenshots/landing-hero.jpg)

> *Bilingual landing experience (`/en` & `/id`) built with Kisalora's forest-green, antique-gold, and ivory visual direction.*

---

## Why Kisalora?

Most AI media tools stop at disconnected prompt boxes. **Kisalora** is a guided, end-to-end creative workspace designed for independent storytellers, filmmakers, and creators who need visual and narrative consistency across entire projects:

| Stage | Studio Workspace | What Creators Do |
| :---: | --- | --- |
| **1** | **World & Lore** | Define tone, creative config, master visual style anchor, world codex entries, and place networks. |
| **2** | **Characters & Places** | Author versioned character personas, relationship graphs, consolidated master/accessory sheets, video IDs, and mapped locations. |
| **3** | **Script & Storyboard** | Write episodes, manage scenes & shots, audit cross-scene continuity, direct dialogue & voice profiles, and generate approved takes. |
| **4** | **Edit & Export** | Assemble multi-track video/audio/caption timelines in-browser, generate trailers, and render private H.264/AAC MP4 exports. |

---

## Product Tour

> The screenshots below are captured from the running Studio application using the bundled **The Verdant Archive** sample universe.

### Multi-Track Video Sequencer & Timeline Editor

Edit clips, transitions, keyframe motion, vector shapes, kinetic titles (`T1`), auto-captions (`C1`), video tracks (`V1`/`V2`), and layered audio/ambience (`A1`/`A2`) directly in the browser, then queue server-side FFmpeg MP4 renders.

![Kisalora Multi-Track Video Sequencer and Live Preview Monitor](docs/assets/screenshots/sequencer-editor.jpg)

### Universe Command Center & Private Media Library

| Universe Overview & Production Analytics | Media Library, Provenance & Storage Quotas |
| :---: | :---: |
| ![Universe Overview — 4-Step Workflow and Production Analytics](docs/assets/screenshots/universe-overview.jpg) | ![Private Media Asset Library with Folder Tree, Provenance, and Quota](docs/assets/screenshots/asset-library.jpg) |
| Track the 4-stage production checklist, shot approval ratios, episode durations, worldbuilding completeness, and storage usage at a glance. | Organize approved images, videos, and audio in folders with inline playback, timeline usage links, active vs. archived quota breakdown, and safe permanent purge. |

---

## Core Capabilities

- **Guided Creative Continuity** — Versioned characters & locations, 3-panel anti-drift master sheets, Video ID binding, 2D spatial maps, 3D gray-box previs, Script Supervisor board, and cross-scene Continuity Audit.
- **Multi-Provider AI Pipeline (Mock by Default)** — Unified adapter layer for **Google Vertex AI** (Imagen / Veo / Gemini), **Alibaba Model Studio** (Wan / Qwen), and **ElevenLabs** (TTS, Multi-Speaker Dialogue, SFX, Music, Voice Design, Stem Separation, plus restricted synthetic-media Voice Changer / Dubbing / Lip Sync locked in production pending Dodo Payments approval) with DB-backed key pooling, Dodo Moderation API screening, and failover. Development and test environments run deterministic, clearly labeled **mock providers** by default.
- **Durable Rendering & Portable Archives** — Background Node.js worker (`pg-boss`) for AI generation, FFmpeg multi-track MP4 rendering, async Portable Project Pack ZIP export/import, and GDPR account data export.
- **Collaboration, Teams & Creator Community** — Role-based project collaboration (`owner`, `editor`, `reviewer`), Team Workspaces, opt-in Public Creator Portfolios (`/creators/[slug]`), free moderated Creator Template Library, Referrals with anti-abuse & maturation holds, and a step-up re-authenticated Admin Console (`/admin`).
- **Append-Only Billing & Credit Ledger** — Reserve-before-generate / settle-once credit ledger, server-side plan entitlements, quotas, vouchers, top-up packs, and Dodo Payments checkout, webhooks, customer portal, plan switching, and cancellation (mock by default; test/live only when explicitly configured).
- **Bilingual by Design** — Full English (`/en`, default) and Indonesian (`/id`) UI localization kept independent from project story, prompt, and voice languages.

---

## Architecture

Kisalora is structured as a **single full-stack modular monolith** (no `src/` directory, no microservice sprawl) with separate `web` and `worker` processes sharing PostgreSQL, Redis, and private media storage.

```mermaid
flowchart TB
  subgraph clients["Clients"]
    Browser["Web Browser — Studio & Marketing (/en, /id)"]
    MCPAgent["AI Agents — MCP Client (Claude / Codex / Antigravity)"]
  end

  Proxy["Reverse Proxy — TLS & X-Accel-Redirect"]

  subgraph runtime["Modular Monolith Runtime"]
    Web["Next.js 16 App Router — Web UI, Server Components & /api/v1"]
    Worker["Node.js Worker — build/worker/index.mjs (AI, FFmpeg, ZIP)"]
  end

  subgraph data["Data, Queue & Private Storage"]
    Storage[("Private Media Storage — /srv/kisalora/storage or S3")]
    PG[("PostgreSQL 17 — Drizzle ORM, Credit Ledger & pg-boss")]
    Redis[("Redis 7.4 — Fail-Open Cache, Rate Limit & Invalidation")]
  end

  subgraph providers["External Providers (Mock Default)"]
    Billing["Billing & Auth — Dodo Payments · Google OAuth · SMTP"]
    AI["AI Media Providers — Vertex AI · Alibaba · ElevenLabs"]
  end

  Browser -->|HTTPS| Proxy
  MCPAgent -->|"JSON-RPC + Bearer"| Proxy

  Proxy -->|"App & API Traffic"| Web
  Proxy -.->|"Authorized Media Stream"| Storage

  Web -->|"Uploads & Signed Reads"| Storage
  Web -->|"SQL + Enqueue Jobs"| PG
  Web -->|"Cache & Rate Limits"| Redis
  Web -->|"Checkout, OAuth & Email"| Billing

  PG -->|"Poll Durable Jobs"| Worker
  Worker -.->|"Cross-Process Invalidation"| Redis
  Worker -->|"FFmpeg Renders & ZIP Packs"| Storage
  Worker -->|"Adapter Calls & Failover"| AI

  classDef client fill:#242B2D,stroke:#C9A45C,stroke-width:1.5px,color:#F4EFE6
  classDef edge fill:#1A3A2E,stroke:#C9A45C,stroke-width:1.5px,color:#F4EFE6
  classDef app fill:#1F4E3D,stroke:#D8B772,stroke-width:2px,color:#F4EFE6
  classDef store fill:#181D1F,stroke:#7A9A8B,stroke-width:1.5px,color:#F4EFE6
  classDef ext fill:#2B251A,stroke:#C9A45C,stroke-width:1.5px,color:#F4EFE6

  class Browser,MCPAgent client
  class Proxy edge
  class Web,Worker app
  class PG,Redis,Storage store
  class AI,Billing ext

  style clients fill:none,stroke:#5E7A6D,stroke-width:1px,stroke-dasharray:4 4
  style runtime fill:none,stroke:#C9A45C,stroke-width:1.5px,stroke-dasharray:4 4
  style data fill:none,stroke:#5E7A6D,stroke-width:1px,stroke-dasharray:4 4
  style providers fill:none,stroke:#8C7341,stroke-width:1px,stroke-dasharray:4 4
```

| Layer | Technology | Role |
| --- | --- | --- |
| **Runtime & Package Manager** | Bun `1.4.5` · Node.js `24 LTS` | Dev tooling, bundler, tests, and production web/worker runtime |
| **Web & UI** | Next.js `16.5.3` App Router · React `19.3` · Strict TypeScript | Server Components, `/api/v1/` Zod-validated routes, CSS Modules, `next-intl` |
| **Database & Durable Queue** | PostgreSQL `17` · Drizzle ORM `0.45` · `pg-boss` `12.42` | Source of truth, append-only credit ledger, transactional job queue |
| **Ephemeral Cache & Rate Limit** | Redis `7.4` (`ioredis`) | Strictly fail-open cache, atomic rate limiting, cross-process invalidation |
| **Auth & Security** | Better Auth `1.7` · Zod `4` | Email verification, Google OAuth, admin step-up reauth, CSRF origin checks |
| **Media & Rendering** | FFmpeg · Sharp `0.35` · `yazl` · `@aws-sdk/client-s3` | Validation, thumbnails, multi-track MP4 rendering, private ZIP archives |

---

## Quick Start

### Prerequisites

- **Bun `1.4.5`** and **Node.js `24 LTS`**
- **Docker Compose** (PostgreSQL 17, Redis 7.4, Mailpit)
- **FFmpeg** installed on `PATH` (for media inspection, rendering, and tests)

### 1. Configure Local Environment

Copy the development template and generate a unique `BETTER_AUTH_SECRET` (at least 32 characters):

```bash
cp env/.env.development.example env/.env.development
openssl rand -base64 48
```

Paste the generated secret into `BETTER_AUTH_SECRET` inside `env/.env.development`.

> If you previously kept a root `.env.local`, move its development values into `env/.env.development` and remove `.env.local` so Next.js loads the selected env file cleanly.

### 2. Install & Boot Full Local Stack

```bash
bun install
bun run dev:all
```

`dev:all` starts PostgreSQL, Redis, and Mailpit via `compose.dev.yaml`, applies Drizzle migrations, seeds plans/catalog/accounts, builds and launches the background worker, and starts the web app:

| Service | Local URL |
| --- | --- |
| **Kisalora Web App** | `http://localhost:3000` (`/en` & `/id`) |
| **Mailpit Inbox (Dev Email)** | `http://127.0.0.1:8025` |
| **Redis (Fail-Open)** | `127.0.0.1:6379` |

For an optimized loopback production preview (web + worker) using your `env/.env.development` provider/URL settings, run `bun run start:all`. When `PAYMENT_PROVIDER_MODE=test` is enabled and you want to receive Dodo Payments test webhooks locally, run `bun run dodo:listen` (`dodo wh listen http://localhost:3000/api/webhooks/payment`) in a separate terminal. To run the worker standalone, use `bun run worker:dev`. Stop the containers when finished:

```bash
docker compose --env-file env/.env.development -f compose.dev.yaml down
```

### Seed Accounts, Sign-Up Flow & Sample Project

- **Sign-up verification:** Register at `/en/sign-up` or `/id/sign-up` and enter the 10-minute verification code delivered to Mailpit (`http://127.0.0.1:8025`; resend cooldown: 2 minutes). Password reset emails deliver a signed reset link to Mailpit.
- **Pre-verified seed accounts:** `kykyrizky57@gmail.com` (`user`) and `kisalorastudio@gmail.com` (`admin`) are marked email-verified, start with initial password `password` across all environments, and enforce mandatory password rotation immediately after first sign-in. Re-running seeds preserves already-rotated passwords.
- **Sample project:** Open Studio and select **Try a sample project** to create **The Verdant Archive** — a complete modern-fantasy short film with 3 characters (personas, relationships, master/accessory sheets), 3 mapped places, 5 world codex entries, an 8-shot storyboard, and a 47-second multi-track timeline ready to preview and render.
- **Granting admin role locally:**

```bash
bun --env-file=env/.env.development run db:grant-admin <email>
```

---

## Testing & Quality Gates

Kisalora maintains a balanced **Testing Pyramid** (unit → integration/contract → critical-path E2E) with enforced CI coverage thresholds (`vitest.config.mts`) and a built-in `server-only` leak guard on `worker:build`.

### Static Analysis & Production Builds

```bash
bun run lint                # ESLint (zero errors/warnings)
bun run typecheck           # next typegen && tsc --noEmit (strict, zero any)
bunx drizzle-kit check      # Drizzle schema & migration consistency
bun run worker:build        # Bundles build/worker/index.mjs & asserts 0 server-only imports
bun run build               # Next.js production build
```

### Unit & Integration Suites

Copy `env/.env.test.example` to `env/.env.test` and configure a separate `BETTER_AUTH_SECRET`. Test containers run isolated on PostgreSQL `:55432`, Redis `:16379`, and Mailpit SMTP `:11025` / UI `:18025`.

```bash
# 1. Fast DB-free unit tests (with optional V8 coverage)
bun run test:unit
bun run test:coverage:unit

# 2. PostgreSQL + route/API contract integration tests (disposable DBs per suite)
docker compose --env-file env/.env.test -f compose.test.yaml up -d --wait
bun run test:integration
bun run test:coverage:integration
```

### End-to-End & Render Export Tests

Prepare the test database and start the test web server on port `3107`:

```bash
bun --env-file=env/.env.test run db:migrate
bun run db:seed:test
bun run test:web
```

In a second terminal, run the Playwright E2E suite:

```bash
bun run test:e2e
```

To run the real FFmpeg render export E2E spec, also launch the worker against the same test database and storage directory, then execute the render spec:

```bash
# Terminal A: test worker
bun run worker:build
STORAGE_ROOT="$PWD/.local/test-storage" node --env-file=env/.env.test build/worker/index.mjs

# Terminal B: live render export spec
KISALORA_E2E_RENDER=1 bun run test:e2e -- tests/e2e/studio-export.spec.ts --project=en-desktop
```

---

## MCP Integration

External AI coding and creative agents (**Claude Code**, **Codex CLI**, **Antigravity**) can interact directly with Kisalora universes through the Model Context Protocol endpoint at `/api/v1/mcp`.

- Manage scoped personal Bearer tokens (`ksl_...`) in **Studio → MCP Setup** (`/[locale]/studio/mcp`).
- Supports read and write scopes with strict ownership, rate-limit, and moderation enforcement.

---

## Operations & Security

- **Health & Readiness:** `GET /healthz` reports process liveness; `GET /readyz` verifies auth config, seeded PostgreSQL connectivity, writable media storage, and Redis status (`up`, `degraded`, `disabled`, or `down` when `REDIS_REQUIRED=true`).
- **Private Media & Storage Backends:** Private user assets are stored outside `public/` (`STORAGE_BACKEND=local` under `/srv/kisalora/storage` served via `X-Accel-Redirect`, or `STORAGE_BACKEND=s3` for S3-compatible object storage).
- **Backup & Restore Drills:** Coordinated database + media backup and isolated restore verification are implemented in [`scripts/ops/backup.sh`](scripts/ops/backup.sh) and [`scripts/ops/restore-drill.sh`](scripts/ops/restore-drill.sh). Offsite Restic credentials and production monitoring require deployment-specific setup (see [`docs/kisaloka/12-deployment-backup-restore.md`](docs/kisaloka/12-deployment-backup-restore.md)).
- **Safe Defaults:** AI generation and Dodo Payments run in deterministic **mock** mode by default. Paid AI calls, live checkout, and production deploys must never be enabled without explicit owner configuration and authorization.

---

## Documentation

The specifications in [`docs/kisaloka/`](docs/kisaloka/) serve as the agreed planning baseline. Financial, provider, capacity, and launch figures in those documents remain planning assumptions until explicitly validated for production. Real app UI captures live under [`docs/assets/screenshots/`](docs/assets/screenshots/), while layout concepts under [`docs/assets/mockups/`](docs/assets/mockups/) are design references rather than screenshots.

| Document | Purpose |
| --- | --- |
| [`AGENTS.md`](AGENTS.md) | Repository instructions and non-negotiable engineering constraints |
| [`docs/README.md`](docs/README.md) | Engineering, testing, UI, forms, accessibility, and Git workflow guides |
| [`docs/kisaloka/01-product-business.md`](docs/kisaloka/01-product-business.md) | Product definition, audience, and value proposition |
| [`docs/kisaloka/02-brand-design-system.md`](docs/kisaloka/02-brand-design-system.md) | Approved identity, palette, and visual direction |
| [`docs/kisaloka/03-functional-requirements.md`](docs/kisaloka/03-functional-requirements.md) | Product journeys and feature requirements |
| [`docs/kisaloka/04-ux-ui-spec.md`](docs/kisaloka/04-ux-ui-spec.md) | Routes, layouts, loading-state boundaries, and interface behavior |
| [`docs/kisaloka/05-plans-pricing-credits.md`](docs/kisaloka/05-plans-pricing-credits.md) | Proposed plans, entitlements, quotas, and credit amounts |
| [`docs/kisaloka/06-ai-generation-continuity.md`](docs/kisaloka/06-ai-generation-continuity.md) | Provider adapters, generation, and continuity |
| [`docs/kisaloka/07-technical-architecture.md`](docs/kisaloka/07-technical-architecture.md) | Application architecture and implementation patterns |
| [`docs/kisaloka/08-database-schema.md`](docs/kisaloka/08-database-schema.md) | Conceptual relational schema |
| [`docs/kisaloka/09-api-contracts.md`](docs/kisaloka/09-api-contracts.md) | REST API contracts |
| [`docs/kisaloka/10-storage-media-rendering.md`](docs/kisaloka/10-storage-media-rendering.md) | Private file storage, media processing, and export |
| [`docs/kisaloka/11-billing-credit-ledger.md`](docs/kisaloka/11-billing-credit-ledger.md) | Billing, credit ledger, and reconciliation |
| [`docs/kisaloka/12-deployment-backup-restore.md`](docs/kisaloka/12-deployment-backup-restore.md) | Deployment, transactional email, backup, and restore |
| [`docs/kisaloka/13-security-testing.md`](docs/kisaloka/13-security-testing.md) | Security, privacy, and quality gates |
| [`docs/kisaloka/14-implementation-roadmap.md`](docs/kisaloka/14-implementation-roadmap.md) | Milestones and definitions of done |
| [`docs/kisaloka/15-assets-and-design-references.md`](docs/kisaloka/15-assets-and-design-references.md) | Visual reference manifest and usage guidance |
| [`docs/kisaloka/16-source-and-decision-log.md`](docs/kisaloka/16-source-and-decision-log.md) | Accepted decisions, assumptions, and open launch validations |
