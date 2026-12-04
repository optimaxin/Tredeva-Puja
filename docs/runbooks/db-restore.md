# Runbook: database restore and restore drill

Three recovery sources, newest/finest first:
1. **Supabase PITR** (only if the add-on is enabled): Dashboard -> Database -> Backups -> Point in Time.
2. **Supabase daily backup** (Pro plan; free projects have none): Dashboard -> Database -> Backups -> Restore. Restores the whole project in place and takes it offline while it runs.
3. **Our independent copy:** nightly `pg_dump` encrypted with age in R2 (`infra/scripts/pg-backup-r2.sh`, `.github/workflows/backup.yml`).
   Covers schema `public` only. **Not included:** Supabase Auth (identity is Firebase), and **Storage objects** (KYC documents, GST invoices).
   Storage has no independent copy yet: a gap to close (scheduled bucket sync to R2) or accept explicitly in go-no-go.

## Decide first
- Data corrupted by a bad deploy/migration or admin error: stop writes (maintenance page, scale API to 0 or `docker compose stop api worker`), pick the last good point.
- **The ledger is append-only and money is involved.** After any restore, run reconciliation (admin -> reconciliation) and compare Razorpay settlements with `ledger_entries`
  for the lost window. Payments captured at Razorpay in the lost window will have no booking row: the reconciliation job repairs through the idempotent capture path; refunds and payouts need a manual check.

## Restore from the R2 copy
1. Create a **new** Supabase project (or local Postgres 17 + PostGIS for a drill). Enable extensions (`infra/supabase/migrations/0000_extensions.sql`).
2. Fetch and decrypt (age private key from the password manager, offline):
   ```bash
   aws s3 ls s3://$R2_BACKUP_BUCKET/pg/ --endpoint-url https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com
   aws s3 cp s3://$R2_BACKUP_BUCKET/pg/tredeva-<stamp>.dump.age . --endpoint-url ...
   age -d -i age-key.txt -o b.dump tredeva-<stamp>.dump.age
   pg_restore --no-owner --no-privileges --dbname "$NEW_DATABASE_URL" b.dump
   ```
3. Point the API at it: update `DATABASE_URL` (pooler, port 6543) in the VM `.env`, `docker compose up -d`.
4. Roles/RLS: the dump has `--no-privileges`; RLS is enabled in the migrations themselves (deny-all, no policies) and survives. Re-run `verify-rls` (10A) on the new project.
5. Verify, reconcile (above), then lift the maintenance page.

## Restore drill (required before launch, then quarterly)
```bash
docker run -d --name restore-scratch -e POSTGRES_PASSWORD=x -p 55432:5432 postgis/postgis:17-3.5
export RESTORE_DATABASE_URL=postgresql://postgres:x@localhost:55432/postgres
export AGE_IDENTITY_FILE=~/secure/age-key.txt R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... R2_BACKUP_BUCKET=...
export OPERATOR="your name" PROD_DB_HOST_GUARD=<prod db host substring>
infra/scripts/pg-restore-test.sh
```
It appends a dated PASS/FAIL entry with row counts and wall time to `restore-test-log.md`. Commit that entry. Also measure the Supabase-native restore once on a
disposable project and note the RTO. Target to record: RTO (time to restore) and RPO (24h for the R2 copy).
