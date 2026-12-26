# Billing & Credit Ledger

## Payment provider decision
Candidate: Dodo Payments (Merchant of Record), because product targets international consumers and seller is in Indonesia. Candidate must be approved for AI image/video/voice generation and credit top-ups. Indonesian merchant eligibility does not guarantee KYC/payout/product approval. Verify current terms, cost, refund/chargeback, settlement currency, payout availability and voice/likeness/content restrictions before live launch. Standard published pricing observed Dec 2026 from 4% + $0.40, additional fees possible; 05 uses conservative reserve not exact fee. No live transactions or credential setup without owner consent. Lemon Squeezy not recommended for new store (official shutdown notice March 2027). Paddle is a potential alternative only after verifying acceptable use and plan/credits constraints; do not integrate multiple payment providers at MVP. Keep adapter.

### Implemented Dodo checkout status
The Dodo adapter creates hosted checkout sessions from server-mapped Test/Live product IDs, and verifies product price and billing frequency before returning the hosted URL. Paid plan products are mapped to a specific plan version and payment mode; an admin must retrieve and verify a draft product against the exact monthly USD version price before activation. Activation rechecks the remote product. Existing v1 subscriptions keep their configured product mapping and stored plan version when a new version becomes active. Top-up products remain configured by server-side code. Signed webhooks are checked against the raw body; successful payments create subscription/top-up grants once, while refunds/disputes remove unused purchased credit and place spent/reserved balances under review. Dodo Test Mode is available in development/staging only; staging cannot select Live Mode. The UI shows provider checkout options, labels Test Mode, and waits for webhook confirmation before crediting.

The current code sends Dodo plan changes and cancellations through the provider API and verifies the scheduled result before updating local state. This integration has not been exercised against Dodo because test credentials, product IDs, merchant/product approval, and a reachable webhook URL are not available in the workspace. The customer portal and automated provider-side reconciliation are not implemented. Do not open paid access until subscription lifecycle and webhook/idempotency behavior pass against the approved Dodo sandbox and the owner confirms merchant approval.

Billing exceptions are stored by provider payment ID, with an optional checkout-intent link. This keeps renewal refunds visible even when they have no checkout intent and permits more than one open review for an account. Admin account lookup shows balances and recent credit ledger entries in the active payment mode. Admin decisions and credit adjustments are actor-audited. Resolving a review as `credited` requires a note, a positive credit amount, explicit confirmation, and an idempotency key; the compensation grant and review decision commit together. Account lookup also supports separately audited manual grants with an operator-provided reason and confirmation. These operations use the append-only credit ledger.

After Dodo signature verification, webhook processing errors are recorded separately by event ID with mode, error code, retry count and last-seen time. A later successful retry clears the failure record. Invalid signatures are not persisted, and raw webhook bodies are never stored for the admin dashboard.
 
```ts
interface PaymentProvider {
  createCheckout(input: CheckoutInput): Promise<CheckoutSession>;
  getSubscription(externalId: string): Promise<ProviderSubscription>;
  scheduleChange(input: ChangePlanInput): Promise<ChangeResult>;
  createPortal(customerId: string): Promise<PortalSession>;
  verifyWebhook(rawBody: Uint8Array, headers: Headers): Promise<VerifiedEvent>;
}
```
Use official API/SDK docs at implementation. Configure product IDs and prices from server mapping (plan/version, pack code) in provider dashboard after approval. No custom checkout handling card data. Mock checkout for dev with signed/simulated events and explicit UI badge, no real charges.

## Lifecycle
- Plan selection → authenticated server checkout request, validate product and account, server maps plan/pack to provider SKU; record checkout intent/idempotency. Return safe checkout URL/token.
- Client success redirect only shows processing; verified provider event confirms payment. Verify raw request body/signature/replay window per official docs and event identity; verify product/currency/amount/customer/user intent; persist unique event with hash and safe record. Respond promptly; use job/outbox for processing; repeated/out-of-order events reconciled against provider API.
- Subscription activates only verified paid period, grants credit once per purchased period keyed by provider/subscription/period or unique transaction; store period start/end from provider (UTC), price version, effective plan. A renewal failure doesn't create credits. Grace policy proposed: retain read/export access and no new paid allocation when period ends; if paid status restored, reconcile actual grant once. Do not guess payment time from client.
- Cancel/downgrade effective period end; schedule in provider. Upgrades proposed next cycle initially; if implementing immediate prorated upgrade, only grant approved difference after settled transaction and avoid duplicate grant. Clearly show effective date/terms. Preserve purchased credits and read/export for retained assets.
- Top-up: active paid plan required to buy, server maps pack, settled payment creates separate nonexpiring purchase grant. Use subscription before purchased. Account downgrade allows purchased credits for standard generation including standard video (but no premium, AI Auto Caption, or clean watermark-free final render; Explorer free plan restricts MP4 export to 720p/30s with Kisalora watermark, and free welcome credits cannot fund video or AI Auto Caption). No transfers/cashout.
- Refund or chargeback: record and reconcile verified event; revoke unused credits from same purchase, never arbitrarily create negative available. If credits spent/reserved or money disputed, suspend further paid generation as needed, mark account review and reconcile; fair reviewed policy required. Avoid deleting creative assets; provide contact/export path where appropriate. Retain legally required records per reviewed policy. No made-up automatic refund terms.

