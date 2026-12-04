# Phase 12 — Scale-up path: build contract

Source: `docs/EXECUTION_PLAN.md` Phase 12 ("when metrics say so, not before"). The user asked for these to be built **ahead of
the triggers** (2026-12-04), so the rule for every slice is: **optional, env-gated, default OFF, zero behaviour change when off.**
Nothing here may add monthly cost, a required env var, or a migration that blocks boot. Extends `PHASE2…11_CONTRACT.md`
(`/api/v1` envelope, strict zod, UUID ids, integer paise, outbox + `JobQueue`, `notify()`, owner-only 404s, cursor pagination).
Rules inherited from Phase 9–11: do not apply migrations live (the user applies them), never edit an applied migration (0000–0026
applied), RLS enabled with no policies on every new table, Hindi/regional copy is model-drafted and must be labelled so, anything not
verifiable here is marked `UNVERIFIED`.

## Slices

| Slice | Trigger it prepares for | Owns | Migration | Default |
|---|---|---|---|---|
| **12a Scale-out readiness** (this file's author) | VM CPU > 60% / uptime > 99.9% / DB CPU > 70% / > 10K sockets | `realtime/`, `health/shutdown-drain.ts`, `db` read pool, `infra/docker-compose.{ha,vm2}.yml`, `infra/Caddyfile.ha`, runbooks | none | single VM, unchanged |
| 12b WhatsApp Business | WhatsApp-heavy user base | `modules/whatsapp` (channel behind `WHATSAPP_PORT`) + `notify()` channel routing | 0027 | `WHATSAPP_ENABLED=false` |
| 12c Regional languages | Tier 2/3 expansion | `frontend/messages/{te,ta,bn,mr,gu}.json`, `src/i18n`, `mobile` locale list, fonts | none | `NEXT_PUBLIC_ENABLED_LOCALES=en,hi` |
| 12d Exotel masked calls | Complaints from users without data/app | `modules/calls` PSTN provider behind `CALL_MASKING_PORT` | 0028 | `CALL_MASKING_PROVIDER=none` |
| 12e Library DRM | Premium library piracy | `modules/library` playback-provider port (Cloudflare Stream / Mux) | 0029 | `LIBRARY_DRM_PROVIDER=none` |

Migration numbers are reserved so parallel slices do not collide. Python ML (anti-cheating, recommendations) is **not** built: it
needs 6+ months of data and has no trigger yet.

## 12a — Scale-out readiness (built)

Audit result (multi-instance safety), file by file:

| Concern | Finding | Action |
|---|---|---|
| Socket.IO rooms/emits across replicas | Redis adapter already wired (`RealtimeGateway.useRedisAdapter`) | none |
| Shutdown disconnect | `io.disconnectSockets(true)` is **cluster-wide with the Redis adapter**: one replica restarting would kick every user off every replica | **fixed**: `io.local.disconnectSockets(true)`, test |
| Rate limits (HTTP, socket, door OTP) | Redis-backed; in-process fallback only without Redis | none |
| Idempotency keys | Redis | none |
| Repeatable jobs (reconcile, hold release, batches) | `JobQueue.repeat` = BullMQ job scheduler, idempotent by name, runs once cluster-wide | none |
| Outbox drainer | `for update skip locked`; queue job ids derive from the row id | none |
| In-process caches (PIN code, geocoder, temple stats, post-commit observers) | Per-process caches/in-flight sets, safe to differ per replica | none |
| Split worker process (`workers/main.ts`) | No HTTP server, so the gateway never attached: job-handler emits (booking status, offers, chat timers) were **silently dropped** when workers ran separately | **fixed**: emit-only Redis-adapter server attached when `REDIS_URL` is set, test |
| Readiness during shutdown | `/health/ready` stayed 200 until the listener closed, so a balancer kept routing to a leaving instance | **fixed**: `ShutdownDrain` (503 + `draining:true`, `SHUTDOWN_DRAIN_MS`) |
| Socket.IO HTTP long-polling | Needs one session on one instance; clients fall back to polling after websocket | cookie affinity in `Caddyfile.ha` / Cloudflare LB session affinity (runbooks); **not** a code change |
| Metrics | Per-process registries | scrape every instance (`up{}` per target); documented |

New env (all optional): `SOCKET_ROLE=all|realtime|api` (default `all`; `api` requires `REDIS_URL`), `SHUTDOWN_DRAIN_MS` (default 0),
`READ_REPLICA_URL`, `READ_POOL_MAX` (default 5). `DbService.readClient` returns the replica pool when configured, else the primary;
**no repository uses it yet** — switching a specific analytics query is a one-line change per query, done when a replica exists.

`SOCKET_ROLE`: `all` = today. `realtime` = same code, intended to be the only target of `/socket.io`. `api` = emit-only `Server`
with the Redis adapter, no listener, no inbound handlers. The split is a deployment choice (see `runbooks/socket-split.md`).

## 12b WhatsApp Business (contract for the slice)
- Port `WHATSAPP_PORT { sendTemplate(to, templateName, locale, params): Promise<{providerMessageId}> }`; provider chosen by `WHATSAPP_PROVIDER`
  (`none` | `meta-cloud`), secrets `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WEBHOOK_SECRET`; whole slice off unless `WHATSAPP_ENABLED=true`.
- Consent first: `whatsapp_opt_ins` (user, phone hash, consented_at, revoked_at); never message without a live opt-in. Templates are pre-approved by Meta;
  keep a `whatsapp_templates` registry (name, locale, status). Only receipts and booking reminders; no marketing.
- Delivery through the outbox (`notify()` channel `whatsapp`), delivery-status webhook with signature check, retries with backoff, STOP handling.
- `UNVERIFIED` without a Business account and approved templates.

## 12c Regional languages
- Locales `te ta bn mr gu` added to `frontend/messages`, next-intl routing and the mobile shared catalogue sync. A locale is selectable only if listed in
  `NEXT_PUBLIC_ENABLED_LOCALES` (default `en,hi`) so partial catalogues never ship by accident.
- Same key set as `en.json` (extend `scripts/check-i18n.mjs` parity to every enabled locale); fall back to English per missing key.
- Fonts: Noto Sans per script, `font-display: swap`, subset; catalogue/legal text is **model-drafted** and needs native review before enabling a locale.

## 12d Exotel masked calls
- Port `CALL_MASKING_PORT { connect(customerPhone, panditPhone, bookingId): Promise<{callSid}> }`; `CALL_MASKING_PROVIDER=none|exotel`; secrets `EXOTEL_*`.
  Phones are decrypted only inside the adapter call, never logged or returned. Needs an Exotel account and DLT/KYC: `UNVERIFIED` until then.
- Table `masked_calls` (booking, direction, status, duration, provider sid), call-status webhook (signed), per-booking cap, audit row, only while a booking is active.

## 12e Library DRM
- Port `PlaybackProvider { signedPlayback(videoId, user): Promise<{url|token}> }` beside the existing signed-token worker (`infra/cf-worker`); `LIBRARY_DRM_PROVIDER=none|cloudflare-stream|mux`.
  Entitlement check stays in the API; the provider only mints short-lived playback tokens. `video_assets.provider_asset_id` column (0029). Paid vendor: off until a piracy trigger.

## Exit for 12a
Two local API instances behind the balancer config serving traffic with one stopped mid-run and no failed request; a socket reconnecting across instances keeps receiving
booking events; `/health/ready` flips to 503 before SIGTERM closes the listener. **None of this is run here** (no Docker, no Redis): see `runbooks/add-second-vm.md` §Verify.
