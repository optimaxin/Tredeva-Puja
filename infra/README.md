# infra

Everything needed to run Tredeva Puja locally and on a single Oracle Cloud
Always Free ARM VM (Ubuntu 24.04, aarch64) behind Cloudflare.

```
infra/
├── docker-compose.yml        production/staging stack: api, worker, web, redis, caddy
├── docker-compose.dev.yml    local Postgres+PostGIS and Redis
├── Caddyfile                 edge routing, headers, compression, client IP, /metrics block
├── .env.example              variable names for the VM's .env (no secrets)
├── dev/initdb/               SQL run on first start of the local Postgres
├── supabase/migrations/      SQL migrations (owned by the backend)
└── scripts/
    ├── bootstrap-vm.sh               rebuild a VM from scratch (idempotent)
    ├── refresh-cloudflare-ips.sh     lock 80/443 to Cloudflare, feed Caddy trusted proxies
    ├── deploy.sh                     pull tag, start, wait for health, roll back on failure
    ├── pg-backup-r2.sh               nightly pg_dump -> age -> R2 (Phase 10)
    └── pg-restore-test.sh            restore drill into a scratch DB, writes docs/runbooks/restore-test-log.md
```

## Local development

```bash
make dev-up      # Postgres (PostGIS, pg_trgm, pgcrypto) on :5432, Redis on :6379
make dev-down    # stop, keep data
make dev-reset   # stop and delete data
```

Connection strings: `postgresql://tredeva:tredeva@localhost:5432/tredeva_dev` and
`redis://localhost:6379`. Both bind to `127.0.0.1` only. `pg_cron` exists only on
Supabase. If `postgis/postgis` has no arm64 image for your machine, run with
`POSTGRES_IMAGE=imresamu/postgis:17-3.5 make dev-up`.

## How the production stack fits together

```
Internet -> Cloudflare (proxy, SSL: Full strict) -> VM :443 -> caddy
                                                              |-- {WEB_HOST} -> web:3000  (Next.js standalone)
                                                              '-- {API_HOST} -> api:4000  (NestJS, + Socket.IO)
                                          redis:6379 <- api, worker      (internal network only)
```

- Only `caddy` publishes ports. `/metrics` is answered with 404 at the edge; scrape
  `api:4000/metrics` from inside the Docker network with `METRICS_TOKEN`.
- `worker` runs the same image as `api` with `node dist/worker.js` and is behind the
  `worker` profile. Enable it in Phase 3 by adding `COMPOSE_PROFILES=worker` to the VM's `.env`.
- Redis: AOF on (`everysec`), `maxmemory 1gb`, `noeviction` (required by BullMQ: it must
  never evict queue keys), password auth, named volume.
- Resource limits assume a 12 GB VM: api 3G, web 2G, redis 2G, worker 1G, caddy 256M
  (about 8.3 GB), leaving room for the OS, page cache and LiveKit later.
- Logs: `json-file`, 10 MB x 5 files per container.
- Real client IP: Caddy trusts `CF-Connecting-IP` only from Cloudflare ranges and passes
  `X-Forwarded-For` to the API, which uses `TRUST_PROXY=1`.

### Hostnames and the Cloudflare edge certificate

Hostnames come from `WEB_HOST` / `API_HOST` in `.env`, built from `APP_DOMAIN`. Cloudflare's
free Universal SSL certificate covers `example.com` and `*.example.com` only, one level deep.
`api.staging.example.com` would **not** be covered (browsers would show a TLS error) unless you
buy Advanced Certificate Manager. The example therefore uses `staging.APP_DOMAIN` and
`api-staging.APP_DOMAIN`. For production use `APP_DOMAIN` and `api.APP_DOMAIN`.

## One-time VM setup (manual steps)

### 1. Create the Oracle VM
1. Oracle Cloud console: Compute > Instances > Create. Image **Ubuntu 24.04 (aarch64)**,
   shape **VM.Standard.A1.Flex** with 2-4 OCPU and 12 GB RAM. Add your SSH public key.
   Reserve a public IP.
2. Networking > your VCN > Security List: ingress TCP **22**, **80**, **443** from `0.0.0.0/0`
   (the on-host firewall then narrows 80/443 to Cloudflare).
3. Capacity errors ("Out of host capacity") are common: retry another availability domain or later.

