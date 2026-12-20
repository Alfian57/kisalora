# Kisalora

Kisalora is a bilingual creative universe studio for aspiring AI creators, independent storytellers, and hobbyists. It helps people design original characters and worlds, organize creative assets, plan stories, and turn approved references into images, video, and voice. The product is a guided creative workspace, not just a prompt-to-image tool.

The product and engineering documents in [`docs/kisaloka/`](docs/kisaloka/) are the agreed planning baseline. They describe proposed behavior and launch assumptions; they do not prove that those features are implemented or that provider, pricing, or capacity assumptions are validated. If requirements conflict, raise the conflict before implementation and update the authoritative document only after an owner decision.

## Getting started

Use Bun 1.4.5, Node.js 24 LTS, and Docker Compose for local development. Copy `.env.example` to `.env.local` and set `BETTER_AUTH_SECRET` to a unique value of at least 32 characters. For example, generate one with `openssl rand -base64 48`.

```bash
bun install
bun run dev:all
```

`dev:all` creates the local storage folder, starts the PostgreSQL container, waits until it is healthy, applies database migrations, seeds the development accounts and plan catalog, then starts the Next.js development server. Stop the server with `Ctrl+C`; stop PostgreSQL when you are done with `docker compose --env-file .env.local -f compose.dev.yaml down`.

For an optimized local preview, run `bun run start:all`. It repeats the database setup, builds the app, then starts the built Next.js server on `127.0.0.1:3000` using staging and mock provider settings. Verification and reset messages are written to `.local/storage/mail/` in this mode.

Open [http://localhost:3000](http://localhost:3000) for the bilingual landing page. English is the default for new visitors, and returning visitors keep their saved language. The page walks through Kisalora's creative workflow with a fictional Verdant Archive storyboard and a preview of the plans. From `/en` or `/id`, create an account, open its verification message in `.local/mail/` (or `.local/storage/mail/` when using `start:all`), and sign in. The studio supports blank projects and an editable Verdant Archive example. You can upload a private reference image, approve it, attach it to a character or location version, add scenes and shots, and download the project's JSON and prompts. Original images download separately from the asset library.

`bun run db:seed:dev` also creates one `user` and one `admin` account; their email identifiers are defined in `db/seed-accounts.ts`. In development/test their initial password is `password`; each account must verify its email and change that password before using the studio. Production and staging require distinct 12–128 character `KISALORA_SEED_USER_PASSWORD` and `KISALORA_SEED_ADMIN_PASSWORD` values supplied through the protected environment. Seed reruns do not overwrite existing passwords.

Run `bun run worker:dev` in a second terminal to process queued image, video, voice, and render jobs. In mock mode, media is generated locally and labeled as mock; video is a still-image animation and audio is a tone. In staging, Dodo Test Mode can be enabled with dedicated test credentials, product IDs, and a reachable webhook endpoint. Dodo credits are granted only after a verified webhook. Subscription management through Dodo is not yet connected. Paid plans can export private H.264/AAC MP4 files with optional audio and burned subtitles.

Operators can run `scripts/ops/backup.sh` and `scripts/ops/restore-drill.sh` with the documented Restic and isolated PostgreSQL settings. The local backup/restore drill passed; an offsite repository and scheduled monitoring still need deployment configuration.

`/healthz` reports process liveness. `/readyz` checks auth configuration, the seeded database, and writable storage. Public pricing shows the proposed tiers as a preview.

An operator with database access can grant an existing verified account access to the aggregate-only `/en/admin` and `/id/admin` views using `bun run db:grant-admin <email>`.

Run the static checks with:

```bash
bun run lint
bun run typecheck
bun run build
```

Run PostgreSQL integration checks against a separate local database:

```bash
docker compose -f compose.test.yaml up -d --wait postgres
bun run test:integration
```

The suite defaults to port 55432 and the `kisalora_test` database. To use another local PostgreSQL 17 instance, set `TEST_DATABASE_URL` to its `kisalora_test` database using a role that can create disposable test databases.

The [deployment guide](docs/kisaloka/12-deployment-backup-restore.md#manual-studio-deployment-staging) describes the staging container configuration for the current studio.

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
