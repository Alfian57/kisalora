# Security, Privacy & Quality Gates

## Security baseline
- Better Auth, email/password + Google OAuth only configured, verify email before welcome grant, secure HTTP-only SameSite session cookies, TLS, CSRF/origin checks for cookie-authenticated mutations; re-authentication for account deletion or security changes. Use supported auth library password hashing/reset flows, no custom crypto. Seeded account access stays blocked until password rotation succeeds, including direct API access. Production and staging seed passwords come from separate protected files mounted only by the seed service. The operator-owned seed emails are provisioned as verified. Verify external OAuth config and callback allowlist.
- Server-side authorization by user + universe/object ownership for every read/list/modify/action, nested references must be same accessible universe. IDOR tests with two users; avoid data leaks via cached RSC, SSR, signed URLs or URL guessing. Admin least privilege, audited admin modifications, no unrestricted browsing of private user assets.
- ORM parameterization, Zod boundary DTOs, limit strings/JSON depth, arrays, uploads, pagination; escape rendered user content, sanitize markdown if allowed. CSP, frame-ancestors, nosniff, referrer policy, HSTS after HTTPS validation. Secrets validated server-only.
- Protect webhook endpoints with actual provider documented signature verification using raw body, replay protection/unique event IDs and bounded payload. Authenticated trusted event mapping; return retryable response on transient DB failure. Log hash/request metadata rather than full sensitive bodies.
- Require a one-time six-digit code for regular email verification. Codes expire after 10 minutes, allow five attempts, and are stored encrypted. An HTTP-only, encrypted continuation cookie binds the browser to the pending account for 30 minutes. Rate limit login, register/verify, upload, generation, checkout and exports by account/IP with privacy-minimal metadata; PostgreSQL-backed or proxy-based mechanism must persist across restarts/instances and avoid unbounded DB growth. Global AI cost budgets and job quotas, feature/model kill switch.
- File validation magic/MIME + decode caps, file path traversal/symlinks/zip slip prevention, no unsafe SVG/html, malicious archives denied, safe names; FFmpeg subprocess argument allowlist, time/CPU/memory constraints and network protocol restrictions. Isolate worker; reject arbitrary source URLs. Provider downloads allowlist HTTPS hosts plus resolve/check IP for SSRF, reject private/link-local/loopback/cloud metadata and redirects, cap size/time; if possible configure egress firewall per provider. No secrets in uploads or user file paths. Private X-Accel-Redirect + Range authorization tests.
- Data privacy: send minimum necessary references to provider, disclose external processing + retention controls, short-lived provider-access links, delete according to reviewed terms. Avoid logging prompts, references, voice/dialogues or PII; admin access audited. Store payment identifiers only, not card numbers. Encrypted offsite backup with protected keys (12).
- Content moderation and acceptable use: licensed/original assets, prohibit unconsented likeness, deepfakes/impersonation, explicit exploitation/illegal content. Licensed voice library only; no custom cloning in MVP. Moderate user-provided prompt/input and provider output per approved provider and MoR policies. Provide report/support and admin review, not an unsupported claim that all content is reviewed or safe. Privacy/terms/AUP drafts require legal/provider review before public operation.

## Test strategy
Use Vitest unit/integration on isolated PostgreSQL + temp storage and mock provider (no real paid requests); Playwright E2E bilingual. Use actual PostgreSQL integration for transactions, constraints, concurrency. Tests deterministic; dev seed includes separate users/plans and fictional demo data. Test migrations fresh and upgrade from previous schema. Test failure-after-provider-submit and timeout reconciliation.

| Area | Required test cases |
|---|---|
| Auth | sign-up/verification/session, valid/invalid login/reset, seeded-password rotation and feature gate, duplicate welcome grant, locale switch, admin rejected for user |
| Ownership | another user cannot get/list/update/delete asset, universe, ref, shot, job, export, billing; no cross-universe attachments; direct internal media URL denied |
| Quota | concurrent create/upload/version updates cannot exceed limit; archived/trash counts; downgrade retains read/export; reserved bytes commit/release; global disk cutoff |
| Credit | 400 grant, reserve/commit/release, insufficient, parallel requests, expired grants, top-up carry over, free video purchase-bucket exception, partial kit success, double webhook, idempotency payload conflict, unknown provider submit |
| AI jobs | mocked success, queue delayed, outbox crash, invalid webhook, duplicate/out-of-order, failed/cancelled, CDN expired/download retry, partial result, provider cost cap, no duplicate paid job |
| File | invalid MIME, oversize, interrupted upload, corrupt file, path traversal/symlink, SSRF blocked, unauthorized Range, 206 streaming, orphan recovery |
| Continuity | immutable approved refs, missing ref, known state mismatch, intentional override, stale check invalidation, shot regenerate preserves approval |
| Pricing/payment | display exact canonical limits localized, server SKU/price cannot be tampered, no entitlement on redirect, renew once, schedule downgrade, refund/reconciliation, disputed state |
| Render/export | invalid trims/ratio/duration/source refs, count reserve, repeated output finalization no double charge, FFmpeg failure bounded/released, exported JSON/MD has no secrets, safe ZIP |
| UI | desktop/mobile EN/ID, keyboard focus, accessible contrast, empty/loading/failed states, broken network, retry/no credits, all actionable buttons wired |
| Ops | fresh compose, restart web/worker, no data loss in persistent mount, migration from previous DB, backup failure + alert, coherent restore drill with mocked integrations, ledger reconciliation pause |
 
## Release definition of done
- Unit, relevant integration, E2E, lint, strict tsc, production build pass; any exclusions explicitly reported, no generated fake success.
- Accessible design: keyboard, labels, visible focus, contrast AA, responsive 320px+, reduced motion, no text baked into UI; check both locales.
- Every paid endpoint server-validates plan, balances/quota/ownership, idempotency, retention and budget. No production API keys in git or client. Mock provider clearly distinguished.
- Approved legal/policy and product/payment provider terms (not automatic approval); real AI smoke tests on explicit owner-approved spend before enabling each model.
- Health checks, audit and monitoring, offsite encrypted backup validated and restore rehearsal recorded, rollback strategy; production seeder non-destructive.
- Run security dependency/image scanning, review risky handlers, privacy disclosure and asset licensing. Report limitations and untested behavior, not claims of security certification.
