#!/usr/bin/env bash
# Tredeva Puja - restore drill: fetch the newest R2 backup, decrypt, restore into a SCRATCH database, sanity-check,
# append a dated record to docs/runbooks/restore-test-log.md. UNVERIFIED until run once for real (go-no-go item).
#
# Required env:
#   RESTORE_DATABASE_URL  a SCRATCH Postgres (local docker or a throwaway Supabase project). NEVER production:
#                         the script refuses a URL whose host matches PROD_DB_HOST_GUARD if set, and drops/recreates the public schema.
#   AGE_IDENTITY_FILE     path to the age PRIVATE key file
#   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BACKUP_BUCKET
# Optional: BACKUP_PREFIX=pg, BACKUP_KEY (exact key instead of newest), PROD_DB_HOST_GUARD (substring to refuse),
#           RECORD_FILE (default docs/runbooks/restore-test-log.md), OPERATOR (name for the record)
# Local scratch DB: docker run -d --name restore-scratch -e POSTGRES_PASSWORD=x -p 55432:5432 postgis/postgis:17-3.5
#                   RESTORE_DATABASE_URL=postgresql://postgres:x@localhost:55432/postgres

set -euo pipefail
: "${RESTORE_DATABASE_URL:?}" "${AGE_IDENTITY_FILE:?}" "${R2_ACCOUNT_ID:?}" "${R2_ACCESS_KEY_ID:?}" "${R2_SECRET_ACCESS_KEY:?}" "${R2_BACKUP_BUCKET:?}"
if [[ -n "${PROD_DB_HOST_GUARD:-}" && "$RESTORE_DATABASE_URL" == *"$PROD_DB_HOST_GUARD"* ]]; then
  echo "refusing: RESTORE_DATABASE_URL matches PROD_DB_HOST_GUARD" >&2; exit 2
fi
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RECORD_FILE="${RECORD_FILE:-${SCRIPT_DIR}/../../docs/runbooks/restore-test-log.md}"
PREFIX="${BACKUP_PREFIX:-pg}"
WORKDIR="$(mktemp -d)"; trap 'rm -rf "$WORKDIR"' EXIT
export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" AWS_DEFAULT_REGION=auto
ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"

KEY="${BACKUP_KEY:-}"
if [[ -z "$KEY" ]]; then
  KEY="$(aws s3api list-objects-v2 --bucket "$R2_BACKUP_BUCKET" --prefix "${PREFIX}/tredeva-" --endpoint-url "$ENDPOINT" \
    --query 'sort_by(Contents,&Key)[-1].Key' --output text)"
fi
[[ -n "$KEY" && "$KEY" != "None" ]] || { echo "no backup found" >&2; exit 1; }
echo "[restore-test] using ${KEY}"

START=$(date +%s)
aws s3 cp "s3://${R2_BACKUP_BUCKET}/${KEY}" "${WORKDIR}/b.age" --endpoint-url "$ENDPOINT" --only-show-errors
age -d -i "$AGE_IDENTITY_FILE" -o "${WORKDIR}/b.dump" "${WORKDIR}/b.age"

echo "[restore-test] resetting scratch DB schema"
psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -q -c 'drop schema if exists public cascade; create schema public;'
# Extensions the schema needs (postgis, pg_trgm, pgcrypto: see infra/supabase/migrations/0000_extensions.sql).
psql "$RESTORE_DATABASE_URL" -q -c 'create extension if not exists postgis; create extension if not exists pg_trgm; create extension if not exists pgcrypto;' || true
RESTORE_RC=0
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$RESTORE_DATABASE_URL" "${WORKDIR}/b.dump" || RESTORE_RC=$?
SECS=$(( $(date +%s) - START ))

echo "[restore-test] sanity checks"
Q="select 'tables', count(*) from information_schema.tables where table_schema='public'
union all select 'users', count(*) from public.users
union all select 'bookings', count(*) from public.bookings
union all select 'ledger_entries', count(*) from public.ledger_entries
union all select 'migrations_applied', count(*) from information_schema.tables where table_schema='public' and table_name like '%migration%'"
RESULT="$(psql "$RESTORE_DATABASE_URL" -At -F': ' -c "$Q" 2>&1 || true)"
echo "$RESULT"
STATUS="PASS"; [[ "$RESTORE_RC" -ne 0 ]] && STATUS="FAIL (pg_restore exit ${RESTORE_RC})"
echo "$RESULT" | grep -qi "error" && STATUS="FAIL (sanity query)"

mkdir -p "$(dirname "$RECORD_FILE")"
[[ -f "$RECORD_FILE" ]] || printf '# Restore test log\n\nOne entry per drill. Plan requires at least one before launch.\n' >"$RECORD_FILE"
{
  printf '\n## %s - %s\n\n' "$(date -u +%Y-%m-%d)" "$STATUS"
  printf -- '- Backup: `%s`\n- Operator: %s\n- Restore wall time: %ss\n- Scratch target: %s\n- Row counts:\n' \
    "$KEY" "${OPERATOR:-unknown}" "$SECS" "$(printf '%s' "$RESTORE_DATABASE_URL" | sed -E 's#://[^@]*@#://***@#')"
  printf '%s\n' "$RESULT" | sed 's/^/  - /'
} >>"$RECORD_FILE"
echo "[restore-test] ${STATUS}; recorded in ${RECORD_FILE}"
[[ "$STATUS" == PASS ]]
