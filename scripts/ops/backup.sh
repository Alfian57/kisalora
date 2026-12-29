#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

required=(restic sha256sum find sort flock date mkdir mv rm grep cat cut xargs chmod chgrp)
for command_name in "${required[@]}"; do
  command -v "$command_name" >/dev/null || { printf 'Required command is missing: %s\n' "$command_name" >&2; exit 1; }
done

: "${RESTIC_REPOSITORY:?Set RESTIC_REPOSITORY to the encrypted offsite repository.}"
: "${RESTIC_PASSWORD_FILE:?Set RESTIC_PASSWORD_FILE outside the repository.}"
: "${STORAGE_ROOT:?Set STORAGE_ROOT to the persistent media root.}"
: "${KISALORA_BACKUP_ROOT:?Set KISALORA_BACKUP_ROOT to separate local staging space.}"
: "${KISALORA_OPERATIONS_HOST:?Set KISALORA_OPERATIONS_HOST to the mounted operations directory.}"
operations_gid="${KISALORA_OPERATIONS_GID:-1000}"
[[ "$operations_gid" =~ ^[0-9]+$ ]] || { printf 'KISALORA_OPERATIONS_GID must be numeric.\n' >&2; exit 1; }
[[ -f "$RESTIC_PASSWORD_FILE" && -r "$RESTIC_PASSWORD_FILE" ]] || { printf 'RESTIC_PASSWORD_FILE is not readable.\n' >&2; exit 1; }
[[ "$STORAGE_ROOT" = /* && "$KISALORA_BACKUP_ROOT" = /* && "$KISALORA_OPERATIONS_HOST" = /* ]] || {
  printf 'Storage, backup staging, and operations paths must be absolute.\n' >&2; exit 1;
}
case "$KISALORA_BACKUP_ROOT/" in "$STORAGE_ROOT/"*)
  printf 'Backup staging must be outside persistent media storage.\n' >&2; exit 1;;
esac
storage_backend="${STORAGE_BACKEND:-local}"
if [[ "$storage_backend" != "local" && "$storage_backend" != "s3" ]]; then
  printf 'STORAGE_BACKEND must be local or s3.\n' >&2
  exit 1
fi
if [[ "$storage_backend" == "local" ]]; then
  [[ -d "$STORAGE_ROOT/users" ]] || { printf 'Persistent user media directory is missing.\n' >&2; exit 1; }
fi

mkdir -p -m 0700 "$KISALORA_BACKUP_ROOT"
mkdir -p "$KISALORA_OPERATIONS_HOST"
chgrp "$operations_gid" "$KISALORA_OPERATIONS_HOST"
chmod 0750 "$KISALORA_OPERATIONS_HOST"
exec 9>"$KISALORA_BACKUP_ROOT/.backup.lock"
flock -n 9 || { printf 'Another backup or restore operation is running.\n' >&2; exit 1; }

run_id="$(date -u +%Y%m%dT%H%M%SZ)-$(cat /proc/sys/kernel/random/uuid)"
started_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
stage="$KISALORA_BACKUP_ROOT/$run_id"
gate="$KISALORA_OPERATIONS_HOST/maintenance.gate"
gate_tmp="$gate.tmp.$$"
status_file="$KISALORA_OPERATIONS_HOST/backup.status"
mkdir -m 0700 "$stage"
gate_written=0
worker_stopped=0
compose_file="${KISALORA_COMPOSE_FILE:-compose.deploy.yaml}"
env_file="${KISALORA_ENV_FILE:-env/.env.production}"
compose_args=(docker compose --env-file "$env_file" -f "$compose_file")

compose_control() {
  [[ "${KISALORA_COMPOSE_CONTROL:-1}" == "1" ]] || return 0
  "${compose_args[@]}" "$@"
}

write_backup_status() {
  local status="$1"
  local completed_at="${2:-}"
  local temporary="$status_file.tmp.$$"
  if [[ -n "$completed_at" ]]; then
    printf '{"status":"%s","runId":"%s","startedAtUtc":"%s","completedAtUtc":"%s"}\n' \
      "$status" "$run_id" "$started_at" "$completed_at" > "$temporary"
  else
    printf '{"status":"%s","runId":"%s","startedAtUtc":"%s"}\n' \
      "$status" "$run_id" "$started_at" > "$temporary"
  fi
  chmod 0640 "$temporary"
  chgrp "$operations_gid" "$temporary"
  mv -f "$temporary" "$status_file"
}

resume() {
  local result=$?
  local keep_gate=0
  trap - EXIT INT TERM
  rm -f "$gate_tmp"
  if (( worker_stopped )); then
    if ! compose_control start worker; then
      printf 'Worker restart failed; maintenance gate remains closed. Start the worker, then remove %s.\n' "$gate" >&2
      keep_gate=1
      result=1
    fi
  fi
  if (( gate_written && keep_gate == 0 )); then rm -f "$gate"; fi
  if (( result == 0 )); then rm -rf "$stage"; fi
  if (( result == 0 )); then
    write_backup_status succeeded "$(date -u +%Y-%m-%dT%H:%M:%SZ)" || result=1
  else
    write_backup_status failed "$(date -u +%Y-%m-%dT%H:%M:%SZ)" || true
  fi
  exit "$result"
}
trap resume EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

write_backup_status running

printf 'CLOSED\n' > "$gate_tmp"
chmod 0640 "$gate_tmp"
chgrp "$operations_gid" "$gate_tmp"
mv -f "$gate_tmp" "$gate"
gate_written=1
if [[ "${KISALORA_COMPOSE_CONTROL:-1}" == "1" ]]; then
  worker_stopped=1
  compose_control stop -t 2760 worker
fi

if [[ "${KISALORA_BACKUP_DB_MODE:-compose}" == "compose" ]]; then
  if [[ "${KISALORA_COMPOSE_CONTROL:-1}" != "1" ]]; then
    printf 'KISALORA_BACKUP_DB_MODE=compose requires KISALORA_COMPOSE_CONTROL=1 (use url mode otherwise).\n' >&2
    exit 1
  fi
  compose_control exec -T postgres sh -ec 'pg_dump -Fc --no-owner --no-privileges -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$stage/database.dump"
  [[ -s "$stage/database.dump" ]] || { printf 'Database dump is empty.\n' >&2; exit 1; }
  cat "$stage/database.dump" | compose_control exec -T postgres pg_restore --list - >/dev/null
elif [[ "${KISALORA_BACKUP_DB_MODE}" == "url" ]]; then
  : "${DATABASE_URL:?Set DATABASE_URL for local database backup mode.}"
  pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$stage/database.dump"
  [[ -s "$stage/database.dump" ]] || { printf 'Database dump is empty.\n' >&2; exit 1; }
  pg_restore --list "$stage/database.dump" >/dev/null
else
  printf 'KISALORA_BACKUP_DB_MODE must be compose or url.\n' >&2
  exit 1
fi

backup_paths=("$stage")
if [[ "$storage_backend" == "local" ]]; then
  if find "$STORAGE_ROOT/users" -type l -print -quit | grep -q .; then
    printf 'Symlinks are not allowed in persistent user media.\n' >&2
    exit 1
  fi
  (
    cd "$STORAGE_ROOT/users"
    find . -type f -print0 | sort -z | xargs -0 -r sha256sum
  ) > "$stage/storage.sha256"
  backup_paths+=("$STORAGE_ROOT/users")
  if [[ -d "$STORAGE_ROOT/templates" ]]; then
    if find "$STORAGE_ROOT/templates" -type l -print -quit | grep -q .; then
      printf 'Symlinks are not allowed in persistent template media.\n' >&2
      exit 1
    fi
    (
      cd "$STORAGE_ROOT/templates"
      find . -type f -print0 | sort -z | xargs -0 -r sha256sum
    ) > "$stage/templates.sha256"
    backup_paths+=("$STORAGE_ROOT/templates")
  fi
else
  : > "$stage/storage.sha256"
fi
dump_hash="$(sha256sum "$stage/database.dump" | cut -d ' ' -f 1)"
app_sha="${KISALORA_RELEASE_SHA:-unknown}"
[[ "$app_sha" =~ ^[A-Za-z0-9._-]{1,80}$ ]] || { printf 'KISALORA_RELEASE_SHA contains invalid characters.\n' >&2; exit 1; }
{
  printf 'runId=%s\n' "$run_id"
  printf 'createdAtUtc=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf 'releaseSha=%s\n' "$app_sha"
  printf 'storageBackend=%s\n' "$storage_backend"
  if [[ "$storage_backend" == "s3" ]]; then
    printf 's3Bucket=%s\n' "${S3_BUCKET:-unknown}"
  fi
  printf 'databaseDumpSha256=%s\n' "$dump_hash"
} > "$stage/manifest.env"
chmod 0600 "$stage"/*

if [[ "$storage_backend" == "local" ]]; then
  restic backup "${backup_paths[@]}" --tag kisalora-coherent --tag "$run_id"
else
  restic backup "${backup_paths[@]}" --tag kisalora-coherent --tag kisalora-s3 --tag "$run_id"
fi
restic snapshots --tag "$run_id" | grep -F "$run_id" >/dev/null
restic check --read-data-subset=1%
printf 'Coordinated backup verified: %s\n' "$run_id"