### 2. Bootstrap the host
```bash
scp -r infra/scripts ubuntu@<vm-ip>:/tmp/tredeva-scripts
ssh ubuntu@<vm-ip>
sudo DEPLOY_SSH_PUBKEY="ssh-ed25519 AAAA... you@laptop" bash /tmp/tredeva-scripts/bootstrap-vm.sh
```
Open a **second terminal** and confirm `ssh deploy@<vm-ip>` works before closing the first.
After that, root login and password login are disabled. The script is safe to re-run.

It creates the `deploy` user, hardens SSH, enables ufw + fail2ban + unattended-upgrades,
installs Docker + compose from Docker's arm64 apt repo, adds 4G swap, applies sysctl/limits
tuning, sets UTC, creates `/opt/tredeva/{app,certs,caddy,state,backups,logs}`, and installs the
Cloudflare firewall refresher (weekly cron + boot-time systemd unit).

Why a separate Cloudflare step: **ufw does not filter ports published by Docker.** The refresher
therefore also manages the `DOCKER-USER` iptables chain so only Cloudflare IPs reach 80/443.
Your admin access is SSH on port 22, which it does not touch.

### 3. Cloudflare Origin Certificate (replaces ACME)
1. Cloudflare dashboard > your domain > SSL/TLS > Origin Server > **Create Certificate**.
   Key: RSA 2048 (or ECDSA). Hostnames: `example.com`, `*.example.com` (add `*.staging.example.com`
   only if you use two-level names). Validity: 15 years.
2. Copy the certificate to the VM as `/opt/tredeva/certs/origin.pem` and the private key as
   `/opt/tredeva/certs/origin.key`, then:
   ```bash
   sudo chown deploy:deploy /opt/tredeva/certs/origin.*
   chmod 600 /opt/tredeva/certs/origin.key
   ```
   The key is shown only once. Store it in a password manager.
3. SSL/TLS > Overview > set encryption mode to **Full (strict)**.
4. Optional hardening: SSL/TLS > Origin Server > enable Authenticated Origin Pulls.

### 4. DNS (Cloudflare)
Proxied (orange cloud) `A` records pointing at the VM's public IP:
`staging`, `api-staging` (and later `@`/`www`, `api` for production).
Also enable "Always Use HTTPS" and WebSockets (on by default).

### 5. The VM's `.env`
```bash
ssh deploy@<vm-ip>
cp /opt/tredeva/app/.env.example /opt/tredeva/app/.env   # after the first CI upload, or paste it by hand
chmod 600 /opt/tredeva/app/.env
$EDITOR /opt/tredeva/app/.env   # replace every CHANGE_ME
```
Generate secrets with `openssl rand -hex 32` (use hex for `REDIS_PASSWORD`; it goes inside a URL).
`deploy.sh` refuses to run while any `CHANGE_ME` placeholder remains (except `IMAGE_TAG`,
which it sets per deploy).

### 6. GitHub
Set repository/environment secrets and variables, then push to `main`. See
[`.github/README.md`](../.github/README.md). CI uploads `docker-compose.yml`, `Caddyfile` and
`scripts/` to `/opt/tredeva/app` on every deploy and never touches `.env`.

## Day-2 operations

```bash
cd /opt/tredeva/app
docker compose ps
docker compose logs -f --tail 100 api
scripts/deploy.sh --tag <sha> --web-tag <sha>   # manual deploy (needs a prior `docker login ghcr.io`)
scripts/deploy.sh --rollback                    # back to the deploy before the current one
sudo tredeva-refresh-cloudflare-ips             # refresh Cloudflare ranges now
```

`deploy.sh` flow: lock, (registry login), `compose config` validation, `pull`,
`up -d --wait`, recreate Caddy if the Caddyfile changed, record the tag in
`/opt/tredeva/state/current.env`. If the stack is not healthy within the timeout, it restores
the last successful tag automatically. If `pull` fails nothing has changed.

Caveats:
- Rollback restores image tags, not database changes. Keep migrations backward compatible.
- A first deploy has nothing to roll back to; it fails loudly with logs instead.
- Staging and production need **separate VMs** (each has its own `.env`, hostnames and 80/443).
  Until a production VM exists, do not run the production workflow.
- Backups are not implemented here (Phase 10); Postgres lives in Supabase.

## Scripts and validation

```bash
make validate        # compose config (dev + prod with throwaway env) + bash -n + shellcheck
```
