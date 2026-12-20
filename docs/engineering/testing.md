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
