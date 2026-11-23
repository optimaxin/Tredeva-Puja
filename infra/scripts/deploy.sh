#!/usr/bin/env bash
# Tredeva Puja - deploy a tagged set of images on this VM, roll back on failure.
#
# Runs ON the VM, normally from CI over SSH:
#   printf %s "$GHCR_TOKEN" | /opt/tredeva/app/scripts/deploy.sh \
#       --tag <git-sha> [--web-tag <tag>] --ghcr-user <user> --ghcr-token-stdin
#
# Steps: lock -> (login) -> validate compose -> pull -> up -d --wait -> record.
# If pull succeeds but the stack does not become healthy, the previous
# successful tag is restored. If pull fails nothing has changed yet, so there is
# nothing to roll back.
#
# Options:
#   --tag TAG            image tag for api/worker (and web unless --web-tag)   [required]
#   --web-tag TAG        separate web image tag (production uses <sha>-production)
#   --ghcr-user USER     log in to ghcr.io before pulling
#   --ghcr-token-stdin   read the registry token from stdin
#   --timeout SECONDS    health wait per attempt (default 240)
#   --rollback           skip the deploy, go back to the deploy before the current one
#   -h, --help
#
# State (in ${DEPLOY_ROOT}/state): current.env = last successful deploy,
# previous.env = the one before it (target of --rollback), caddyfile.sha256

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
DEPLOY_ROOT="${DEPLOY_ROOT:-/opt/tredeva}"
STATE_DIR="${DEPLOY_ROOT}/state"
LOCK_FILE="${STATE_DIR}/deploy.lock"

TAG=""
WEB_TAG=""
GHCR_USER=""
TOKEN_STDIN=0
TIMEOUT=240
ROLLBACK_ONLY=0

log()  { printf '[deploy %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
die()  { printf '[deploy][error] %s\n' "$*" >&2; exit 1; }

usage() { sed -n '2,/^set -euo/p' "${BASH_SOURCE[0]}" | sed '$d;s/^# \{0,1\}//'; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tag)               TAG="${2:?--tag needs a value}"; shift 2 ;;
    --web-tag)           WEB_TAG="${2:?--web-tag needs a value}"; shift 2 ;;
    --ghcr-user)         GHCR_USER="${2:?--ghcr-user needs a value}"; shift 2 ;;
    --ghcr-token-stdin)  TOKEN_STDIN=1; shift ;;
    --timeout)           TIMEOUT="${2:?--timeout needs a value}"; shift 2 ;;
    --rollback)          ROLLBACK_ONLY=1; shift ;;
    -h|--help)           usage; exit 0 ;;
    *)                   die "unknown option: $1 (see --help)" ;;
  esac
done

[[ $ROLLBACK_ONLY -eq 1 || -n "$TAG" ]] || die "--tag is required"
if [[ -n "$TAG" && ! "$TAG" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$ ]]; then
  die "invalid image tag: ${TAG}"
fi
if [[ -n "$WEB_TAG" && ! "$WEB_TAG" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$ ]]; then
  die "invalid web image tag: ${WEB_TAG}"
fi

command -v docker >/dev/null || die "docker not installed"
docker compose version >/dev/null 2>&1 || die "docker compose plugin not installed"
[[ -f "${APP_DIR}/docker-compose.yml" ]] || die "missing ${APP_DIR}/docker-compose.yml"
[[ -f "${APP_DIR}/.env" ]] || die "missing ${APP_DIR}/.env (copy infra/.env.example and fill it in)"
PLACEHOLDERS="$(grep -E '^[A-Za-z_][A-Za-z0-9_]*=.*CHANGE_ME' "${APP_DIR}/.env" | grep -vE '^IMAGE_TAG=' | cut -d= -f1 || true)"
if [[ -n "$PLACEHOLDERS" ]]; then
  die ".env still has CHANGE_ME placeholders for: $(tr '\n' ' ' <<<"$PLACEHOLDERS")"
fi
[[ -f "${DEPLOY_ROOT}/certs/origin.pem" && -f "${DEPLOY_ROOT}/certs/origin.key" ]] \
  || die "missing Cloudflare origin certificate in ${DEPLOY_ROOT}/certs (origin.pem, origin.key)"
[[ -f "${DEPLOY_ROOT}/caddy/cloudflare-ips.conf" ]] \
  || die "missing ${DEPLOY_ROOT}/caddy/cloudflare-ips.conf (run bootstrap-vm.sh or refresh-cloudflare-ips.sh)"

mkdir -p "$STATE_DIR"
exec 9>"$LOCK_FILE"
flock -n 9 || die "another deploy is running"

cd "$APP_DIR"

compose() { docker compose "$@"; }

