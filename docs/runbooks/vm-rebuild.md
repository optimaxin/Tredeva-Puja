# Runbook: rebuild the VM

State lives in Supabase (Postgres, Storage), R2 and the repo. The VM holds only `/opt/tredeva/app/.env`, the Cloudflare origin
cert, and rebuildable Redis (AOF volume). Redis queues can be re-enqueued from the Postgres outbox. Expect ~30-60 min if the
secrets are at hand. Source of truth for steps: `infra/README.md`, `infra/scripts/bootstrap-vm.sh`, `infra/scripts/deploy.sh`.

## Before you start
- Have from the password manager: the VM's `.env` (all variables in `infra/.env.example`), `origin.pem` + `origin.key`
  (or re-issue in Cloudflare: SSL/TLS -> Origin Server), deploy SSH public key, GHCR read token.
- **`PII_ENCRYPTION_KEY` and `PII_HASH_PEPPER` must be the originals.** New values make stored phone/email/address/PAN/bank data unreadable.
  Same for `KIT_SIGNING_PRIVATE_KEY` (printed kit QR codes stop verifying).

## Steps
1. **Create a replacement VM** (Oracle: Ubuntu 24.04 aarch64, VM.Standard.A1.Flex, 12 GB). Security list: TCP 22/80/443. Capacity errors: retry another AD.
2. **Bootstrap:** `sudo DEPLOY_SSH_PUBKEY="ssh-ed25519 ..." ./bootstrap-vm.sh` (idempotent; hardens SSH, swap, Docker, Cloudflare-only 80/443 firewall).
3. **Restore secrets:** `/opt/tredeva/app/.env` (mode 600), `/opt/tredeva/certs/origin.pem|origin.key` (600).
4. **Point Cloudflare** DNS (A records for WEB_HOST and API_HOST, proxied) at the new public IP. Update `refresh-cloudflare-ips.sh` cron if the bootstrap did not.
5. **Deploy the last good tag:** from CI (`deploy.yml`, re-run the last green main) or on the VM:
   `printf %s "$GHCR_TOKEN" | /opt/tredeva/app/scripts/deploy.sh --tag <sha> --ghcr-user <user> --ghcr-token-stdin`.
   `state/current.env` is lost with the VM, so take the tag from the last successful GitHub Actions deploy run.
6. **Verify:** `curl -fsS https://$API_HOST/health/ready`, load the web home page, log in, view a booking.
7. **Recover queued work:** the outbox drainer and reconciliation (hourly) pick up unprocessed rows. Check `outbox_due_rows` / `outbox_lag_seconds`
   drain to ~0 within minutes. Razorpay retries webhooks that failed while the API was down; confirm no growth in `payment_webhook_dead_lettered_total`.
8. **Rotate** anything that touched the old VM if it was compromised (not merely lost): Razorpay secrets, Firebase service account, Supabase service role, R2 keys, `METRICS_TOKEN`, `REDIS_PASSWORD`.

## Interim while rebuilding
Bookings cannot be taken. Put up Cloudflare's "under maintenance" page (a Custom Page or a Worker returning 503) for the web host rather than leaving users on errors.
