<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:f8b3acbc529d1b0232daf24da5023ac154ab5737d13683488da6764f4b9e858c -->
# testing

Maintain meaningful regression tests for changed behavior. Report actual results and commands not run.

## Risk-based coverage

- Find nearby tests, fixtures, fakes, factories, and helpers before adding a new pattern.
- Test observable outcomes and promised contracts, not implementation details that may change freely.
- For a bug, add a scenario that fails before the fix or other evidence that the regression is covered.
- Do not delete or weaken tests just to make the suite pass without fixing behavior.
- Prioritize authentication and authorization, core data access, financial calculations, critical input validation, state transitions, external API integrations with focused fakes, and regressions for known bugs.
- Do not add dedicated tests for simple getters/setters, enums or DTOs, framework boilerplate, third-party wrappers, or minor CSS-only changes.
- Do not chase 100% coverage or add layered mocks only to raise a coverage percentage.

## Scope and execution tiers

- Cover normal paths, boundaries, empty data, invalid input, and relevant dependency failures.
- For access control, test the rightful owner, another user, and unauthenticated access as required by the contract.
- For data UI, check loading, empty, error, and large datasets when the component supports those states.
- Ensure tests do not depend on ordering, wall-clock time, external network, or uncontrolled local data.
- During an authorized daily iteration, run lint/static analysis for changed code and only the test file(s) directly related to the change.
- Keep integration tests for critical validation and business behavior. Use browser E2E for critical user journeys such as sign-in and core CRUD or transaction flows; do not use E2E for every input-validation variation.
- Run the full integration suite only for global test configuration, shared helpers or middleware, core database schema changes, or when explicitly requested. A small change does not justify a full E2E run.
- The repository workflow still requires asking before running tests, lint, typecheck, or builds. This section defines the scope after permission is granted; it does not remove that requirement.

## Compact output and failure handling

- Use fail-fast options and compact reporters. Avoid verbose output unless debugging one isolated failure.
- On failure, inspect the first failure's assertion and stack trace, fix the cause, then rerun the same scoped command before widening coverage.
- Report the exact commands and actual results. Never claim a test or build passed if it was not run or returned a failure status.
- If the environment blocks verification, report the attempted command and specific blocker.

## UI and Playwright verification

- Start with text and DOM checks: browser console errors, failed network requests with HTTP 4xx/5xx responses, an accessibility snapshot, and horizontal overflow checks.
- Use Playwright MCP for these checks when it is available; otherwise use the existing Playwright setup and browser/DOM assertions.
- At the final UI checkpoint, take at most one desktop and one mobile screenshot when visual verification is relevant. Do not take repeated screenshots for small CSS edits.
- Use screenshots to find objective issues such as overlap, clipped text, and unreadable contrast. Leave aesthetic taste for manual developer review.

## Commands for this repository

This project uses Bun, Vitest, Playwright, and ESLint. Laravel/PHP commands such as `php artisan test`, Pest, PHPStan, and Pint do not apply here.

```bash
# Lint only changed files
bunx eslint <changed-file...>

# TypeScript static check (project-wide)
bun run typecheck

# One directly related integration test file
bunx vitest run tests/integration/<file>.test.ts --bail=1 --reporter=dot

# Full integration suite, only for the broader-change cases above or on request
bunx vitest run --bail=1 --reporter=dot

# One critical E2E flow
bunx playwright test tests/e2e/<critical-flow>.spec.ts --max-failures=1 --reporter=dot
```

There is no repository formatter script in `package.json`; do not substitute a PHP formatter or add one solely for a small change.

## Completion report

Keep the final report to six lines or fewer. Include changed files, each verification command and its actual pass/fail result (including test counts when available), and what was not tested automatically. For UI changes, say that aesthetic taste remains for manual review.

[Project context](../project/context.md)
<!-- END my-skill-gweh -->

## Kisalora test suite layout & CI jobs

- **Unit tests (`tests/unit/*.test.ts`)**: Organized per domain (`plans`, `billing`, `generation`, `story`, `timeline`, `support`, `universe`, `mcp-schema-parity`, `admin-audit-sanitization`, `proxy`, `worker-runtime`, `i18n-integrity`, `security-headers`, `provider-contracts`, `provider-and-mail-guards`, `migrate-storage-guards`, `auth-session-gate`, `llm-provider`). Run with `bun run test:unit` or `bun run test:coverage:unit` (writes `coverage/unit/`).
  - `security-headers.test.ts` invokes the real `next.config.ts` `headers()` function directly.
  - `i18n-integrity.test.ts` validates identical EN/ID keys with non-empty values and enforces the client JSX hardcoded-string baseline ceiling (`<= 1`).
  - `support-rag-security.test.ts` verifies every allowed public doc exists on disk and every allowed support href maps to a live App Router page.
