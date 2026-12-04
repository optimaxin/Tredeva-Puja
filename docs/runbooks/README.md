# Runbooks

Operational procedures for Tredeva Puja. Each is written from the actual repo/infra but **none has been exercised on production**;
the first real drill of each should correct the runbook. Keep secrets in the password manager, never in these files.

| Runbook | When |
|---|---|
| [vm-rebuild.md](vm-rebuild.md) | The Oracle VM is lost or corrupt |
| [db-restore.md](db-restore.md) | Data loss or corruption in Postgres; also how to run the restore drill |
| [razorpay-outage.md](razorpay-outage.md) | Razorpay is down or degraded; pause new paid bookings |
| [festival-surge.md](festival-surge.md) | Pre-scale checklist before a big festival |
| [restore-test-log.md](restore-test-log.md) | Record of restore drills (required before launch) |
| [add-second-vm.md](add-second-vm.md) | CPU > 60% or uptime target needs a second instance (Phase 12) |
| [cloudflare-load-balancing.md](cloudflare-load-balancing.md) | Balancing two origins, health checks, session affinity |
| [db-compute-and-read-replica.md](db-compute-and-read-replica.md) | DB CPU > 70%: compute add-on, read replica via `READ_REPLICA_URL` |
| [socket-split.md](socket-split.md) | > 10K sockets: `SOCKET_ROLE` realtime/api split |
| [go-no-go.md](go-no-go.md) | Phase 10 launch sign-off checklist |

Alert routing, dashboards and the Prometheus rules are owned by slice 10A (see `docs/PHASE10_CONTRACT.md`).
