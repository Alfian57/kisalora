<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN:nextjs-agent-feedback -->

## Report Next.js feedback

The project owner enabled `experimental.agentFeedback`, authorizing this feedback pass. When enabled, `next dev` writes this block and restores it if removed. Commit `AGENTS.md` with your work to keep the tree clean.

During the current user request, retain anonymized facts as feedback candidates for meaningful or recurring Next.js issues:

- Crashes, hangs, OOMs, or unexpected slowness
- Incorrect behavior, output, errors, or diagnostics
- Missing, unclear, or conflicting documentation
- Unexpected CLI, codemod, Skill, or upgrade behavior and non-obvious workarounds

Continue the current user request without reporting immediately. Routine debugging is not feedback. Verify changes before retaining them as feedback candidates. Never retain code, logs, paths, URLs, secrets, personal information, or project-specific data.

Retain qualifying friction even if it is later fixed or worked around; record the final outcome during the reporting pass.

Before the final response, run one reporting pass. If candidates remain, run `npx --no-install next internal agent-feedback-instructions` once from the directory whose `package.json` declares `next` without piping or truncating its output. Follow its output or error guidance. If a network sandbox blocks it, retry with network access; if it still returns no output, continue normally.

<!-- END:nextjs-agent-feedback -->

<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:0f242328aed198d985fab26ef86591b5d198dca1357952389636f8c1f7599931 -->
Start with the [index](docs/README.md). Before editing code, read the [my-skill-gweh skill](.agents/skills/my-skill-gweh/SKILL.md) and follow its matching section; read only the relevant skill guide linked from that section. Open the [project workflow](docs/project/workflow.md) before running checks or changing Git state, and follow more specific repository instructions. For database work, ask whether production may be reset: if yes, edit existing migrations; if no, add a data-preserving migration.
<!-- END my-skill-gweh -->

## Kisalora project context

Build Kisalora as an approachable bilingual creative universe studio for beginners and independent creators. Help users develop original characters and worlds, organize assets, plan stories, and produce media from approved creative references. This is a guided creative workspace, not merely a prompt-to-image wrapper.

The specifications in [`docs/kisaloka/`](docs/kisaloka/) are the agreed planning baseline. Before changing a product domain, read its relevant specification and visual references. Treat financial, provider, capacity, and launch details as assumptions until validated. If specifications conflict, stop and raise the conflict rather than choosing silently; update an authoritative document only after an owner decision.

### Product and engineering constraints

- Keep a single full-stack Next.js App Router codebase with strict TypeScript, Node.js runtime where required, no `src/` directory, and a modular monolith. The repository currently uses Bun; do not switch package managers without an owner decision. Keep business logic in domain services rather than route handlers or React components.
- The application uses PostgreSQL with Drizzle and separate web and Node.js worker processes in Docker Compose, with pg-boss backed by PostgreSQL as the durable transactional job queue. Redis 7.4 is authorized strictly as an ephemeral, fail-open cache, atomic rate limiter, and cross-process invalidation/coordination layer (never as the durable database, job queue, or source of truth for credits/billing). Do not introduce a separate API service or Kubernetes for the MVP.
- Validate API boundaries with Zod and DTOs; client operations and external integrations use `/api/v1/` route handlers, while Server Components may call server services directly. Keep authorization, ownership, entitlement, quota, and rate-limit checks on the server. Use database transactions, constraints, idempotency, and explicit state transitions for sensitive workflows; never trust client-supplied plan, price, user, or owner IDs.
- Store user media on persistent private storage under `/srv/kisalora/storage`, shared by web and worker. Do not persist private user files in `public/`, container writable layers, build output, or temporary provider CDN URLs. Enforce storage quotas server-side; serve private media only through authorized streaming with the `X-Accel-Redirect` design in the storage specification.
- Support English and Indonesian at `/en` and `/id`, with English as the default. Localize user-facing UI and keep interface locale separate from story, prompt, and voice language.
- Follow the approved identity and visual direction in `docs/kisaloka/02-brand-design-system.md`: forest green, antique gold, and ivory; no purple; modern fantasy marketing with a clear, productivity-focused studio. Mockups and demo images are references, not UI screenshots or evidence of implemented behavior.
- Follow the strict loading-state boundary in `docs/kisaloka/04-ux-ui-spec.md#loading-states`: full-screen loading screens (landing opening-scene cover, root/shell entry boundaries, and standalone routes without persistent chrome) must use `PageLoading` (`app/loading-state.tsx`) with the Kisalora emblem and progress bar—never replace them with full-screen skeletons. Use skeletons (`app/content-skeleton.tsx`, `app/studio-skeletons.tsx`) only for dynamic components and in-shell content regions.
- Keep AI and billing credentials server-side. Development and tests use deterministic mock providers by default, with mock output clearly labeled. Enable paid AI calls or real checkout only when explicitly configured and authorized by the owner.
- Keep the credit ledger append-only. Reserve credits before generation and commit or release each reservation exactly once. Enforce entitlements, rate limits, job limits, storage quotas, and ownership on the server.
- Treat coordinated database and media backups, encrypted offsite retention, monitoring, and restore testing as required before production, as specified in `docs/kisaloka/12-deployment-backup-restore.md`.

For checks, Git operations, and task workflow, follow [`docs/project/workflow.md`](docs/project/workflow.md) and the relevant project guides. Detailed product, API, security, storage, and rollout requirements belong to their corresponding specifications under `docs/kisaloka/`.
