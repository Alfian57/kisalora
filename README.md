# Kisalora

Kisalora is a bilingual creative universe studio for aspiring AI creators, independent storytellers, and hobbyists. It helps people design original characters and worlds, organize creative assets, plan stories, and turn approved references into images, video, and voice. The product is a guided creative workspace, not just a prompt-to-image tool.

The product and engineering documents in [`docs/kisaloka/`](docs/kisaloka/) are the agreed planning baseline. They describe proposed behavior and launch assumptions; they do not prove that those features are implemented or that provider, pricing, or capacity assumptions are validated. If requirements conflict, raise the conflict before implementation and update the authoritative document only after an owner decision.

## Getting started

Use Bun 1.4.5, Node.js 24 LTS, and Docker Compose. Copy `env/.env.development.example` to `env/.env.development` and set `BETTER_AUTH_SECRET` to a unique value of at least 32 characters. Generate one with `openssl rand -base64 48`. If you have a root `.env.local`, move any current development values into the new file, then move the old file out of the checkout so Next.js uses the selected environment.

```bash
bun install
bun run dev:all
```

`dev:all` starts PostgreSQL, Mailpit, and Redis, applies migrations, prepares the seed accounts and catalog, builds and starts the background generation/render worker, and starts Kisalora at [localhost:3000](http://localhost:3000). For an optimized loopback-only preview (including the worker), use `bun run start:all`. Both commands deliver development mail to [Mailpit](http://127.0.0.1:8025) and connect to local Redis on `127.0.0.1:6379` (with automatic fail-open memory fallback when Redis is off). Stop both the web server and worker with `Ctrl+C`, and stop the containers with `docker compose --env-file env/.env.development -f compose.dev.yaml down`.

Register at `/en/sign-up` or `/id/sign-up` and enter the code from Mailpit. The code is valid for 10 minutes and can be resent after two minutes. Signing in with correct credentials before verification returns to the same flow without asking for an email again. The verified user goes directly to the Studio or the requested in-app page. Password reset emails contain a link.

The development seeds are `kykyrizky57@gmail.com` (user) and `alfiangadingsaputra@gmail.com` (admin). Both are preverified and must change the local temporary password (`password`) on first sign-in. On existing development data, `dev:all` can replace the two legacy seed addresses in place if their current passwords still match the development seed password. Reruns preserve rotated passwords. Use the deployment guide to prepare separate production password files.

Both `dev:all` and `start:all` automatically run the background worker alongside the web server (`bun run worker:dev` remains available if you want to run the worker standalone in a separate terminal) to process queued image, video, voice, and render jobs. In mock mode, media is generated locally and labeled as mock; video is a still-image animation and audio is a tone. In staging, Dodo Test Mode can be enabled with dedicated test credentials, product IDs, and a reachable webhook endpoint. Dodo credits are granted only after a verified webhook. Subscription management through Dodo is not yet connected. Paid plans can export private H.264/AAC MP4 files with optional audio and burned subtitles.

Open Studio and select **Try a sample project** to create The Verdant Archive. Its private media, storyboard, and 15-second edit are ready to preview. On an eligible plan, open **Edit** to change the composition and **Export** to render a scene or range.

The Studio changes update existing Drizzle migrations. Start with a fresh database for this version. For an installation with data, create a coordinated database and media backup before planning any reset or data import. The normal migration command skips versions that have already been applied.

Operators can run `scripts/ops/backup.sh` and `scripts/ops/restore-drill.sh` with the documented Restic and isolated PostgreSQL settings. The local backup/restore drill passed; an offsite repository and scheduled monitoring still need deployment configuration.

`/healthz` reports process liveness. `/readyz` checks auth configuration, the seeded database, writable storage, and Redis cache readiness (`up`, `degraded`, `disabled`, or `down` when `REDIS_REQUIRED=true`). Public pricing shows the proposed tiers as a preview.

An operator with database access can grant an existing verified account access to the role-gated `/en/admin` and `/id/admin` workspaces using `bun --env-file=env/.env.development run db:grant-admin <email>`.

Run the static checks with:

```bash
bun run lint
bun run typecheck
bun run build
```

Copy `env/.env.test.example` to `env/.env.test` and set a separate `BETTER_AUTH_SECRET` for the test web server. The test PostgreSQL uses port 55432, Redis uses port 16379, and Mailpit uses SMTP port 11025 and inbox port 18025.

```bash
docker compose --env-file env/.env.test -f compose.test.yaml up -d --wait
bun run test:integration
bun --env-file=env/.env.test run db:migrate
bun run db:seed:test
bun run test:web
```

With the test web server running on port 3107, run `bun run test:e2e` in another terminal. Integration tests create disposable databases using the local `kisalora_test` connection.

The browser export test uses a real render worker and mock billing. Keep the test web server running, then start the worker with the same test database and storage directory.

```bash
bun run worker:build
STORAGE_ROOT="$PWD/.local/test-storage" node --env-file=env/.env.test build/worker/index.mjs
```

Run the export test from a separate terminal with the test worker active.

```bash
KISALORA_E2E_RENDER=1 bun run test:e2e -- tests/e2e/studio-export.spec.ts --project=en-desktop
```

The [deployment guide](docs/kisaloka/12-deployment-backup-restore.md#studio-deployment-and-transactional-email) covers the production environment, Postfix, DNS, and protected seed credentials.

## Project documents

| Document | Purpose |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Agent instructions and non-negotiable project constraints |
| [`docs/kisaloka/01-product-business.md`](docs/kisaloka/01-product-business.md) | Product definition, audience, and value proposition |
| [`docs/kisaloka/02-brand-design-system.md`](docs/kisaloka/02-brand-design-system.md) | Approved identity, palette, and visual direction |
| [`docs/kisaloka/03-functional-requirements.md`](docs/kisaloka/03-functional-requirements.md) | Product journeys and feature requirements |
| [`docs/kisaloka/04-ux-ui-spec.md`](docs/kisaloka/04-ux-ui-spec.md) | Routes, layouts, and interface behavior |
| [`docs/kisaloka/05-plans-pricing-credits.md`](docs/kisaloka/05-plans-pricing-credits.md) | Proposed plans, entitlements, quotas, and credit amounts |
| [`docs/kisaloka/06-ai-generation-continuity.md`](docs/kisaloka/06-ai-generation-continuity.md) | Provider adapters, generation, and continuity |
| [`docs/kisaloka/07-technical-architecture.md`](docs/kisaloka/07-technical-architecture.md) | Application architecture and implementation patterns |
| [`docs/kisaloka/08-database-schema.md`](docs/kisaloka/08-database-schema.md) | Conceptual relational schema |
| [`docs/kisaloka/09-api-contracts.md`](docs/kisaloka/09-api-contracts.md) | REST API contracts |
| [`docs/kisaloka/10-storage-media-rendering.md`](docs/kisaloka/10-storage-media-rendering.md) | Private file storage, media processing, and export |
| [`docs/kisaloka/11-billing-credit-ledger.md`](docs/kisaloka/11-billing-credit-ledger.md) | Billing, credit ledger, and reconciliation |
| [`docs/kisaloka/12-deployment-backup-restore.md`](docs/kisaloka/12-deployment-backup-restore.md) | Deployment, operations, backup, and restore |
| [`docs/kisaloka/13-security-testing.md`](docs/kisaloka/13-security-testing.md) | Security, privacy, and quality gates |
| [`docs/kisaloka/14-implementation-roadmap.md`](docs/kisaloka/14-implementation-roadmap.md) | Milestones and definitions of done |
| [`docs/kisaloka/15-assets-and-design-references.md`](docs/kisaloka/15-assets-and-design-references.md) | Visual reference manifest and usage guidance |
| [`docs/kisaloka/16-source-and-decision-log.md`](docs/kisaloka/16-source-and-decision-log.md) | Accepted decisions, assumptions, and open launch validations |
| [`docs/README.md`](docs/README.md) | Repository engineering and application guidelines |

Visual references and fictional demo assets are under [`docs/assets/`](docs/assets/). Treat mockups as layout guidance, not screenshots or proof of working features. Use the approved logo and build responsive, interactive UI with real components.

## Implementation principles

- Work in small roadmap milestones; do not attempt an unreviewed one-shot implementation.
- Use deterministic mock providers by default in development and tests. Clearly label mock output.
- Keep AI and billing credentials server-side. Do not make paid provider calls, create real checkouts, or deploy without explicit owner authorization.
- Treat the pricing, provider, capacity, and business figures in the specs as assumptions until validated.

## Test pyramid & MCP integration

- Run fast DB-free unit tests with `bun run test:unit`, PostgreSQL/route integration tests with `bun run test:integration`, and Playwright E2E flows with `bun run test:e2e`.
- External AI agents (Claude Code, Codex CLI, Antigravity) can connect to `/api/v1/mcp` using scoped personal Bearer tokens (`ksl_...`) managed in **Studio → Settings → MCP Access**.
