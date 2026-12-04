# Load tests (k6) — Phase 10

> **Status: UNVERIFIED.** Scripts are syntax-checked only. Nothing here has been run against staging. The pass
> criteria are met only when a run on staging with prod-sized data is recorded in `docs/runbooks/go-no-go.md`.

Pass criteria (from `docs/EXECUTION_PLAN.md`): p95 API < 300 ms, error rate < 0.5%, DB CPU < 70%, no pool exhaustion.

| Script | Load | Notes |
|---|---|---|
| `k6/browse.js` | 3,000 VUs, 15 min (2m up / 11m hold / 2m down) | anonymous catalog reads |
| `k6/booking.js` | 300 VUs x 3 iterations | quote + create (Idempotency-Key) + read; 409 SLOT_UNAVAILABLE is not an error |
| `k6/tracking-sockets.js` | 500 sockets held ~6 min | Socket.IO v4 over raw WebSocket, auth via `40{"token"}`, `booking.join` |

Install k6 (`brew install k6`) and run from the repo root:

```bash
k6 run -e BASE_URL=https://api-staging.example.com load/k6/browse.js
k6 run -e BASE_URL=... -e TOKENS_FILE=./tokens.json -e PUJA_TYPE_ID=<uuid> -e ADDRESSES_FILE=./addresses.json load/k6/booking.js
k6 run -e BASE_URL=... -e TOKENS_FILE=./tokens.json -e BOOKING_IDS_FILE=./booking-ids.json -e ORIGIN=https://staging.example.com load/k6/tracking-sockets.js
# smoke first: -e VUS=20 -e HOLD=30s  (browse)   -e VUS=5 -e ITERATIONS=1 (booking)
```

## Rules before you run

1. **Staging only.** Never point at prod. Razorpay must be in test mode; use `PAYMENTS_PROVIDER=razorpay` with test keys.
2. **Rate limits will fire.** The global throttle is per client IP (`RATE_LIMIT_MAX` per `RATE_LIMIT_TTL_SECONDS`) and k6 runs from few IPs.
   For the run, either raise those two env vars on staging (note the values in the run record) or allowlist the generator IP in
   Cloudflare. Do NOT leave them raised. Re-run once at production values for `/auth/*` and `/payments/*` to confirm 429s, not 5xx.
3. **Generator capacity.** 3,000 VUs needs a machine with >= 8 vCPU / 8 GB and a good uplink. A laptop on Wi-Fi measures the Wi-Fi.
   Run from a cloud VM in the same region as the API (Singapore for Render; Mumbai for production), or use k6 Cloud.
4. Staging VM is the same shape as prod (single ARM VM, see `infra/`): the result is only meaningful if staging runs that shape.

## Prod-sized data (seed before the run)

Targets, per `docs/EXECUTION_PLAN.md` year-one scale: ~200 puja types x 3 tiers, 50 pandits per city x 2 cities, 10 temples,
>= 100,000 customers, >= 250,000 bookings (mixed statuses), >= 1M notifications/outbox rows, 500k ledger lines.
Use a throwaway script (not committed) that bulk-inserts with `generate_series` in a **Supabase staging project** (never the
production project), then `ANALYZE` every table. Without realistic row counts the planner picks plans prod will not, and the test is
meaningless. Record the row counts in the run record.

## Test users and tokens

Booking and sockets need real authenticated users: >= 300 users with a verified phone, an address in a serviceable area, and (for sockets)
one booking each. Create them in Firebase (staging project) + the DB, then mint ID tokens with the Firebase Auth REST API
(`accounts:signInWithCustomToken` from an Admin SDK custom token, or the Auth emulator's token endpoint) into `tokens.json`
(`["eyJ...", ...]`). ID tokens last 1 hour: mint right before the run, and keep the file out of git (`load/*.json` is gitignored).

## Reading the result

k6 prints thresholds with a check mark/cross at the end; a non-zero exit code means a threshold failed. Save `--summary-export=load/results/<date>-<test>.json`.

DB CPU and pool (Supabase staging project, **while the test runs**):
- Dashboard -> Reports -> Database: CPU, memory, connections. Pass = CPU < 70% sustained (not a single spike).
- Pool exhaustion: Supavisor client connections near the pooler limit, API logs containing `remaining connection slots`,
  `timeout exceeded when trying to connect`, or `too many clients`; `pg_stat_activity` count at/near `max_connections`:
  `select state, count(*) from pg_stat_activity group by 1;`
- API: `http_request_duration_seconds` and error rate in `/metrics` / Grafana (10A dashboards); Node event-loop lag and RSS;
  queue depth (`outbox_due_rows`, `outbox_lag_seconds`).
- Sockets: API memory and the Redis adapter's connection count; `socket_connect_ok` threshold.

If a criterion fails: fix, re-run the same script, and keep both records. Do not relax thresholds to pass.
