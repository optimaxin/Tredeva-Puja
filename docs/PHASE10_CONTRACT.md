# Phase 10 — Hardening & launch readiness: build contract

Scope = `docs/EXECUTION_PLAN.md` Phase 10 (items 1-7). Phase 10b (soft launch) is out of scope. **Exit (not part of this build):** all pass
criteria met on staging and a go/no-go sign-off. Most criteria need a human, a staging environment or a paid account; the repo can only
supply the tooling, config, docs and evidence checklist. Anything not run is marked `UNVERIFIED`.

Rules: no migrations applied live without the user; never edit an applied migration; secrets only in env / GitHub secrets / password manager;
surgical edits to shared files (`app.module.ts`, `env.schema.ts`, `messages/*.json`, README, render.yaml).

## Slices

| Slice | Owns | Plan items |
|---|---|---|
| 10A Backend | stricter `@Throttle` on `/auth/*` and `/payments/*`, new metrics (sockets, queue depth, payment success), Prometheus alert rules + Grafana dashboards, `verify-rls` script (anon key reads nothing), Cloudflare WAF rule definitions | 2 (RLS, WAF, rate limits), 4 |
| 10B Ops (this slice) | `load/` k6 scripts + README; `infra/scripts/pg-backup-r2.sh`, `pg-restore-test.sh`; `.github/workflows/backup.yml`, `security.yml`; `.zap/rules.tsv`; `docs/runbooks/*`; this contract; go/no-go checklist | 1, 2 (audit, ZAP, secrets), 3, 5 |
| 10C Frontend | enforce CSP (drop Report-Only, tighten `unsafe-inline`), accessibility pass (WCAG AA basics), Hindi QA pass (key parity, untranslated strings, layout) | 2 (CSP), 6 |
| Human | Supabase Pro upgrade, Razorpay live keys, final legal review, staging load run, restore drill, Cloudflare/Grafana wiring, sign-off | 1, 3, 4, 7 |

## 10B deliverables (what exists)
- `load/k6/{lib,browse,booking,tracking-sockets}.js`, `load/README.md`. Thresholds: p95 < 300 ms, errors < 0.5%. Syntax-checked only.
- Backup: `infra/scripts/pg-backup-r2.sh` (pg_dump custom -> age -> R2, 30-day retention, Slack on failure), `.github/workflows/backup.yml` (02:00 IST).
  Restore drill: `infra/scripts/pg-restore-test.sh` appends to `docs/runbooks/restore-test-log.md`. Not run (no age/R2/pg tools were available here); `bash -n` only.
- Security CI: `npm audit --omit=dev --audit-level=high` (both apps), gitleaks, ZAP baseline against `vars.STAGING_URL` (weekly + manual). Workflow YAML not linted by a tool here.
- Runbooks: VM rebuild, DB restore, Razorpay outage, festival surge, index.

## Known gaps found (decisions for the user)
1. **No booking/payment kill switch** in the backend (see `razorpay-outage.md`). Recommend a small admin setting `bookings_paused`.
2. **Supabase Storage (KYC, invoices) has no independent backup**; `pg_dump` covers `public` only.
3. Dependabot already covers npm (backend, frontend) and actions weekly; no Docker ecosystem entry (add `docker` for `/backend` and `/frontend` Dockerfiles if wanted).
4. Free Render tier (render.yaml) is staging only and sleeps; the load test must run against the production-shaped VM stack.
