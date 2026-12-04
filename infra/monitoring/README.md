# Monitoring (Phase 10)

`/metrics` (Prometheus text, bearer `METRICS_TOKEN` in prod) is already served by the API. This folder holds what to point at it.
Everything here is **UNVERIFIED against a live Grafana/Prometheus**: the queries are written against the metric names in
`backend/src/metrics/metrics.service.ts` and checked only for JSON/YAML validity.

New in Phase 10: `realtime_sockets_connected`, `realtime_socket_connections_total`, `queue_depth{state}` (BullMQ counts, sampled
on scrape; absent with the in-process dev queue), `payment_attempts_total{outcome=created|captured|failed}`.
Payment success rate = `captured / (captured + failed)`.

## Wire up Grafana Cloud (free tier)
1. Create a Grafana Cloud stack. Install **Grafana Alloy** (or Prometheus with `remote_write`) on the VM:
   ```yaml
   scrape_configs:
     - job_name: tredeva-api
       metrics_path: /metrics
       scheme: http          # scrape the container directly, not through Cloudflare
       authorization: { type: Bearer, credentials_file: /etc/alloy/metrics_token }
       static_configs: [{ targets: ["api:3000"] }]
   ```
   Free tier limits (10k series): the route label is already normalised, so series stay well below that.
2. Dashboards > New > Import > upload `grafana-dashboard.json`, pick the Prometheus data source.
3. Alerting > Alert rules > Import Prometheus rules > `alert-rules.yml`.
4. Contact points: add **Slack** (incoming-webhook URL) and **Email**; Notification policy: `severity=page` -> Slack + Email,
   `severity=warn` -> Slack only.
5. Uptime of the public site is not covered by `up{}`: add a Grafana Cloud Synthetic Monitoring HTTP check on `/health/ready`
   or UptimeRobot (free) as the independent "VM down" signal.

Alerts reference `docs/runbooks/*` (written by another slice).
