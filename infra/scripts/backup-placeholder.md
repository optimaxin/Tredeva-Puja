# Backups: placeholder (Phase 10)

Nothing here is implemented yet. See Phase 10 ("Hardening & launch readiness") in
`docs/EXECUTION_PLAN.md`; that phase adds backup and restore scripts for this
directory and a restore drill.

What there is to back up, and why it is mostly nothing on the VM:

- **Postgres data lives in Supabase**, not on the VM. Use Supabase Pro daily
  backups (and PITR when enabled). Free projects have no backups, which is why
  the plan requires Pro before real users.
- **Redis** holds only rebuildable data (queues can be re-enqueued from the
  Postgres outbox). Its AOF volume (`redis-data`) is a convenience, not a source
  of truth.
- **On the VM** the only irreplaceable files are `/opt/tredeva/app/.env` and
  `/opt/tredeva/certs/origin.*`. Keep copies in a password manager. The
  Cloudflare origin certificate can be re-issued, and `bootstrap-vm.sh` rebuilds
  the host.

`/opt/tredeva/backups` is created by `bootstrap-vm.sh` as the future target.