## Append-only ledger
Ledger sources: `WELCOME`, `SUBSCRIPTION`, `TOPUP`, `ADJUSTMENT`, `REFERRAL`. Transaction types `GRANT`, `PURCHASE`, `RESERVE`, `COMMIT`, `RELEASE`, `EXPIRE`, `ADJUSTMENT`. Integer amounts; per-grant expiry, eligibility, source unique IDs. Annual subscriptions use monthly credit drips (`credit_cycles_granted` 1..12) reconciled by the worker so 12 months of credits are never exposed on Day 1. Referral credits unlock ONLY when an invited referee completes their first verified paid subscription (never on signup), expire after 90 days, support optional `REFERRAL_HOLD_DAYS`, and are automatically revoked on refund/dispute clawback alongside a `billing_reviews` alert. Use append-only entries + reservation allocation by grant. No simple mutable `users.credits` field as only source of truth. Optional materialized counters transactional and reconcilable.

Example (400 monthly):
- GRANT +400 available, 0 reserved.
- Reserve 60 for reference kit: available 340, reserved 60.
- Commit 60 successful: available 340, reserved 0; consumed 60.
- Reserve 50 video: available 290, reserved 50.
- Failed with no usable result after reconciliation: RELEASE 50; available 340, reserved 0. Provider bill if any is business cost, not charged as a successful Kisalora generation.

## Reservation transaction
1. Lock owner credit account or equivalent SERIALIZABLE/conditional strategy. Validate authenticated user, active feature flags/plans/quota, model/version, quote expiry/hash, pending/active jobs, cost budget, storage, input refs.
2. Expire eligible unreserved grants by time; select eligible grants earliest expiry first (subscription before purchased; welcome appropriate). Ensure sufficient available and eligible credits; free video and paid-only AI Auto Caption (`audio-whisper`) cannot use welcome credits (`allowWelcome: false`).
3. Write generation job identity, reservations, allocations, ledger, storage reservation and outbox event atomically; uniqueness of idempotency key per user+operation prevents duplicate creation. Do not call provider within DB tx.
4. Worker executes asynchronously and records actual provider attempt(s). On finalized output(s) and local file readiness, lock reservation, settle charges once, release unused amounts, commit metadata/quota atomically. A kit partially successful uses per-output amounts; each output index unique. Release on terminal no output. No release if uncertain remote state until reconciliation; show "pending".
5. For settlement after expiry, reserved allocation remains valid specifically for its job; returned part of an expired grant is forfeited, not usable again. Persist accounting effects.
6. Expiration process idempotent and periodic, no concurrent double-spend. Reconcile counters nightly and after restore; alert on mismatch.

## Operational protection
- Provider global daily and monthly budgets, per-plan maximum cost envelope, rate limiting, queue concurrency, API model kill switch and a per-job max estimated spend. Fail closed for unknown/unverified price or unavailable storage. Admin model changes audited versioned; quote price locked accepted request, new request uses fresh price. Monitor actual provider cost vs credit commits; don't change charges after confirmation; absorb price drift or disable model if necessary.
- Protect welcome grant: one verified account only, duplicate event keys, abuse heuristics bounded (privacy), no automatic top-up, cooldown, IP/account limits, aggregate grant budget.
- Reconciliation job: provider payments/subscriptions/events vs local; provider jobs/usage vs attempts; unresolved submit/cancel/download; expired claims; alert discrepancies. Do not duplicate spend for an unknown external provider request.
- Admin: balances/ledger read with restricted role, manual compensation only with reason/actor and audit, no raw DB edits. Export billing history without PII/card info in logs. Backups retain ledger & provider event IDs; after restoring older snapshot pause payment/AI and reconcile post-backup events before accepting new charges.