- **Integration tests (`tests/integration/*.test.ts`)**: Isolated disposable PostgreSQL database per file via `tests/integration/database.ts`.
  - **Shared route auth harness (`tests/integration/http-harness.ts` & `api-route-inventory.ts`)**: HTTP route suites mock only `@/lib/auth/server` (`getAuth().api.getSession`), `next/headers`, and React `cache` so the real `lib/auth/session.ts` (including `emailVerified` and `disableCookieCache: true`) executes on every route request.
  - **Route auth-guard, CSRF, idempotency, & maintenance sweep**: `api-route-auth-guard.test.ts` scans all `app/api/v1/**/route.ts` files and enforces `401` when unauthenticated (except the shared allowlist in `api-route-inventory.ts`), `403 ORIGIN_FORBIDDEN` on cross-origin/missing-origin mutations, `400 VALIDATION_ERROR` when required `Idempotency-Key` headers are missing, and `503 MAINTENANCE` across the 11 maintenance-gated mutation routes when `MAINTENANCE_GATE_FILE=CLOSED`.
  - **Route contract validation**: `api-route-validation.test.ts` sends guaranteed-invalid JSON (`[]`) and requires `400`/`415`/`422` `ApiError` (never `404` or `500`).
  - **Authorization matrix**: `api-authorization-matrix.test.ts` combines rich per-role assertions with a table-driven `it.each` completeness sweep covering 100% of exported `/api/v1` handlers (plus zero stale allowlist guard).
  - **Webhook route, verification, character slots, & MCP**: Dedicated integration suites cover `app/api/webhooks/payment/route.ts` (`payment-webhook-route.test.ts`), `lib/auth/verification-flow.ts` (`verification-flow.test.ts`), `modules/generation/character-slot.ts` (`character-slot.test.ts`), and `modules/mcp/{protocol,tools}.ts` (`mcp-protocol-tools.test.ts`).
  - **Time & migrations**: `time-boundaries.test.ts` uses fake timers / injected clocks across exact expiry boundaries and February rollovers (with `createInvitation` stamping `createdAt` from the same clock as `expiresAt`). `migrations-upgrade.test.ts` validates upgrade paths (`<0006`, `0006`, `0018`, `0021`) and runtime Postgres parity with `db/schema.ts`.
  - **Scale / N+1 guard**: `query-performance.test.ts` checks 1,050+ assets/jobs cursor stability and bounded SQL query counts per page.
  - Run with `bun run test:integration` or `bun run test:coverage:integration` (writes `coverage/integration/`).
- **E2E tests (`tests/e2e/*.spec.ts`)**: Configured in `playwright.config.ts` with `en-desktop`, `id-mobile`, `en-mobile`, `id-desktop`, `webkit-mobile-safari` (critical flows), and `firefox-smoke` (`landing.spec.ts`).
  - Use `projectLocale(info)` and `isMobileProject(info)` from `tests/e2e/fixtures.ts` rather than hardcoded project-name checks or viewport overrides.
  - Includes `accessibility.spec.ts` (`@axe-core/playwright`, fails only on `serious`/`critical`), `ui-states-and-scale.spec.ts` (empty, client API 500 error, >100 items), `auth-password-reset.spec.ts` (Mailpit reset flow), `billing-checkout.spec.ts` (mock checkout, voucher preview, cancel), and `collaborator-invite.spec.ts` (editor AI gating, reviewer read-only).
  - `jobs-and-portfolio.spec.ts` verifies private `/creators/[slug]` returns `404` and published portfolios render publicly (`200`) without Studio chrome.
- **Provider contract fixtures (`tests/fixtures/providers/`)**: Validated against `dodopayments` and `@fal-ai/client` SDK shapes in `tests/unit/provider-contracts.test.ts`.
- **Optional mutation testing**:
  - `bun run test:mutate` runs Stryker (`stryker.config.json`, unit runner) against `modules/billing/contracts.ts`, `modules/plans/pricing-display.ts`, `modules/plans/catalog.ts`, `lib/auth/session.ts`, and `lib/auth/api.ts` with `thresholds.break: 60`.
  - `bun run test:mutate:integration` runs Stryker (`stryker.integration.config.json`, integration runner) against `modules/credit/ledger.ts`. Not part of required CI.
- **CI workflow (`.github/workflows/check.yml`)**:
  - `web-lint`, `web-typecheck` (with Drizzle zero-drift check), `web-unit` (`ffmpeg` + `test:coverage:unit`), `web-build` (`next build` + `worker:build` + no `server-only` check) run in parallel and converge into the required `web` gate job.
  - `integration-shard` (3 parallel PostgreSQL 17 + Redis 7.4 + ffmpeg shards running `vitest run --shard=X/3 --reporter=blob --coverage`) + `integration` (merges all 3 Vitest blob reports via `--mergeReports` and enforces all global/per-module coverage thresholds).
  - `mutation-shard` (3 balanced parallel Stryker shards at `--concurrency 4` using `stryker.ci-shard.config.mjs`) + `mutation` (merges shard reports via `scripts/ci/merge-mutation-reports.ts`, verifies complete coverage of `stryker.config.json#mutate`, and enforces `thresholds.break`).
  - `e2e-build` builds `.next-test` and `build/worker` once and shares the archive with 7 parallel Playwright runners (`e2e` matrix splitting `en-desktop` across 2 shards plus `id-mobile`, `en-mobile`, `id-desktop`; `e2e-cross-browser` for `webkit-mobile-safari` & `firefox-smoke`; and `e2e-render` with `ffmpeg` + worker `system_heartbeats` check + `KISALORA_E2E_RENDER=1` `studio-export.spec.ts`), using Playwright browser caching and a conditional >20% disk guard.
  - `backup-restore`: disposable local Restic repo running `scripts/ops/backup.sh` and `scripts/ops/restore-drill.sh`.
  - `nginx`: renders `deploy/nginx.conf.template`, verifies direct `/_private_media/` denial, `X-Accel-Redirect` + `Range` 206, and security headers.
  - `provider-sandbox-smoke`: optional manual `workflow_dispatch` job (`run_sandbox_smoke=true`) checking Dodo test mode and ElevenLabs subscription connectivity (`AI_PROVIDER_MODE=off`, `PAYMENT_PROVIDER_MODE=test`) without live billing or paid generation.
