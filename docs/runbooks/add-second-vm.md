# Add a second VM (or a second API container)

**Trigger:** VM CPU > 60% sustained, or you need > 99.9% uptime (one VM is a single point of failure). Not before: a second VM doubles the
ops surface. Status: written from the repo, **UNVERIFIED** (never run with two real instances, no Docker/Redis in the authoring environment).

## What is already multi-instance safe
See the audit table in `docs/PHASE12_CONTRACT.md`. Short version: Socket.IO uses the Redis adapter, rate limits and idempotency keys live in Redis,
repeatable jobs run once cluster-wide (BullMQ scheduler), the outbox drainer uses `skip locked`. Two real fixes shipped with 12a: socket shutdown is
no longer cluster-wide, and `/health/ready` answers 503 while draining.

## Choose a layout
| Layout | Gives | Costs |
|---|---|---|
| A. 2 containers, 1 VM (`docker-compose.ha.yml`) | zero-downtime deploys, proof of statelessness | no extra capacity, same SPOF |
| B. 2 VMs, shared Redis on VM 1 (`docker-compose.vm2.yml`) | capacity + survives losing VM 2 | Redis is still a SPOF: losing VM 1 = queue + sockets down |
| C. B + managed/replicated Redis | survives either VM | paid Redis (BullMQ needs `noeviction`, persistence, no command-count caps: free serverless tiers usually fail this) |

Start with A to rehearse, move to B when CPU says so. C only when uptime targets demand it.

## Layout B steps
1. **Provision VM 2** (same Oracle region/VCN, same shape). Run `infra/scripts/bootstrap-vm.sh` (see `vm-rebuild.md`). Copy `.env` from VM 1.
2. **Private network:** allow TCP 6379 from VM 2's private IP to VM 1 in the VCN security list **and** the host firewall; never open 6379 publicly. Bind Redis on VM 1 to the private interface
   (add `ports: ["<vm1-private-ip>:6379:6379"]` to the redis service in a local override) and keep `--requirepass`.
3. **VM 2 `.env`:** `REDIS_URL=redis://:<pw>@<vm1-private-ip>:6379`, `WORKERS_ENABLED=false`, `SHUTDOWN_DRAIN_MS=10000`, same `PII_*`, Firebase, Razorpay, DB values. `PII_ENCRYPTION_KEY` / `PII_HASH_PEPPER` **must be identical**.
4. **Deploy to VM 2:** `docker compose -f docker-compose.yml -f docker-compose.vm2.yml up -d --wait api web caddy` (name the services so the base `redis` is not started).
5. **Origin cert:** reuse the Cloudflare Origin Certificate (it covers the hostnames, not an IP). Run `scripts/refresh-cloudflare-ips.sh` on VM 2 too (cron).
6. **Balance:** configure Cloudflare Load Balancing per `cloudflare-load-balancing.md` (VM 1 and VM 2 as origins, `/health/ready` monitor, session affinity on).
7. **Prometheus:** scrape both instances (each has its own registry); alert rules in `infra/monitoring/alert-rules.yml` already use `up`.
8. **CI deploy:** `deploy.sh` targets one host today; run it per host, one at a time (drain, deploy, wait healthy, next).

## Rolling deploy (either layout)
Deploy one instance, wait for `/health/ready` 200, then the next. Each leaving instance: SIGTERM → readiness 503 → `SHUTDOWN_DRAIN_MS` → listener closes → its sockets reconnect to the other instance (clients retry by themselves).
Set `stop_grace_period` ≥ `SHUTDOWN_DRAIN_MS` + 30 s (the HA overlay uses 45 s for 10 s).

## Verify (do this before relying on it)
1. Two instances up; `curl https://api.<domain>/health/ready` repeatedly shows both in the balancer (log the `x-served-by`/instance if you add one).
2. Open a booking tracking page, then `docker stop` the instance serving the socket: the page reconnects within ~5 s and keeps receiving events.
3. Run `load/k6/booking.js` against the balancer while restarting one instance: error rate stays < 0.5%.
4. Confirm only one instance runs the hourly reconciliation (job count in BullMQ, not duplicated rows).
5. Record the outcome in `docs/runbooks/go-no-go.md` style notes; correct this runbook.

## Rollback
Remove VM 2 from the Cloudflare pool first (traffic drains), then stop its stack. Nothing in the database depends on the number of instances.
