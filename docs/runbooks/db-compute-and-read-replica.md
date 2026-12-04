# Database compute upgrade and read replica

**Trigger:** Supabase DB CPU > 70% sustained (Grafana "DB CPU" or the Supabase dashboard), or analytics queries slowing booking traffic. **UNVERIFIED**: no replica exists; steps follow the Supabase docs as of authoring, check the dashboard for current options/prices.

## Order of operations (cheapest first)
1. Look before buying: Supabase → Reports. Find the top queries (`pg_stat_statements`), add the missing index, fix N+1s. Most "DB CPU" is two bad queries.
2. Check the pool: `DB_POOL_MAX` per instance × instances must stay under the pooler limit (Supavisor transaction mode, port 6543). Two API instances at `DB_POOL_MAX=20` = 40 connections; raise the pooler client limit or lower the pool before adding a third.
3. **Compute add-on:** Project settings → Compute and Disk → pick the next size. It restarts the database (short downtime, schedule off-peak, announce). Record before/after CPU.
4. **Read replica** (Pro+ add-on, region choice, extra cost): only for reads that tolerate lag.

## Using the replica (code is ready, switch is env)
The backend has `DbService.readClient`: the replica pool when `READ_REPLICA_URL` is set, otherwise the primary, so call sites never branch.
- Set `READ_REPLICA_URL` (the replica's **pooler** connection string, port 6543) and optionally `READ_POOL_MAX` (default 5) on every API instance, then restart one instance at a time.
- Today **no repository calls `readClient`**. Move only *analytics/report* reads onto it, one query at a time, each with a note on its tolerable lag: admin dashboards, temple stats, payout/earnings summaries for display, exports.
- **Never** use it for: reads right after a write (read-your-writes), anything inside a transaction, locks (`for update`), the outbox, idempotency, payments, OTPs, authorization lookups. Replication lag is usually sub-second but can reach minutes under load; a lagging replica must never break a money or access decision.
- Alert on replica lag (Supabase reports it) and drop `READ_REPLICA_URL` (unset + restart) to fall back to the primary instantly.

## Rollback
Unset `READ_REPLICA_URL` and restart; reads go back to the primary. Compute changes need a second resize (also a restart).
