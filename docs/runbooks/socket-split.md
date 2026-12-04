# Splitting tracking/chat sockets into their own service

**Trigger:** > 10K concurrent sockets, or socket load (CPU, event-loop lag) hurts normal API latency. Until then keep `SOCKET_ROLE=all` (default). **UNVERIFIED**: the two roles are unit-tested, never run as two real processes against Redis.

## Model
Same image, different roles. All processes share Redis (the Socket.IO adapter), so an emit from any process reaches sockets on any other.
| Role | Serves HTTP API | Serves `/socket.io` | Emits to sockets |
|---|---|---|---|
| `all` (default) | yes | yes | yes |
| `realtime` | yes (harmless, not routed) | **yes** | yes |
| `api` | yes | **no** (emit-only server, no listener) | yes, over Redis |

`SOCKET_ROLE=api` requires `REDIS_URL` (env validation refuses to boot without it; without Redis the emits would be lost).

## Steps
1. Add a `realtime` service to compose: the `api` image with `SOCKET_ROLE=realtime`, `WORKERS_ENABLED=false`, its own memory limit (sockets are memory-bound: budget ~50–100 KB per connection plus buffers), `SHUTDOWN_DRAIN_MS=10000`.
2. Set `SOCKET_ROLE=api` on the `api` service(s). The split `worker` process needs nothing: it has no HTTP server, and `workers/main.ts` now attaches the same emit-only server automatically when `REDIS_URL` is set (before 12a its job-handler emits were silently dropped whenever workers ran as a separate process).
3. Route `/socket.io` to `realtime` in Caddy (commented block in `infra/Caddyfile.ha`) or in Cloudflare (a path-based rule to a separate pool). Keep cookie affinity on that route for the polling transport.
4. Scale `realtime` horizontally: more containers/VMs, same Redis. `SOCKET_CORS_ORIGINS` must be set the same everywhere.
5. Deploy order: `realtime` first (so sockets are served), then flip `api` to `api` (emit-only). Rolling back: flip `api` back to `all` first, then remove `realtime`.

## Watch
`realtime_sockets_connected`, `realtime_socket_connections_total`, event-loop lag, Redis memory and `redis_connected_clients` (each process opens 2 extra adapter connections plus the app client), Redis CPU (pub/sub fan-out). Redis becomes the next bottleneck at very high fan-out: that is the signal for a managed/clustered Redis or sharding rooms.

## Verify
Connect a socket (goes to `realtime`), trigger a booking status change through the API (served by `api`, emit-only): the client receives `booking.status`. Stop one `realtime` container: clients reconnect to the other within seconds with no event loss for events emitted after reconnect (earlier events are caught up by the clients' polling fallback / refetch).
