#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

for command_name in restic sha256sum find psql pg_restore awk mkdir flock rm date mv chmod chgrp; do
  command -v "$command_name" >/dev/null || { printf 'Required command is missing: %s\n' "$command_name" >&2; exit 1; }
done
: "${RESTIC_REPOSITORY:?Set RESTIC_REPOSITORY to the encrypted offsite repository.}"
: "${RESTIC_PASSWORD_FILE:?Set RESTIC_PASSWORD_FILE outside the repository.}"
: "${RESTORE_SNAPSHOT_ID:?Set RESTORE_SNAPSHOT_ID to a verified snapshot identifier.}"
: "${RESTORE_ROOT:?Set RESTORE_ROOT to a new empty isolated restore directory.}"
: "${RESTORE_DATABASE_URL:?Set RESTORE_DATABASE_URL to a fresh isolated PostgreSQL database.}"
: "${KISALORA_BACKUP_ROOT:?Set the original absolute backup staging root.}"
: "${STORAGE_ROOT:?Set the original absolute persistent storage root.}"
[[ "${KISALORA_RESTORE_ISOLATED:-}" == "YES" ]] || { printf 'Set KISALORA_RESTORE_ISOLATED=YES after confirming the target is isolated.\n' >&2; exit 1; }
[[ "$RESTORE_ROOT" = /* && "$RESTORE_ROOT" != / && "$KISALORA_BACKUP_ROOT" = /* && "$STORAGE_ROOT" = /* ]] || {
  printf 'Restore and source paths must be absolute; restore root cannot be /.\n' >&2; exit 1;
}
[[ -f "$RESTIC_PASSWORD_FILE" && -r "$RESTIC_PASSWORD_FILE" ]] || { printf 'RESTIC_PASSWORD_FILE is not readable.\n' >&2; exit 1; }
restore_status_file="${KISALORA_OPERATIONS_HOST:-}/restore.status"
restore_started_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
operations_gid="${KISALORA_OPERATIONS_GID:-1000}"
[[ "$operations_gid" =~ ^[0-9]+$ ]] || { printf 'KISALORA_OPERATIONS_GID must be numeric.\n' >&2; exit 1; }
write_restore_status() {
  [[ -n "${KISALORA_OPERATIONS_HOST:-}" ]] || return 0
  mkdir -p "$KISALORA_OPERATIONS_HOST"
  chgrp "$operations_gid" "$KISALORA_OPERATIONS_HOST"
  chmod 0750 "$KISALORA_OPERATIONS_HOST"
  local status="$1"
  local completed_at="${2:-}"
  local snapshot=""
  if [[ "$RESTORE_SNAPSHOT_ID" =~ ^[A-Za-z0-9._-]{1,80}$ ]]; then snapshot="$RESTORE_SNAPSHOT_ID"; fi
  local temporary="$restore_status_file.tmp.$$"
  if [[ -n "$completed_at" && -n "$snapshot" ]]; then
    printf '{"status":"%s","snapshotId":"%s","startedAtUtc":"%s","completedAtUtc":"%s"}\n' \
      "$status" "$snapshot" "$restore_started_at" "$completed_at" > "$temporary"
  elif [[ -n "$completed_at" ]]; then
    printf '{"status":"%s","startedAtUtc":"%s","completedAtUtc":"%s"}\n' \
      "$status" "$restore_started_at" "$completed_at" > "$temporary"
  elif [[ -n "$snapshot" ]]; then
    printf '{"status":"%s","snapshotId":"%s","startedAtUtc":"%s"}\n' \
      "$status" "$snapshot" "$restore_started_at" > "$temporary"
  else
    printf '{"status":"%s","startedAtUtc":"%s"}\n' "$status" "$restore_started_at" > "$temporary"
  fi
  chmod 0640 "$temporary"
  chgrp "$operations_gid" "$temporary"
  mv -f "$temporary" "$restore_status_file"
}
restore_exit() {
  local result=$?
  trap - EXIT
  if (( result == 0 )); then
    write_restore_status succeeded "$(date -u +%Y-%m-%dT%H:%M:%SZ)" || result=1
  else
    write_restore_status failed "$(date -u +%Y-%m-%dT%H:%M:%SZ)" || true
  fi
  exit "$result"
}
trap restore_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
write_restore_status running
if [[ -e "$RESTORE_ROOT" ]]; then
  [[ -d "$RESTORE_ROOT" ]] || { printf 'RESTORE_ROOT must be a directory.\n' >&2; exit 1; }
  [[ -z "$(find "$RESTORE_ROOT" -mindepth 1 -maxdepth 1 -print -quit)" ]] || {
    printf 'RESTORE_ROOT must be empty; no files were overwritten.\n' >&2; exit 1;
  }
else
  mkdir -m 0700 -p "$RESTORE_ROOT"
fi
exec 9>"$RESTORE_ROOT/.restore.lock"
flock -n 9 || { printf 'Another restore operation is running.\n' >&2; exit 1; }

restic restore "$RESTORE_SNAPSHOT_ID" --target "$RESTORE_ROOT"
restored_backups="$RESTORE_ROOT${KISALORA_BACKUP_ROOT%/}"
restored_storage="$RESTORE_ROOT${STORAGE_ROOT%/}/users"
restored_templates="$RESTORE_ROOT${STORAGE_ROOT%/}/templates"
[[ -d "$restored_backups" ]] || {
  printf 'Snapshot is missing the expected database staging path.\n' >&2; exit 1;
}
mapfile -t manifests < <(find "$restored_backups" -mindepth 2 -maxdepth 2 -type f -name manifest.env -print)
[[ "${#manifests[@]}" == 1 ]] || { printf 'Expected one coherent backup manifest in this snapshot.\n' >&2; exit 1; }
manifest="${manifests[0]}"
stage="$(dirname "$manifest")"
dump="$stage/database.dump"
[[ -f "$dump" && -f "$stage/storage.sha256" ]] || { printf 'Snapshot is missing a required backup component.\n' >&2; exit 1; }
storage_backend="$(awk -F= '$1 == "storageBackend" { print $2 }' "$manifest")"
storage_backend="${storage_backend:-local}"
expected_dump_hash="$(awk -F= '$1 == "databaseDumpSha256" { print $2 }' "$manifest")"
[[ "$expected_dump_hash" =~ ^[a-f0-9]{64}$ ]] || { printf 'Backup manifest has an invalid database checksum.\n' >&2; exit 1; }
printf '%s  %s\n' "$expected_dump_hash" "$dump" | sha256sum --check --status || {
  printf 'Database dump checksum failed.\n' >&2; exit 1;
}
pg_restore --list "$dump" >/dev/null
if [[ "$storage_backend" == "local" ]]; then
  [[ -d "$restored_storage" ]] || {
    printf 'Snapshot is missing the expected local media path.\n' >&2; exit 1;
  }
  if [[ -s "$stage/storage.sha256" ]]; then
    (cd "$restored_storage" && sha256sum --check "$stage/storage.sha256")
  fi
  if [[ -s "$stage/templates.sha256" ]]; then
    [[ -d "$restored_templates" ]] || {
      printf 'Snapshot is missing the expected template media path.\n' >&2; exit 1;
    }
    (cd "$restored_templates" && sha256sum --check "$stage/templates.sha256")
  fi
fi

table_count="$(psql -X -A -t -v ON_ERROR_STOP=1 "$RESTORE_DATABASE_URL" \
  -c "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')")"
[[ "$table_count" == "0" ]] || { printf 'Restore database is not empty; no database objects were changed.\n' >&2; exit 1; }
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$RESTORE_DATABASE_URL" "$dump"

if [[ "$storage_backend" == "local" ]]; then
  asset_manifest="$RESTORE_ROOT/.restored-assets.tsv"
  psql -X -A -t -F $'\t' -v ON_ERROR_STOP=1 "$RESTORE_DATABASE_URL" -c \
    "SELECT si.owner_user_id, si.universe_id, CASE si.asset_type WHEN 'image' THEN 'images' WHEN 'audio' THEN 'audio' ELSE 'videos' END, si.id, si.sha256 FROM stored_images si INNER JOIN universes u ON u.id = si.universe_id AND u.deleted_at IS NULL WHERE si.ready_at IS NOT NULL ORDER BY si.owner_user_id, si.universe_id, si.id" \
    > "$asset_manifest"
  while IFS=$'\t' read -r owner_id universe_id asset_dir asset_id expected_hash; do
    [[ "$owner_id" =~ ^[a-f0-9-]{36}$ && "$universe_id" =~ ^[a-f0-9-]{36}$ && "$asset_id" =~ ^[a-f0-9-]{36}$ && "$expected_hash" =~ ^[a-f0-9]{64}$ ]] || {
      printf 'Restored asset metadata contains an invalid key or checksum.\n' >&2; exit 1;
    }
    asset_file="$restored_storage/$owner_id/$universe_id/$asset_dir/$asset_id"
    [[ -f "$asset_file" && ! -L "$asset_file" ]] || {
      printf 'A database asset is missing from restored storage: %s\n' "$asset_id" >&2; exit 1;
    }
    actual_hash="$(sha256sum "$asset_file" | awk '{print $1}')"
    [[ "$actual_hash" == "$expected_hash" ]] || { printf 'Asset checksum failed: %s\n' "$asset_id" >&2; exit 1; }
  done < "$asset_manifest"
  rm -f "$asset_manifest"
else
  s3_bucket="$(awk -F= '$1 == "s3Bucket" { print $2 }' "$manifest")"
  printf 'S3 backup snapshot verified (database restored & checksums valid; external bucket=%s).\n' "${s3_bucket:-unknown}"
fi

invalid_reservations="$(psql -X -A -t -v ON_ERROR_STOP=1 "$RESTORE_DATABASE_URL" -c \
  "SELECT count(*) FROM credit_reservations WHERE state <> 'RESERVED' AND settled_at IS NULL")"
[[ "$invalid_reservations" == "0" ]] || { printf 'Credit ledger reservation invariant failed.\n' >&2; exit 1; }
invalid_balances="$(psql -X -A -t -v ON_ERROR_STOP=1 "$RESTORE_DATABASE_URL" -c \
  "WITH ledger AS (
    SELECT owner_user_id, sum(available_delta) AS available, sum(reserved_delta) AS reserved
    FROM credit_ledger GROUP BY owner_user_id
  ), active AS (
    SELECT owner_user_id, sum(total) AS reserved FROM credit_reservations WHERE state = 'RESERVED' GROUP BY owner_user_id
  )
  SELECT count(*) FROM users u
  LEFT JOIN ledger l ON l.owner_user_id = u.id
  LEFT JOIN active a ON a.owner_user_id = u.id
  WHERE coalesce(l.available, 0) < 0
     OR coalesce(l.reserved, 0) < 0
     OR coalesce(l.reserved, 0) <> coalesce(a.reserved, 0)")"
[[ "$invalid_balances" == "0" ]] || { printf 'Restored credit balances do not match their append-only ledger.\n' >&2; exit 1; }
invalid_grants="$(psql -X -A -t -v ON_ERROR_STOP=1 "$RESTORE_DATABASE_URL" -c \
  "SELECT count(*) FROM (
    SELECT g.id FROM credit_grants g
    LEFT JOIN credit_ledger l ON l.grant_id = g.id
    GROUP BY g.id, g.total_credits
    HAVING coalesce(sum(l.available_delta + l.reserved_delta), 0) < 0
        OR coalesce(sum(l.available_delta + l.reserved_delta), 0) > g.total_credits
  ) invalid")"
[[ "$invalid_grants" == "0" ]] || { printf 'Restored credit grant totals violate the ledger.\n' >&2; exit 1; }
printf 'Restore drill passed for snapshot %s. Restored files and database remain isolated at %s.\n' \
  "$RESTORE_SNAPSHOT_ID" "$RESTORE_ROOT"