# Compose services that are part of this deploy (honours COMPOSE_PROFILES from .env).
bring_up() {
  # $1 = image tag, $2 = web image tag (may be empty)
  IMAGE_TAG="$1" WEB_IMAGE_TAG="${2:-}" compose up -d --remove-orphans --wait --wait-timeout "$TIMEOUT"
}

show_diagnostics() {
  log "---- docker compose ps ----"
  compose ps -a || true
  log "---- recent logs (api, web, caddy, redis) ----"
  compose logs --no-color --tail 40 api web caddy redis 2>/dev/null || true
}

load_state_var() { # file key
  [[ -f "$1" ]] || return 0
  { grep -E "^$2=" "$1" || true; } | head -n1 | cut -d= -f2-
}

# do_rollback <state-file>: redeploy the tags recorded in that file.
do_rollback() {
  local prev_tag prev_web
  prev_tag="$(load_state_var "$1" IMAGE_TAG)"
  prev_web="$(load_state_var "$1" WEB_IMAGE_TAG)"
  if [[ -z "$prev_tag" ]]; then
    log "no previous successful deploy recorded; cannot roll back (first deploy?)"
    return 1
  fi
  log "ROLLING BACK to api=${prev_tag} web=${prev_web:-$prev_tag}"
  if bring_up "$prev_tag" "$prev_web"; then
    log "rollback succeeded"
    return 0
  fi
  log "ROLLBACK FAILED - manual intervention required"
  show_diagnostics
  return 1
}

if [[ $ROLLBACK_ONLY -eq 1 ]]; then
  # Manual rollback: go back to the deploy BEFORE the current one.
  do_rollback "${STATE_DIR}/previous.env" || exit 1
  cp "${STATE_DIR}/previous.env" "${STATE_DIR}/current.env"
  exit 0
fi

# --------------------------------------------------------------- registry login
if [[ -n "$GHCR_USER" ]]; then
  [[ $TOKEN_STDIN -eq 1 ]] || die "--ghcr-user needs --ghcr-token-stdin"
  log "logging in to ghcr.io as ${GHCR_USER}"
  docker login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null
fi

# ------------------------------------------------------------------ validate
export IMAGE_TAG="$TAG"
if [[ -n "$WEB_TAG" ]]; then
  export WEB_IMAGE_TAG="$WEB_TAG"
else
  # Fall back to the compose default (same tag as the api image).
  unset WEB_IMAGE_TAG
fi
log "validating compose config (api=${TAG} web=${WEB_TAG:-$TAG})"
compose config -q

# ---------------------------------------------------------------------- pull
log "pulling images"
if ! compose pull --quiet; then
  die "image pull failed; nothing was changed on the host"
fi

# -------------------------------------------------------------------- deploy
CADDY_SUM_NEW="$(sha256sum "${APP_DIR}/Caddyfile" | cut -d' ' -f1)"
CADDY_SUM_OLD="$(cat "${STATE_DIR}/caddyfile.sha256" 2>/dev/null || true)"

log "starting stack"
if bring_up "$TAG" "$WEB_TAG"; then
  # The Caddyfile is bind-mounted as a single file; an updated file has a new
  # inode on the host, so recreate Caddy to pick it up.
  if [[ "$CADDY_SUM_NEW" != "$CADDY_SUM_OLD" ]]; then
    log "Caddyfile changed; recreating caddy"
    if ! compose up -d --force-recreate --no-deps --wait --wait-timeout 60 caddy; then
      log "caddy failed to start with the new Caddyfile"
      show_diagnostics
      do_rollback "${STATE_DIR}/current.env" || true
      exit 1
    fi
    printf '%s\n' "$CADDY_SUM_NEW" >"${STATE_DIR}/caddyfile.sha256"
  fi

  # Record success. current -> previous only when the tag actually changed.
  if [[ -f "${STATE_DIR}/current.env" ]] && [[ "$(load_state_var "${STATE_DIR}/current.env" IMAGE_TAG)" != "$TAG" ]]; then
    cp "${STATE_DIR}/current.env" "${STATE_DIR}/previous.env"
  fi
  {
    printf 'IMAGE_TAG=%s\n' "$TAG"
    printf 'WEB_IMAGE_TAG=%s\n' "$WEB_TAG"
    printf 'DEPLOYED_AT=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } >"${STATE_DIR}/current.env"

  compose ps
  # Drop dangling layers from replaced images; keep tagged images so a rollback is instant.
  docker image prune -f --filter "until=168h" >/dev/null 2>&1 || true
  log "deploy OK: api=${TAG} web=${WEB_TAG:-$TAG}"
  exit 0
fi

log "deploy FAILED: the stack did not become healthy within ${TIMEOUT}s"
show_diagnostics
if do_rollback "${STATE_DIR}/current.env"; then
  die "deploy of ${TAG} failed; rolled back to the previous tag"
fi
die "deploy of ${TAG} failed and no rollback was possible"
