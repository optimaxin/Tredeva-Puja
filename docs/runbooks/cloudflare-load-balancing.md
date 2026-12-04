# Cloudflare Load Balancing (two origins)

**When:** layout B/C of `add-second-vm.md`. Cost: about $5/month for the add-on (plan). **UNVERIFIED**: nothing has been applied to a real zone; verify prices and field names in the dashboard.

## Settings
- **Pool `tredeva-api`**: origins `vm1` and `vm2` (their public IPs or hostnames, proxied through Cloudflare, port 443, Host header = `API_HOST`). Pool-level monitor.
- **Monitor**: HTTPS, path `/health/ready`, expected code `200`, interval 30 s (lowest on the cheap plan), timeout 5 s, retries 2, `Host` header `API_HOST`. `/health/ready` answers 503 while an instance drains, so deploys leave rotation automatically.
- **Load balancer** `api.<domain>`: steering `off` (failover order) or `random`; **session affinity: by cookie** (`cflb`), TTL 1 h, "always use the same origin". Required for Socket.IO's polling transport (a websocket needs none, but clients fall back to polling).
- **Failover:** enable "fallback pool" = same pool. Notification email on pool unhealthy.
- **Web (Next.js)** can stay on one hostname pointing to the same pool (path `/` health `/api/health`), or its own pool with monitor `/api/health`.
- **WebSockets:** enabled by default through the Cloudflare proxy; no extra setting. Idle timeout is 100 s: Socket.IO's ping interval (25 s) keeps connections alive.
- **Rate limit / WAF rules** (`infra/cloudflare/waf-rules.md`) are per zone and keep working unchanged.

## Caddy on each VM
Keep the single-upstream `Caddyfile` on each VM (Cloudflare balances between VMs). Use `Caddyfile.ha` only for layout A (two containers behind one Caddy).

## Check
`curl -s -o /dev/null -w "%{http_code}\n" https://api.<domain>/health/ready` returns 200; stop VM 2's api and see the pool turn degraded within ~1 minute while requests still succeed; restore it and see it recover. Record in the go/no-go notes.

## Failure modes
- Both origins unhealthy: Cloudflare serves its error page. The runbook `razorpay-outage.md` WAF pause pattern also applies to a maintenance page.
- Affinity cookie blocked (rare): socket.io may fail on polling. The client then retries; set clients to `transports: ["websocket"]` if this shows up in Sentry.
