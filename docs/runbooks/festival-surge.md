# Runbook: festival surge pre-scale checklist

Run ~7 days before a major festival (Diwali, Navratri, Ganesh Chaturthi, Makar Sankranti...) and again the day before. Traffic comes in a
short spike after a WhatsApp/ad push, so capacity must exist before it starts. Baseline: single 12 GB ARM VM (api 3G, web 2G, redis 2G, worker 1G, caddy).

## T-7 days
- [ ] Estimate peak: last festival's peak req/s x growth x 2. Compare with the last passing k6 run (`load/README.md`); if peak > tested, re-run k6 at the new number first.
- [ ] Supabase: plan is Pro; compute add-on sized for the load test result (CPU < 70% in the test); pooler `pool size` and `max_connections` checked; no migrations scheduled in the window.
- [ ] Freeze: no deploys from T-2 days to T+1 day except hotfixes agreed by both of us.
- [ ] Catalog: festival page published, puja prices/availability reviewed, pandit coverage per city vs forecast bookings (over-recruit by 30%).
- [ ] Razorpay: live keys, webhook URL healthy, settlement account limits and daily payment limits raised with Razorpay support if needed.
- [ ] Backups: last nightly backup succeeded, restore drill < 90 days old.
- [ ] Vendors: ZeptoMail sending limits, LiveKit minutes, SMS/OTP provider quota (Firebase phone auth quota) for expected sign-ups.

## T-1 day
- [ ] Cloudflare: cache rules on the public catalog GETs and static assets on; rate limits on `/auth/*` and `/payments/*` verified; "Under Attack" mode NOT on by default (it breaks the app) but known where the switch is.
- [ ] Raise `RATE_LIMIT_MAX` only if the per-IP default blocks legitimate NAT'd mobile traffic; note the value and revert after.
- [ ] Redis `used_memory` < 50% of maxmemory; queue depth ~0.
- [ ] VM: disk free > 30%, swap not in use, `docker stats` baselines recorded.
- [ ] Dashboards open on a screen; alert channel (Slack/email) tested with a test alert; on-call named for the day.
- [ ] Runbooks at hand: [razorpay-outage](razorpay-outage.md), [vm-rebuild](vm-rebuild.md), [db-restore](db-restore.md).

## During
- Watch p95 latency, error rate, payment success, queue backlog, sockets, DB CPU. Act at: p95 > 300 ms for 10 min, errors > 1%, DB CPU > 70%.
- Levers (fastest first): Cloudflare caching of catalog reads; disable non-essential jobs; scale Supabase compute; move the worker to a second VM (`WORKERS_ENABLED=false` on api, `node dist/workers/main.js` elsewhere) — **untested**, rehearse once before relying on it.

## After
- [ ] Revert any raised limits. Review the incident/slow-request log; file follow-ups. Record peak numbers for the next estimate.
