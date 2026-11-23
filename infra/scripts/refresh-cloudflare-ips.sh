#!/usr/bin/env bash
# Tredeva Puja - keep 80/443 reachable ONLY from Cloudflare, and tell Caddy
# which peers it may trust for the real client IP.
#
# What it does (idempotent, run as root):
#   1. Fetch https://www.cloudflare.com/ips-v4 and ips-v6 (falls back to the
#      last known list embedded below if the fetch fails or looks wrong).
#   2. Write ${DEPLOY_ROOT}/caddy/cloudflare-ips.conf  ->  trusted_proxies static ...
#   3. Add ufw allow rules for 80/443 from those ranges.
#   4. Rebuild the TREDEVA-CF iptables chain and hook it into DOCKER-USER, so
#      published container ports 80/443 drop traffic from non-Cloudflare sources.
#      (ufw alone does NOT filter ports published by Docker; DOCKER-USER does.)
#   5. Reload Caddy if the stack is running.
#
# Usage:
#   refresh-cloudflare-ips.sh              full refresh (cron, weekly)
#   refresh-cloudflare-ips.sh --apply-only re-apply rules from the cached list,
#                                          no network access (used at boot)
#
# If you ever lock yourself out of the website, flush with:
#   iptables -D DOCKER-USER -j TREDEVA-CF-HOOK ; iptables -F TREDEVA-CF-HOOK
# SSH (22) is never touched by these rules.

set -euo pipefail

DEPLOY_ROOT="${DEPLOY_ROOT:-/opt/tredeva}"
CADDY_DIR="${DEPLOY_ROOT}/caddy"
CADDY_CONF="${CADDY_DIR}/cloudflare-ips.conf"
CACHE_V4="${CADDY_DIR}/cloudflare-ips-v4.txt"
CACHE_V6="${CADDY_DIR}/cloudflare-ips-v6.txt"
CF_V4_URL="https://www.cloudflare.com/ips-v4"
CF_V6_URL="https://www.cloudflare.com/ips-v6"
APPLY_ONLY=0
[[ "${1:-}" == "--apply-only" ]] && APPLY_ONLY=1

