#!/usr/bin/env bash
# Tredeva Puja - nightly logical backup: pg_dump (custom format) -> age encryption -> Cloudflare R2.
# An independent copy next to Supabase's own daily backups. UNVERIFIED until the first real run + restore drill.
#
# Required env:
#   BACKUP_DATABASE_URL   DIRECT connection string (port 5432, not the 6543 pooler: pg_dump needs session mode)
#   AGE_RECIPIENT         age public key (age1...). The PRIVATE key is NOT on this host/CI; keep it offline + in a password manager.
#   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BACKUP_BUCKET
# Optional env:
#   BACKUP_PREFIX=pg           key prefix in the bucket
#   RETENTION_DAYS=30          delete backups older than this
#   SLACK_WEBHOOK_URL          failure notification
#   WORKDIR=$(mktemp -d)
# Needs: pg_dump (client major >= server major), age, aws (v2) CLI.
# Result: s3://$R2_BACKUP_BUCKET/$BACKUP_PREFIX/tredeva-YYYYmmddTHHMMSSZ.dump.age

set -euo pipefail

notify_fail() {
  local rc=$?
  echo "[backup] FAILED (exit ${rc})" >&2
  if [[ -n "${SLACK_WEBHOOK_URL:-}" ]]; then
    curl -sS -m 10 -X POST -H 'Content-type: application/json' \
      --data "{\"text\":\"Tredeva nightly pg_dump backup FAILED (exit ${rc}) on $(hostname)\"}" \
      "$SLACK_WEBHOOK_URL" >/dev/null || true
  fi
  exit "$rc"
}
trap notify_fail ERR

: "${BACKUP_DATABASE_URL:?}" "${AGE_RECIPIENT:?}" "${R2_ACCOUNT_ID:?}" "${R2_ACCESS_KEY_ID:?}" "${R2_SECRET_ACCESS_KEY:?}" "${R2_BACKUP_BUCKET:?}"
PREFIX="${BACKUP_PREFIX:-pg}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
WORKDIR="${WORKDIR:-$(mktemp -d)}"
trap 'rm -rf "$WORKDIR"' EXIT
export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" AWS_DEFAULT_REGION=auto
ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
NAME="tredeva-${STAMP}.dump.age"
OUT="${WORKDIR}/${NAME}"

echo "[backup] dumping"
# --no-owner/--no-privileges: restorable into any role setup. Supabase-managed schemas (auth, storage, ...) are excluded:
# Firebase handles auth; Storage objects (KYC, invoices) are NOT in this dump - see docs/runbooks/db-restore.md.
pg_dump --format=custom --compress=6 --no-owner --no-privileges \
  --exclude-schema='auth' --exclude-schema='storage' --exclude-schema='realtime' \
  --exclude-schema='graphql*' --exclude-schema='vault' --exclude-schema='supabase_*' --exclude-schema='pgsodium*' \
  --exclude-schema='extensions' --exclude-schema='pgbouncer' --exclude-schema='net' \
  "$BACKUP_DATABASE_URL" | age -r "$AGE_RECIPIENT" -o "$OUT"

SIZE="$(wc -c <"$OUT" | tr -d ' ')"
if [[ "$SIZE" -lt 1024 ]]; then echo "[backup] dump suspiciously small (${SIZE} bytes)" >&2; false; fi

echo "[backup] uploading ${NAME} (${SIZE} bytes)"
aws s3 cp "$OUT" "s3://${R2_BACKUP_BUCKET}/${PREFIX}/${NAME}" --endpoint-url "$ENDPOINT" --only-show-errors
aws s3api head-object --bucket "$R2_BACKUP_BUCKET" --key "${PREFIX}/${NAME}" --endpoint-url "$ENDPOINT" >/dev/null

echo "[backup] pruning older than ${RETENTION_DAYS} days"
# GNU date (CI/VM, Ubuntu) or BSD date (macOS) for the cutoff.
CUTOFF="$(date -u -d "-${RETENTION_DAYS} days" +%Y%m%dT%H%M%SZ 2>/dev/null || date -u -v-"${RETENTION_DAYS}"d +%Y%m%dT%H%M%SZ)"
aws s3api list-objects-v2 --bucket "$R2_BACKUP_BUCKET" --prefix "${PREFIX}/tredeva-" --endpoint-url "$ENDPOINT" \
  --query 'Contents[].Key' --output text | tr '\t' '\n' | while read -r key; do
  [[ -z "$key" || "$key" == "None" ]] && continue
  ts="${key##*/tredeva-}"; ts="${ts%.dump.age}"
  if [[ "$ts" < "$CUTOFF" ]]; then
    echo "[backup] delete ${key}"
    aws s3api delete-object --bucket "$R2_BACKUP_BUCKET" --key "$key" --endpoint-url "$ENDPOINT" >/dev/null
  fi
done
echo "[backup] done: ${NAME}"
