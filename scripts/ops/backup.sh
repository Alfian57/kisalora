#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

required=(restic sha256sum find sort flock date mkdir mv rm grep cat cut xargs chmod)
for command_name in "${required[@]}"; do
  command -v "$command_name" >/dev/null || { printf 'Required command is missing: %s\n' "$command_name" >&2; exit 1; }
done

: "${RESTIC_REPOSITORY:?Set RESTIC_REPOSITORY to the encrypted offsite repository.}"
: "${RESTIC_PASSWORD_FILE:?Set RESTIC_PASSWORD_FILE outside the repository.}"
: "${STORAGE_ROOT:?Set STORAGE_ROOT to the persistent media root.}"
: "${KISALORA_BACKUP_ROOT:?Set KISALORA_BACKUP_ROOT to separate local staging space.}"
: "${KISALORA_OPERATIONS_HOST:?Set KISALORA_OPERATIONS_HOST to the mounted operations directory.}"
[[ -f "$RESTIC_PASSWORD_FILE" && -r "$RESTIC_PASSWORD_FILE" ]] || { printf 'RESTIC_PASSWORD_FILE is not readable.\n' >&2; exit 1; }
[[ "$STORAGE_ROOT" = /* && "$KISALORA_BACKUP_ROOT" = /* && "$KISALORA_OPERATIONS_HOST" = /* ]] || {
  printf 'Storage, backup staging, and operations paths must be absolute.\n' >&2; exit 1;
}
case "$KISALORA_BACKUP_ROOT/" in "$STORAGE_ROOT/"*)
  printf 'Backup staging must be outside persistent media storage.\n' >&2; exit 1;;
esac
[[ -d "$STORAGE_ROOT/users" ]] || { printf 'Persistent user media directory is missing.\n' >&2; exit 1; }

mkdir -p -m 0700 "$KISALORA_BACKUP_ROOT" "$KISALORA_OPERATIONS_HOST"
exec 9>"$KISALORA_BACKUP_ROOT/.backup.lock"
flock -n 9 || { printf 'Another backup or restore operation is running.\n' >&2; exit 1; }

run_id="$(date -u +%Y%m%dT%H%M%SZ)-$(cat /proc/sys/kernel/random/uuid)"
stage="$KISALORA_BACKUP_ROOT/$run_id"
gate="$KISALORA_OPERATIONS_HOST/maintenance.gate"
gate_tmp="$gate.tmp.$$"
mkdir -m 0700 "$stage"
gate_written=0
worker_stopped=0
compose_file="${KISALORA_COMPOSE_FILE:-compose.deploy.yaml}"
env_file="${KISALORA_ENV_FILE:-env/.env.production}"
compose_args=(docker compose --env-file "$env_file" -f "$compose_file" --profile simulation)

compose_control() {
  [[ "${KISALORA_COMPOSE_CONTROL:-1}" == "1" ]] || return 0
  "${compose_args[@]}" "$@"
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
  exit "$result"
}
trap resume EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

printf 'CLOSED\n' > "$gate_tmp"
chmod 0600 "$gate_tmp"
mv -f "$gate_tmp" "$gate"
gate_written=1
if [[ "${KISALORA_COMPOSE_CONTROL:-1}" == "1" ]]; then
  worker_stopped=1
  compose_control stop -t 2760 worker
fi

if [[ "${KISALORA_BACKUP_DB_MODE:-compose}" == "compose" ]]; then
  compose_control exec -T postgres sh -ec 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$stage/database.dump"
  cat "$stage/database.dump" | compose_control exec -T postgres pg_restore --list - >/dev/null
elif [[ "${KISALORA_BACKUP_DB_MODE}" == "url" ]]; then
  : "${DATABASE_URL:?Set DATABASE_URL for local database backup mode.}"
  pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$stage/database.dump"
  pg_restore --list "$stage/database.dump" >/dev/null
else
  printf 'KISALORA_BACKUP_DB_MODE must be compose or url.\n' >&2
  exit 1
fi

if find "$STORAGE_ROOT/users" -type l -print -quit | grep -q .; then
  printf 'Symlinks are not allowed in persistent user media.\n' >&2
  exit 1
fi
(
  cd "$STORAGE_ROOT/users"
  find . -type f -print0 | sort -z | xargs -0 -r sha256sum
) > "$stage/storage.sha256"
dump_hash="$(sha256sum "$stage/database.dump" | cut -d ' ' -f 1)"
app_sha="${KISALORA_RELEASE_SHA:-unknown}"
[[ "$app_sha" =~ ^[A-Za-z0-9._-]{1,80}$ ]] || { printf 'KISALORA_RELEASE_SHA contains invalid characters.\n' >&2; exit 1; }
{
  printf 'runId=%s\n' "$run_id"
  printf 'createdAtUtc=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf 'releaseSha=%s\n' "$app_sha"
  printf 'databaseDumpSha256=%s\n' "$dump_hash"
} > "$stage/manifest.env"
chmod 0600 "$stage"/*

restic backup "$stage" "$STORAGE_ROOT/users" --tag kisalora-coherent --tag "$run_id"
restic snapshots --tag "$run_id" | grep -F "$run_id" >/dev/null
restic check --read-data-subset=1%
printf 'Coordinated backup verified: %s\n' "$run_id"