log() { printf '[cf-ips] %s\n' "$*"; }
die() { printf '[cf-ips][error] %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "run as root"

# Snapshot used only if the download fails and nothing is cached yet.
FALLBACK_V4="173.245.48.0/20
103.21.244.0/22
103.22.200.0/22
103.31.4.0/22
141.101.64.0/18
108.162.192.0/18
190.93.240.0/20
188.114.96.0/20
197.234.240.0/22
198.41.128.0/17
162.158.0.0/15
104.16.0.0/13
104.24.0.0/14
172.64.0.0/13
131.0.72.0/22"
FALLBACK_V6="2400:cb00::/32
2606:4700::/32
2803:f800::/32
2405:b500::/32
2405:8100::/32
2a06:98c0::/29
2c0f:f248::/32"

install -d -m 755 "$CADDY_DIR"

valid_v4() { grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$' <<<"$1"; }
valid_v6() { grep -Eq '^[0-9a-fA-F:]+/[0-9]{1,3}$' <<<"$1"; }

# fetch_list <url> <validator> <cache> <fallback>  -> prints the list
fetch_list() {
  local url="$1" validator="$2" cache="$3" fallback="$4" body line ok
  if [[ $APPLY_ONLY -eq 0 ]] && body="$(curl -fsS --max-time 20 --retry 3 "$url" 2>/dev/null)" && [[ -n "$body" ]]; then
    ok=1
    while IFS= read -r line; do
      [[ -z "$line" ]] && continue
      "$validator" "$line" || { ok=0; break; }
    done <<<"$body"
    if [[ $ok -eq 1 ]]; then
      printf '%s\n' "$body" >"$cache"
      printf '%s\n' "$body"
      return 0
    fi
    log "downloaded list from ${url} failed validation; ignoring it" >&2
  fi
  if [[ -s "$cache" ]]; then
    cat "$cache"
  else
    log "using embedded fallback list for ${url}" >&2
    printf '%s\n' "$fallback"
  fi
}

V4_LIST="$(fetch_list "$CF_V4_URL" valid_v4 "$CACHE_V4" "$FALLBACK_V4")"
V6_LIST="$(fetch_list "$CF_V6_URL" valid_v6 "$CACHE_V6" "$FALLBACK_V6")"
[[ -n "$V4_LIST" ]] || die "empty IPv4 list"

# -------------------------------------------------------------------- Caddy include
ALL_RANGES="$(printf '%s\n%s\n' "$V4_LIST" "$V6_LIST" | grep -v '^$' | tr '\n' ' ')"
NEW_CONF="trusted_proxies static ${ALL_RANGES% }"
CONF_CHANGED=1
if [[ -f "$CADDY_CONF" ]] && [[ "$(cat "$CADDY_CONF")" == "$NEW_CONF" ]]; then
  CONF_CHANGED=0
fi
if [[ $CONF_CHANGED -eq 1 ]]; then
  tmp="$(mktemp "${CADDY_DIR}/.cf.XXXXXX")"
  printf '%s\n' "$NEW_CONF" >"$tmp"
  chmod 644 "$tmp"
  mv "$tmp" "$CADDY_CONF"   # replace the file atomically
  log "wrote ${CADDY_CONF}"
fi

# ------------------------------------------------------------------------------ ufw
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q '^Status: active'; then
  log "ensuring ufw allow rules for 80/443 from Cloudflare"
  while IFS= read -r cidr; do
    [[ -z "$cidr" ]] && continue
    ufw allow from "$cidr" to any port 80,443 proto tcp comment 'cloudflare' >/dev/null
  done <<<"$(printf '%s\n%s\n' "$V4_LIST" "$V6_LIST")"
fi

# -------------------------------------------------------------- DOCKER-USER chain
if ! command -v iptables >/dev/null 2>&1; then
  log "iptables not found; skipping DOCKER-USER rules"
elif ! iptables -nL DOCKER-USER >/dev/null 2>&1; then
  log "DOCKER-USER chain not present (is Docker running?); skipping. It is re-applied at boot."
else
  # Interface that faces the internet: traffic arriving here for 80/443 must
  # come from Cloudflare. Container-originated traffic (egress to Razorpay,
  # Supabase, ...) arrives on bridge interfaces and is never matched.
  EXT_IF="${EXT_IF:-$(ip -4 route show default | awk '{for (i=1;i<NF;i++) if ($i=="dev") {print $(i+1); exit}}')}"
  [[ -n "$EXT_IF" ]] || die "cannot detect the external interface; set EXT_IF=ens3 (or similar)"

  HOOK=TREDEVA-CF-HOOK
  ALLOW=TREDEVA-CF-ALLOW
  iptables -N "$ALLOW" 2>/dev/null || iptables -F "$ALLOW"
  while IFS= read -r cidr; do
    [[ -z "$cidr" ]] && continue
    iptables -A "$ALLOW" -s "$cidr" -j RETURN
  done <<<"$V4_LIST"
  iptables -A "$ALLOW" -j DROP

  iptables -N "$HOOK" 2>/dev/null || iptables -F "$HOOK"
  # Packets of connections whose ORIGINAL (pre-DNAT) destination port is 80/443,
  # arriving from the internet-facing interface.
  iptables -A "$HOOK" -i "$EXT_IF" -p tcp -m conntrack --ctorigdstport 80  -j "$ALLOW"
  iptables -A "$HOOK" -i "$EXT_IF" -p tcp -m conntrack --ctorigdstport 443 -j "$ALLOW"
  iptables -A "$HOOK" -j RETURN

  # Insert the hook once, at the top of DOCKER-USER.
  if ! iptables -C DOCKER-USER -j "$HOOK" 2>/dev/null; then
    iptables -I DOCKER-USER 1 -j "$HOOK"
  fi
  log "DOCKER-USER: 80/443 on ${EXT_IF} now restricted to $(grep -c . <<<"$V4_LIST") Cloudflare IPv4 ranges"
fi

# ----------------------------------------------------------------------- Caddy reload
if [[ $CONF_CHANGED -eq 1 ]] && command -v docker >/dev/null 2>&1; then
  APP_DIR="${DEPLOY_ROOT}/app"
  if [[ -f "${APP_DIR}/docker-compose.yml" ]] && \
     (cd "$APP_DIR" && docker compose ps --status running --services 2>/dev/null | grep -qx caddy); then
    log "reloading Caddy"
    (cd "$APP_DIR" && docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile) \
      || log "Caddy reload failed (check 'docker compose logs caddy')"
  fi
fi
log "done"
