# Deployment, Backup, Disaster Recovery & Operations

## Initial topology
Single VPS (proposed 4 vCPU, 8 GB RAM, 160 GB SSD, no GPU; adjust using load/disk data). Ubuntu/Debian supported LTS, Docker Engine + Compose, Nginx TLS reverse proxy. Web, worker, PostgreSQL, Nginx, and outbound Postfix containers; dedicated private network, only ports 80/443 public; restrict SSH to owner/key access via firewall. No public database ports, no root app container, no Docker socket in app. Pin image versions and GHCR immutable SHA tags; one production environment; staging optional separate namespace/VPS. Domain not checked or reserved. Use configured APP_URL.

```text
compose services:
  nginx        ports 80/443; app network; private files read-only
  web          Next.js standalone or next start, internal 3000
  worker       same code/image; separate node worker entrypoint
  postgres     persistent PGDATA, internal only
  smtp         private submission, persistent outbound queue, TCP 25 egress
```
- Use multi-stage Dockerfile, non-root user for app, lock dependencies, Sharp/FFmpeg/FFprobe only in images needing them. Separate worker command, resource limits; worker max one local render initially.
- Shared host bind mount /srv/kisalora/storage into web/worker, read-only into Nginx for internal media. PostgreSQL volume independent; /srv/kisalora/backups is optional local staging only. Restrictive host ownership, disk reserved headroom; temporary on same filesystem for atomic rename. Do not mount entire host into containers.
- Nginx: HTTPS certificate/renewal, HTTP→HTTPS, forwarded proto/address, proxy body limit plus app exact upload limits, disable proxy buffering where streaming/SSE required, verified timeouts, access logs redacted; internal media location only. No direct public storage URL. Support Range.
- Env files on VPS with mode 0600; use secrets management as needed; no secrets baked into image or GitHub log. Backups of secrets handled encrypted separately from code, access restricted.
- Health: /healthz liveness minimal; /readyz readiness DB/config/storage, independent provider status; worker heartbeat. Maintenance mode blocks new writes/generations with explicit retry message. Graceful drain/checkpoint, restart policy, log rotation.

## Studio deployment and transactional email

Build the Dockerfile's `web` and `database` targets from the same revision. Copy `env/.env.production.example` to a protected `env/.env.production` file with mode 0600. Set the immutable images, use `postgres` as the database hostname, and set `APP_URL` to the HTTPS site origin. Prepare the storage and operations mounts and the Nginx TLS directory. The app and Nginx run as UID/GID 1000. Supply `fullchain.pem` and `privkey.pem`.

Prepare a sender domain you control. Set `MAIL_FROM` to an address on `MAIL_SENDER_DOMAIN` and `SMTP_HOSTNAME` to the Postfix hostname. Configure its A record and have the VPS provider set the sending IP's PTR to the same hostname. Allow outbound TCP 25 and add the VPS IP to the sender domain's SPF policy. Use a separate staging configuration with `MAIL_TRANSPORT=file` and the production-mail profile disabled to collect messages under the staging storage root.

