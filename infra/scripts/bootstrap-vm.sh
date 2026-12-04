#!/usr/bin/env bash
# Tredeva Puja - VM bootstrap for a fresh Ubuntu 24.04 (aarch64) Oracle Cloud VM.
#
# Run as root. Safe to re-run: every step checks state before changing it.
#
#   sudo DEPLOY_SSH_PUBKEY="ssh-ed25519 AAAA... you@laptop" ./bootstrap-vm.sh
#
# Optional environment:
#   DEPLOY_USER         user that CI/humans deploy as            (default: deploy)
#   DEPLOY_SSH_PUBKEY   public key to authorise for DEPLOY_USER
#   DEPLOY_SSH_PUBKEY_FILE  file containing authorised public key(s)
#                       If neither is given, keys are copied from the cloud
#                       image's default user (ubuntu) or from root.
#   DEPLOY_ROOT         base directory                           (default: /opt/tredeva)
#   SWAP_SIZE           swap file size                           (default: 4G)
#   SSH_PORT            sshd port (must match the OCI security list) (default: 22)
#   SKIP_CF_FIREWALL=1  skip the Cloudflare-only 80/443 firewall step
#
# This script will not disable SSH password login or root login unless it has
# first confirmed that DEPLOY_USER has at least one authorised key.

set -euo pipefail

DEPLOY_USER="${DEPLOY_USER:-deploy}"
DEPLOY_ROOT="${DEPLOY_ROOT:-/opt/tredeva}"
SWAP_SIZE="${SWAP_SIZE:-4G}"
SSH_PORT="${SSH_PORT:-22}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

log()  { printf '\033[1;34m[bootstrap]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[bootstrap][warn]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[bootstrap][error]\033[0m %s\n' "$*" >&2; exit 1; }

# Write $2 to file $1 only when content differs. Returns 0 if changed, 1 if not.
write_if_changed() {
  local path="$1" content="$2"
  if [[ -f "$path" ]] && [[ "$(cat "$path")" == "$content" ]]; then
    return 1
  fi
  printf '%s\n' "$content" >"$path"
  return 0
}

[[ $EUID -eq 0 ]] || die "run as root (sudo -E ./bootstrap-vm.sh)"
[[ -r /etc/os-release ]] || die "cannot read /etc/os-release"
# shellcheck disable=SC1091
. /etc/os-release
[[ "${ID:-}" == "ubuntu" ]] || die "this script supports Ubuntu only (found ${ID:-unknown})"
if [[ "${VERSION_ID:-}" != "24.04" ]]; then
  warn "tested on Ubuntu 24.04, found ${VERSION_ID:-unknown}; continuing"
fi
ARCH="$(dpkg --print-architecture)"
if [[ "$ARCH" != "arm64" ]]; then
  warn "expected arm64, found ${ARCH}; continuing (Docker repo uses the detected arch)"
fi

export DEBIAN_FRONTEND=noninteractive

# ---------------------------------------------------------------- base packages
log "Installing base packages"
apt-get update -y
apt-get install -y --no-install-recommends \
  ca-certificates curl gnupg lsb-release ufw fail2ban unattended-upgrades \
  apt-listchanges cron jq rsync htop vim-tiny tzdata

# --------------------------------------------------------------------- timezone
log "Setting timezone to UTC"
if [[ "$(timedatectl show -p Timezone --value 2>/dev/null || echo unknown)" != "UTC" ]]; then
  timedatectl set-timezone UTC
fi

# ------------------------------------------------------------------ deploy user
log "Ensuring user '${DEPLOY_USER}'"
if ! id -u "$DEPLOY_USER" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "Tredeva deploy" "$DEPLOY_USER"
fi
# Locked password: key-only login.
passwd -l "$DEPLOY_USER" >/dev/null 2>&1 || true

DEPLOY_HOME="$(getent passwd "$DEPLOY_USER" | cut -d: -f6)"
install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "${DEPLOY_HOME}/.ssh"
AUTH_KEYS="${DEPLOY_HOME}/.ssh/authorized_keys"
touch "$AUTH_KEYS"
chown "$DEPLOY_USER:$DEPLOY_USER" "$AUTH_KEYS"
chmod 600 "$AUTH_KEYS"

