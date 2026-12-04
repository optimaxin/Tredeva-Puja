# Cloudflare WAF and rate limits (Phase 10)

**UNVERIFIED:** nothing here has been applied to a real Cloudflare zone. `waf-rules.json` holds the exact expressions;
replace `api.example.com` with `APP_DOMAIN`. Apply in the dashboard (Security > WAF) or through the Rulesets API.

## Apply order
1. **Managed rules**: enable the Cloudflare Managed Ruleset (log for the first week of soft launch, then block); on Pro+, add the
   OWASP Core Ruleset at PL2 with `managed_challenge`.
2. **Custom rules** (in order): block `/metrics` and the dev-only `payments/fake`, `subscriptions/fake`, `/api/docs` paths; challenge
   bot traffic on `/auth/*` and `/payments/*`; skip rate-limit/bot rules (not the managed ruleset) for the signed Razorpay webhook.
3. **Rate limits**:

| Rule | Scope | Limit | Action |
|---|---|---|---|
| rl-auth | `POST /api/v1/auth/*` | 10 / 60s / IP | block 10 min |
| rl-payments | `POST /api/v1/payments/*` and `…/{bookings,temple-bookings,chadawa/quotes}/:id/pay`, webhook excluded | 20 / 60s / IP | block 5 min |
| rl-api-global | `/api/v1/*` | 300 / 60s / IP | managed challenge |

   Free plan: one rate-limit rule, 10s window max. Use the `free_plan_fallback` on `rl-auth` and rely on the app limits
   (`AUTH_RATE_LIMIT_MAX`, `PAYMENTS_RATE_LIMIT_MAX`, `RATE_LIMIT_MAX`) for the rest.
4. **Bot settings**: Bot Fight Mode on; block AI scrapers.
5. **TLS**: Full (strict), min TLS 1.2, always HTTPS.

## Keep in step with the app
The app enforces the same caps per IP inside Redis (`backend/src/common/throttler`), so Cloudflare is the outer layer and the app is
the inner one. If you change `AUTH_RATE_LIMIT_MAX` or `PAYMENTS_RATE_LIMIT_MAX`, change the edge numbers too (edge >= app).
Behind Cloudflare, set `TRUST_PROXY` so the app's per-IP key is the visitor, not the edge.

## Verify after applying (do this, then remove UNVERIFIED)
- `for i in $(seq 1 15); do curl -s -o /dev/null -w '%{http_code}\n' -X POST https://api.example.com/api/v1/auth/session; done` shows 429 or a Cloudflare block after ~10.
- `curl -i https://api.example.com/metrics` is blocked.
- A Razorpay test webhook still returns 200.