Create `/srv/kisalora/secrets/dkim` as a protected directory. In production set `COMPOSE_PROFILES=production-mail`. The SMTP service generates and persists a signing key and public DNS record for selector `kisalora`. Publish the generated public TXT record at `kisalora._domainkey.<sender-domain>` and configure DMARC for the same domain. Web uses plain SMTP on a dedicated internal Docker network shared only with Postfix. Postfix uses a separate network for internet egress, requires TLS for delivery to recipient mail servers, and keeps queued mail on a dedicated volume. Verify delivery to Gmail and inspect SPF, DKIM, and DMARC results in the received headers before opening public sign-ups. See [Postfix Basic Configuration](https://www.postfix.org/BASIC_CONFIGURATION_README.html) and [Gmail sender guidelines](https://support.google.com/mail/answer/81126).

Create distinct random 12–128-character passwords in the protected files named by `SEED_CREATOR_SECRET_FILE` and `SEED_ADMIN_SECRET_FILE`. Keep the files readable by UID 1000 in the seed container and inaccessible to unrelated users. On a new database, the seed service creates the verified user `kykyrizky57@gmail.com` and admin `alfiangadingsaputra@gmail.com`. Both must rotate the initial password after sign-in. Keep staging and production password files separate.

```bash
docker compose --env-file env/.env.production -f compose.deploy.yaml up -d --wait postgres smtp
docker compose --env-file env/.env.production -f compose.deploy.yaml run --rm migrate
docker compose --env-file env/.env.production -f compose.deploy.yaml run --rm seed
docker compose --env-file env/.env.production -f compose.deploy.yaml up -d --wait web nginx
```

For a database with the legacy seed accounts, take a backup and place their current passwords in the two seed secret files. Run `docker compose --env-file env/.env.production -f compose.deploy.yaml run --rm seed bun run db:seed:prod --replace-legacy` while the web service is stopped for maintenance. The transaction checks the current credentials, expected roles, and address conflicts, then moves the legacy users to the new addresses with their IDs and data intact. Existing sessions, links for password reset, and social login links tied to the previous identity are revoked. Sign in with the current password to rotate it.

The readiness endpoint returns `200` after auth configuration, the plan catalog, and writable storage are available. For production, check SMTP separately by testing registration and reset delivery, inspecting Postfix service health and queue length, and investigating deferred or rejected deliveries. Keep OTPs, password-reset links, and private DKIM keys out of logs and public artifacts.

For isolated staging, use a separate Compose project, database, storage, configuration, and secrets. Set `KISALORA_ENV=staging`, `MAIL_TRANSPORT=file`, and leave `COMPOSE_PROFILES` empty except for the profiles needed in staging. Build the Dockerfile's `worker` target from the same revision and set `KISALORA_WORKER_IMAGE`. Enable the simulation profile with mock AI and billing, or use dedicated Dodo Test credentials with approved staging webhooks. Paid production requires the release gates below, including a verified offsite backup and restore rehearsal.

## CI/CD
PR: lint, formatting, tsc --noEmit, test unit/integration (Postgres service), build; selected E2E mocked providers. Main: build Docker image, scan dependencies/image, tag commit SHA, push GHCR. Deployment approval (manual first), SSH deploy restricted key/script, capture current tag, run coordinated pre-migration backup, migration once under lock, start services with pinned tag, health check + smoke, rollback app only if schema backward-compatible. No destructive auto migrate or production seeder on every request. DB schema incompatible migration → reviewed restore or forward fix with billing reconciliation; avoid automatic destructive rollback. Immutable version/environment record. Production config/model enablement manual after validation; startup checks prevent accidental mock/live mislabel.

## Backup strategy (mandatory before paid launch)
**Requirement:** local media is business data. A same-disk backup, Docker volume, replication, Git repository or provider CDN is not a disaster recovery backup. Back up PostgreSQL metadata + local file storage together, config + deployment version, and critical billing/job ledger state. Use encrypted offsite repository on physically separate VPS/storage host via SSH/SFTP; no AWS S3 or MinIO needed.

Recommended tool: restic repository via SFTP on separate host (or validated encrypted equivalent); PostgreSQL logical dump `pg_dump -Fc` + globals/roles needed for restore; media immutable file tree and manifest, config/secrets in separate encrypted restricted backup. Use SSH key and known_hosts (verify host key), separate repository password backed up independently of production in owner's password manager/offline copy. Least-privilege SFTP account; prefer append-only/immutable/offsite retention or snapshots and separate delete credentials if feasible; ensure production compromise cannot delete all backup copies. Avoid storing recovery secret only on the VPS. Backup host separate failure domain/provider/location when practical, verify capacity and traffic.

### Proposed backup SLO & schedule
- RPO: ≤24h for coordinated DB+media disaster restore; RTO target ≤4h for early small data set, **must be measured**, not guaranteed.
- Nightly coordinated backup (e.g. 02:00 UTC, choose low-traffic window; configure schedule UTC). Pre-release/pre-migration backup before risky changes.
- Optionally frequent separate DB snapshots (hourly for billing/job analysis) or WAL/PITR later; do not mix a newer DB dump with an older media snapshot without reconciliation. Daily coherent restore set is primary initially.
- Retain 7 daily, 4 weekly, 6 monthly successful snapshots (proposed); per-policy deletion retention disclose. Retention prune under protected credential after successful check and never delete last known good snapshot. Weekly repository check (sample data integrity), monthly full restore drill in isolated environment; record actual RPO/RTO.
- Backups cover private uploads/approved and draft versions/references/videos/audio/persistent exports as required; exclude transient scratch, node_modules, build/cache, logs not needed, in-progress ephemeral partials. DB metadata and selected file exclusions must align (e.g. expire/remove disposable export metadata before backup or include it). Keep recoverable trash required by policy. Separate backup staging capacity; don't saturate production disk.
- Check cost and storage capacity (video, retention/dedup, bandwidth); monitor last successful coherent backup age, duration, byte count, checksum/integrity, repo availability, credentials validity and restore drill age. Alert if failure or >24h stale. Fail closed for unsafe risky releases; protect billing operations during unreconciled restore.

### Consistent backup procedure
Initial practical approach: short coordinated maintenance/drain rather than pretending independently timed database dump + live rsync are atomic. For larger data, use coordinated FS/volume snapshots with a documented DB consistent point, then stream offsite while service resumes (validate snapshot capabilities). Do not copy live PGDATA as a normal file backup.
1. Acquire exclusive backup lock (flock/job lock). Confirm free space/remote health; record UTC run ID, app Git SHA, DB version, schema/migration state.
2. Enable write maintenance gate on web and worker (still allow read if safe). Stop new uploads/generation/render submissions, drain or checkpoint active jobs and finalizations, pause cleanup/deletes, pause ledger/queue mutation. Ensure payment/provider notifications are either durably queued until resume or return retryable response per provider contract; external events are later reconciled. No unsupported claim of exactly-once. If drain timeout, mark run failure and retry later; do not create misleading consistent snapshot.
3. Record manifest of READY persistent file keys, size and SHA-256; reconcile missing/orphans and in-progress temp. Mark coherent point in time. Create PostgreSQL logical dump via pg_dump -Fc using secure connection + version-compatible client; collect roles/extension/config necessary using safe protected dump of globals if required. Avoid secrets in logs and raw credentials in manifest. Dump while writes frozen. Validate dump is readable with pg_restore --list.
4. Back up DB dump + manifest + persistent media + deployment config/version as one restic run tagged with run ID / consistent point. If snapshotting disk to avoid maintenance downtime, snapshot DB-consistent file set while paused, then backup read-only snapshot after resuming. Without snapshots, keep mutation gate until read/copy of media is complete. Optional local staging only is not sufficient; encrypt in transit and at rest.
5. Verify restic command success, snapshot ID, manifest/hash/dump listing and remote repository check; record backup run metadata and schedule drill. Flush logs safe. Resume web/worker/cleanup using trap/failure handling on all exit paths; catch up webhook/provider reconciliation. On failure, report alert, do NOT prune previous good backups.
6. Delete temporary staging after confirmed backup and safe conditions. Run retention/prune with separate privileged credentials, not blindly after failure. Prevent overlapping backup/restore and deploy.

### Implemented backup commands
`scripts/ops/backup.sh` and `scripts/ops/restore-drill.sh` implement the coordinated backup and isolated restore workflow. They use the configured Compose services by default; `KISALORA_BACKUP_DB_MODE=url` and `KISALORA_COMPOSE_CONTROL=0` support local drills. The backup script closes the shared maintenance gate, pauses the worker, dumps PostgreSQL, checks the dump, hashes private media, writes a manifest, and stores one coherent snapshot in Restic. The restore script requires `KISALORA_RESTORE_ISOLATED=YES`, a fresh empty target directory and an empty isolated database; it verifies the dump and all ready asset hashes, restores without cleaning existing objects, and checks the credit-reservation invariant. It leaves restored data in the isolated target. Both scripts atomically write `backup.status` or `restore.status` in `KISALORA_OPERATIONS_HOST`; the admin overview reads those safe status records without backup credentials. Make the host operations directory group-readable by the web runtime group (UID/GID 1000 by default); set `KISALORA_OPERATIONS_GID` if deployment uses a different group. The scripts keep the gate and status files mode-restricted.

The local drill completed on 2026-12-18 with a disposable Restic repository, PostgreSQL dump, and two PNG files uploaded through the application. The isolated restore verified both storage checksums, restored into a fresh PostgreSQL database, and checked the credit reservation, per-owner available/reserved balance, and per-grant ledger invariants. This verifies the scripts and local Restic flow; it does not verify SFTP/offsite credentials, a separate failure domain, production disk capacity, scheduled backups, or alerting. Those remain required before paid launch.

The following command block is an operator outline, not a substitute for the scripts. Keep credentials out of command arguments and logs. Actual service names, backup host, filesystem, and Restic version must be configured and verified for the deployment.
```bash
# after maintenance/drain + manifest creation:
# postgres service has configured DB user/database securely
docker compose exec -T postgres sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$STAGE/database.dump"
pg_restore --list "$STAGE/database.dump" > /dev/null
# RESTIC_REPOSITORY=sftp:backup-host:... and RESTIC_PASSWORD_FILE securely set
restic backup "$STAGE" /srv/kisalora/storage/users --tag "$RUN_ID"
restic snapshots --tag "$RUN_ID"
# repository integrity sample:
restic check --read-data-subset=5%
# retention on confirmed repository, perform dry-run and separate approval first:
restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --dry-run
```
Do not run example commands against production until real config, quiescence, manifest, credentials and tests are configured. Restic repository initialized only once on chosen backup host. Never restore over existing live storage without verified safety plan. Use separate encryption/credentials copy. Avoid backup environment leaks. Confirm actual restic behavior/documentation before implementing.

## Restore runbook
1. Declare incident, preserve latest damaged state/logs for investigation (read-only), disable public writes and AI/payment actions, stop web/workers, revoke exposed keys if compromise suspected. Choose latest verified consistent snapshot preceding incident; document expected data loss since point.
2. Provision fresh isolated VPS/test namespace with pinned app image SHA, compatible PostgreSQL version/extensions and empty DB/data root; recover secure env/keys from owner password manager. Ensure no production webhooks/email/API charges during drill. Do not overwrite running original.
3. `restic restore <verified-snapshot-id> --target <fresh-staging-dir>` with credentials/host verification. Verify backup manifest, dump integrity and media checksums (all critical assets; sampling only for very large sets plus full check). Restore DB roles as required and use pg_restore into new empty database (not --clean on live). Restore media to correct /srv/kisalora/storage path and secure UID/GID/mounts; reject traversal and symlinks.
4. Run schema verification, foreign-key integrity, counts and ledger invariants, storage file metadata/sha checks, missing files/orphans, quotas. Ensure correct app code/migration compatibility. If needed apply reviewed forward migrations on restored staging with backup.
5. Reconcile payment events, subscriptions, top-ups, refunds, ledger allocations, provider requests and in-flight/outbox jobs **after** backup point from remote provider authoritative records; recover missing results where still accessible; unknown submission or credit balances → hold/admin review. Do not rerun completed or uncertain paid jobs automatically; do not grant credits twice. Preserve original IDs, check webhook idempotency. If user data newer than snapshot unrecoverable, disclose scoped loss and appropriate support response.
6. Run read-only and mocked smoke tests: auth, correct locale, owner-only asset and video range, story/approved refs, export, credit totals, suspended billing/AI; measure actual restoration duration and verify manifest. Only after review re-enable real keys/webhooks then writes; cutover DNS/proxy deliberately and monitor.
7. Record snapshot ID, recovery point, RPO/RTO actual, differences, integrity results, follow-up preventive action. Rehearse monthly and after architecture changes. Old backup retention follows policy; no arbitrary deletion of evidence.

## Monitoring and costs
Pino/rotating structured logs; request ID/job correlation, no prompts/secrets/PII unless expressly necessary and secured. Monitor HTTP error/latency, worker heartbeat/queue age/dead letters, provider errors and estimated/actual spend, payment webhook backlog, rejected auth/abuse, DB size/connections/slow queries, render CPU/RAM/duration, disk usage (warn 70%, act 80%, stop nonessential writes before critical 85% or minimum-free threshold), cert expiry, backups. The admin overview reads the worker heartbeat from PostgreSQL and shows aggregate queues, provider errors, disk capacity and the latest backup/restore result without credentials.
Budget provisional fixed $31–62/mo, not actual quote. Disk expansion before saturation, offsite host cost scales; VPS 160GB is starting target not SLA. Use measured load tests and utilization, capacity ledger; don't sell indefinite capacity unsupported. Only migrate storage/scale worker if owner approves and tests data consistency.

### Worker resilience
`workers/index.ts` runs three decoupled loops: (1) heartbeat written only when pg-boss is healthy and not pending restart, (2) generation recovery/dispatch with `42P01`/`3F000` missing-schema detection and bounded pg-boss re-bootstrap (up to 5 restarts), and (3) an independent render loop so heavy FFmpeg encodes cannot starve heartbeats or generation dispatch. Generation queues use `expireInSeconds: 1800`, `max: 5`, `schedule: false`, and sanitized error logging.