add_keys_from() {
  local src="$1"
  [[ -s "$src" ]] || return 0
  while IFS= read -r line; do
    [[ -z "$line" || "$line" == \#* ]] && continue
    if ! grep -qxF "$line" "$AUTH_KEYS"; then
      printf '%s\n' "$line" >>"$AUTH_KEYS"
    fi
  done <"$src"
}

if [[ -n "${DEPLOY_SSH_PUBKEY:-}" ]]; then
  if ! grep -qxF "$DEPLOY_SSH_PUBKEY" "$AUTH_KEYS"; then
    printf '%s\n' "$DEPLOY_SSH_PUBKEY" >>"$AUTH_KEYS"
    log "Added DEPLOY_SSH_PUBKEY to ${AUTH_KEYS}"
  fi
fi
if [[ -n "${DEPLOY_SSH_PUBKEY_FILE:-}" ]]; then
  [[ -r "$DEPLOY_SSH_PUBKEY_FILE" ]] || die "cannot read DEPLOY_SSH_PUBKEY_FILE=${DEPLOY_SSH_PUBKEY_FILE}"
  add_keys_from "$DEPLOY_SSH_PUBKEY_FILE"
fi
if [[ ! -s "$AUTH_KEYS" ]]; then
  # Fall back to the keys that already let you in (OCI: ubuntu user).
  for src in /home/ubuntu/.ssh/authorized_keys /root/.ssh/authorized_keys; do
    if [[ -s "$src" ]]; then
      log "No key supplied; copying keys from ${src}"
      add_keys_from "$src"
      break
    fi
  done
fi
if [[ ! -s "$AUTH_KEYS" ]]; then
  die "no SSH key available for ${DEPLOY_USER}. Re-run with DEPLOY_SSH_PUBKEY='ssh-ed25519 ...'. Refusing to continue: SSH hardening would lock you out."
fi
chown "$DEPLOY_USER:$DEPLOY_USER" "$AUTH_KEYS"

# ------------------------------------------------------------------ SSH hardening
log "Hardening sshd (keys only, no root login)"
# sshd uses the FIRST value it sees per keyword and reads sshd_config.d/*.conf
# in lexical order, so this file must sort before cloud-init's 50-cloud-init.conf.
install -d -m 755 /etc/ssh/sshd_config.d
SSHD_CONF=$(cat <<EOF
# Managed by tredeva bootstrap-vm.sh
Port ${SSH_PORT}
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
ChallengeResponseAuthentication no
PubkeyAuthentication yes
PermitEmptyPasswords no
X11Forwarding no
MaxAuthTries 3
LoginGraceTime 30
ClientAliveInterval 300
ClientAliveCountMax 2
EOF
)
if write_if_changed /etc/ssh/sshd_config.d/00-tredeva.conf "$SSHD_CONF"; then
  chmod 644 /etc/ssh/sshd_config.d/00-tredeva.conf
  sshd -t || { rm -f /etc/ssh/sshd_config.d/00-tredeva.conf; die "sshd config test failed; hardening reverted"; }
  # Ubuntu 24.04 starts sshd via ssh.socket; restarting both applies Port changes.
  if systemctl is-active --quiet ssh.socket 2>/dev/null; then
    systemctl daemon-reload
    systemctl restart ssh.socket
  fi
  systemctl restart ssh
  log "sshd reloaded. KEEP your current session open and test a new login as ${DEPLOY_USER} before closing it."
fi

# ---------------------------------------------------------------------- firewall
log "Configuring ufw"
ufw --force default deny incoming >/dev/null
ufw --force default allow outgoing >/dev/null
# Docker manages container forwarding itself; ufw's default FORWARD DROP would
# break container networking whenever ufw is reloaded after Docker started.
ufw --force default allow routed >/dev/null
# `limit` = allow + rate-limit repeated connection attempts.
ufw limit "${SSH_PORT}/tcp" comment 'ssh' >/dev/null
# Oracle's Ubuntu images ship iptables-persistent rules that REJECT everything
# except SSH. ufw manages the firewall from here on, so remove the old ruleset
# loader (the live rules are replaced when ufw is enabled below).
if dpkg -s netfilter-persistent >/dev/null 2>&1 || dpkg -s iptables-persistent >/dev/null 2>&1; then
  log "Removing Oracle default iptables-persistent ruleset in favour of ufw"
  apt-get purge -y netfilter-persistent iptables-persistent >/dev/null 2>&1 || true
fi
ufw --force enable >/dev/null
ufw status verbose | sed 's/^/    /'

# ---------------------------------------------------------------------- fail2ban
log "Configuring fail2ban"
F2B_CONF=$(cat <<EOF
# Managed by tredeva bootstrap-vm.sh
[DEFAULT]
bantime  = 1h
findtime = 10m
maxretry = 5
backend  = systemd

[sshd]
enabled = true
port    = ${SSH_PORT}
mode    = aggressive
EOF
)
if write_if_changed /etc/fail2ban/jail.d/tredeva.local "$F2B_CONF"; then
  systemctl restart fail2ban
fi
systemctl enable --now fail2ban >/dev/null 2>&1

# ------------------------------------------------------------ unattended-upgrades
log "Enabling unattended security upgrades"
AUTO_UPG=$(cat <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
)
write_if_changed /etc/apt/apt.conf.d/20auto-upgrades "$AUTO_UPG" || true
# Do not reboot automatically (that would bounce the single VM unannounced).
# Check /var/run/reboot-required during maintenance windows.
UU_LOCAL=$(cat <<'EOF'
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
EOF
)
write_if_changed /etc/apt/apt.conf.d/52tredeva-unattended "$UU_LOCAL" || true
systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true

# ------------------------------------------------------------------------- Docker
log "Installing Docker Engine + compose plugin (${ARCH})"
install -m 0755 -d /etc/apt/keyrings
if [[ ! -s /etc/apt/keyrings/docker.asc ]]; then
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
fi
DOCKER_LIST="deb [arch=${ARCH} signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable"
if write_if_changed /etc/apt/sources.list.d/docker.list "$DOCKER_LIST"; then
  apt-get update -y
fi
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

install -d -m 755 /etc/docker
DOCKER_JSON=$(cat <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" },
  "live-restore": true,
  "default-ulimits": { "nofile": { "Name": "nofile", "Hard": 1048576, "Soft": 1048576 } }
}
EOF
)
DOCKER_CHANGED=0
if write_if_changed /etc/docker/daemon.json "$DOCKER_JSON"; then
  DOCKER_CHANGED=1
fi
systemctl enable docker >/dev/null 2>&1
if [[ $DOCKER_CHANGED -eq 1 ]]; then
  systemctl restart docker
else
  systemctl start docker
fi
usermod -aG docker "$DEPLOY_USER"
docker --version
docker compose version

# -------------------------------------------------------------------------- swap
log "Ensuring ${SWAP_SIZE} swap file"
if ! swapon --show=NAME --noheadings | grep -qx '/swapfile'; then
  if [[ ! -f /swapfile ]]; then
    fallocate -l "$SWAP_SIZE" /swapfile || dd if=/dev/zero of=/swapfile bs=1M count="$(( $(numfmt --from=iec "$SWAP_SIZE") / 1048576 ))" status=none
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  chmod 600 /swapfile
  swapon /swapfile
fi
if ! grep -qE '^/swapfile[[:space:]]' /etc/fstab; then
  printf '/swapfile none swap sw 0 0\n' >>/etc/fstab
fi

# ------------------------------------------------------------- sysctl + ulimits
log "Applying sysctl and file-limit tuning"
SYSCTL_CONF=$(cat <<'EOF'
# Managed by tredeva bootstrap-vm.sh
# Many concurrent sockets (HTTP keep-alive, Socket.IO).
net.core.somaxconn = 4096
net.ipv4.tcp_max_syn_backlog = 8192
net.core.netdev_max_backlog = 16384
net.ipv4.ip_local_port_range = 1024 65535
net.ipv4.tcp_tw_reuse = 1
net.ipv4.tcp_fin_timeout = 15
net.ipv4.tcp_syncookies = 1
net.ipv4.tcp_keepalive_time = 300
net.ipv4.tcp_keepalive_intvl = 30
net.ipv4.tcp_keepalive_probes = 5
fs.file-max = 2097152
fs.nr_open = 2097152
# Redis: allow fork() for AOF rewrite under memory pressure.
vm.overcommit_memory = 1
vm.swappiness = 10
# conntrack table (module may not be loaded yet; leading '-' ignores errors).
-net.netfilter.nf_conntrack_max = 262144
EOF
)
write_if_changed /etc/sysctl.d/99-tredeva.conf "$SYSCTL_CONF" || true
sysctl --system >/dev/null

LIMITS_CONF=$(cat <<'EOF'
# Managed by tredeva bootstrap-vm.sh
*    soft nofile 1048576
*    hard nofile 1048576
root soft nofile 1048576
root hard nofile 1048576
EOF
)
write_if_changed /etc/security/limits.d/99-tredeva.conf "$LIMITS_CONF" || true

# --------------------------------------------------------------- directory layout
log "Creating ${DEPLOY_ROOT} layout"
install -d -m 755 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$DEPLOY_ROOT"
for d in app state backups logs; do
  install -d -m 750 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "${DEPLOY_ROOT}/${d}"
done
# Origin certificate lives here (origin.pem / origin.key). Not in git.
install -d -m 750 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "${DEPLOY_ROOT}/certs"
# Generated Caddy include (Cloudflare ranges).
install -d -m 755 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "${DEPLOY_ROOT}/caddy"

# -------------------------------------------- Cloudflare-only 80/443 + auto refresh
REFRESH_SRC="${SCRIPT_DIR}/refresh-cloudflare-ips.sh"
REFRESH_DST="/usr/local/sbin/tredeva-refresh-cloudflare-ips"
if [[ "${SKIP_CF_FIREWALL:-0}" == "1" ]]; then
  warn "SKIP_CF_FIREWALL=1: 80/443 are NOT restricted to Cloudflare and not opened in ufw"
elif [[ -f "$REFRESH_SRC" ]]; then
  log "Installing Cloudflare IP refresh (firewall + Caddy trusted proxies)"
  install -m 755 "$REFRESH_SRC" "$REFRESH_DST"

  UNIT=$(cat <<EOF
[Unit]
Description=Tredeva: restrict 80/443 to Cloudflare (DOCKER-USER chain)
After=docker.service network-online.target
Requires=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
Environment=DEPLOY_ROOT=${DEPLOY_ROOT}
ExecStart=${REFRESH_DST} --apply-only

[Install]
WantedBy=multi-user.target
EOF
  )
  if write_if_changed /etc/systemd/system/tredeva-firewall.service "$UNIT"; then
    systemctl daemon-reload
  fi
  systemctl enable tredeva-firewall.service >/dev/null 2>&1

  CRON=$(cat <<EOF
# Managed by tredeva bootstrap-vm.sh - refresh Cloudflare ranges weekly.
17 4 * * 1 root DEPLOY_ROOT=${DEPLOY_ROOT} ${REFRESH_DST} >>${DEPLOY_ROOT}/logs/cloudflare-ips.log 2>&1
EOF
  )
  write_if_changed /etc/cron.d/tredeva-cloudflare-ips "$CRON" || true
  chmod 644 /etc/cron.d/tredeva-cloudflare-ips

  # First run: fetch ranges, write the Caddy include, apply ufw + DOCKER-USER rules.
  DEPLOY_ROOT="$DEPLOY_ROOT" "$REFRESH_DST" || warn "Cloudflare refresh failed; re-run ${REFRESH_DST} later"
else
  warn "${REFRESH_SRC} not found; run bootstrap from a full checkout of infra/scripts"
fi

log "Done."
cat <<EOF

Next steps (manual):
  1. In a NEW terminal verify:  ssh ${DEPLOY_USER}@<vm-ip>   (then close the old session)
  2. Put the Cloudflare Origin cert at ${DEPLOY_ROOT}/certs/origin.pem and origin.key (chmod 600).
  3. Copy infra/.env.example to ${DEPLOY_ROOT}/app/.env, fill in values, chmod 600.
  4. Confirm the OCI VCN security list allows ingress TCP 22, 80, 443.
  5. Trigger the GitHub deploy workflow.
  Backups: see docs/runbooks/db-restore.md (nightly job runs from GitHub Actions: .github/workflows/backup.yml).
EOF
if [[ -f /var/run/reboot-required ]]; then
  warn "A reboot is pending (kernel update). Reboot during a quiet moment."
fi
