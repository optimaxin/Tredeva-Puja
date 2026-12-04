# Go / no-go: Phase 10 launch checklist

Status key: **DONE-in-repo** = tooling/config/docs exist in the repo (not the same as the criterion being met). **NEEDS-HUMAN** = requires
an account, environment or decision. A row is only **PASS** with evidence linked. Sign-off needs every row PASS or an explicit written waiver.

| # | Criterion (plan) | Repo status | Evidence required | Result |
|---|---|---|---|---|
| 1a | Load: 3,000 VUs browsing 15 min | DONE-in-repo (`load/k6/browse.js`); NEEDS-HUMAN to run | k6 summary file, staging with prod-sized data | |
| 1b | Load: 300 concurrent bookings | DONE-in-repo (`booking.js`); NEEDS-HUMAN | k6 summary, 409/201 split, no duplicate bookings/ledger rows | |
| 1c | Load: 500 concurrent tracking sockets | DONE-in-repo (`tracking-sockets.js`); NEEDS-HUMAN | k6 summary, API memory graph | |
| 1d | p95 < 300 ms, errors < 0.5% | thresholds in scripts | k6 exit code 0 | |
| 1e | DB CPU < 70%, no pool exhaustion | NEEDS-HUMAN | Supabase reports screenshot during run; no pool errors in logs | |
| 2a | OWASP ZAP baseline | DONE-in-repo (`security.yml`); NEEDS-HUMAN to set `STAGING_URL` | ZAP report artifact, no FAIL rules | |
| 2b | Dependency audit + Dependabot | DONE-in-repo (`security.yml`, `dependabot.yml`) | green `npm-audit` job on main; open Dependabot PRs triaged | |
| 2c | RLS: anon key reads no table | 10A `verify-rls` | script output against the production project, all tables 0 rows/denied | |
| 2d | Secrets only in env | DONE-in-repo (gitleaks in `security.yml`) | green `secret-scan` on full history; rotate anything it finds | |
| 2e | Cloudflare WAF + rate limits on `/auth/*`, `/payments/*` | 10A defines rules; NEEDS-HUMAN to apply | Cloudflare dashboard export; 429 observed on a burst test | |
| 2f | CSP headers enforced | 10C | `Content-Security-Policy` (not Report-Only) in prod response, no violation reports from a manual pass | |
| 3a | Supabase Pro daily backups enabled | NEEDS-HUMAN | Dashboard screenshot (Backups page lists dailies) | |
| 3b | Nightly encrypted `pg_dump` to R2 | DONE-in-repo (`pg-backup-r2.sh`, `backup.yml`); NEEDS-HUMAN: secrets, bucket, age key | Several consecutive green nightly runs; objects in R2 | |
| 3c | One restore test done and recorded | DONE-in-repo (`pg-restore-test.sh`); NEEDS-HUMAN to run | PASS entry in `restore-test-log.md`, RTO noted | |
| 3d | Storage (KYC/invoices) backup | **GAP** | decision: implement bucket sync or written waiver | |
| 4a | Grafana dashboards | 10A JSON; NEEDS-HUMAN to wire to Grafana + metrics scrape | screenshots with live data | |
| 4b | Alerts: error rate > 1%, payment failure > 5%, VM down, queue backlog | 10A rules; NEEDS-HUMAN to route to Slack/email | a fired test alert received on each channel | |
| 5 | Runbooks | DONE-in-repo (`docs/runbooks/`) | one tabletop of each; fix what was wrong. Razorpay runbook depends on the kill-switch gap | |
| 6a | Accessibility (WCAG AA basics) | 10C | axe results + manual keyboard/screen-reader pass notes | |
| 6b | Hindi QA pass | 10C (key parity automatable); NEEDS-HUMAN native reviewer | reviewer sign-off; Hindi copy is model-drafted until then | |
| 7a | Supabase prod on Pro | NEEDS-HUMAN | plan page screenshot | |
| 7b | Razorpay live keys | NEEDS-HUMAN | live key set in prod env; Rs 1-level live order + refund done; webhook live secret set; RazorpayX account + `RAZORPAYX_ACCOUNT_NUMBER` (payout to a real bank account still unverified from Phase 9) | |
| 7c | Final legal review | NEEDS-HUMAN | written sign-off (terms, privacy, refund policy, GST invoice seller details, pandit agreement) | |
| 7d | `APP_ENV=prod`, remove `BOOKING_PRICING_ALLOW_PLACEHOLDER`, no placeholder pricing/payout/refund numbers | NEEDS-HUMAN | admin banners for placeholders gone; real business numbers entered | |

## Sign-off
Go/no-go date: ____  Decision: ____  Signed: ____ / ____  Waivers (row, reason, owner, expiry): ____
