#!/usr/bin/env bash
# Sets up the Cloud Calling (VoiceDrive) gateway on a fresh Ubuntu 24.04 server, or updates one.
#
#   bash setup-server.sh            install, or finish an install that stopped (safe to run again)
#   bash setup-server.sh add-iptsp 203.0.113.5 [more IPs]   let the phone line company's servers reach SIP (5060)
#   bash setup-server.sh update     fetch the latest gateway code and restart
#   bash setup-server.sh status     containers, trunk registrations, firewall
#
# What it needs before it starts:
#   - this repository cloned to /opt/fullfilio-pbx/repo (the bootstrap in README.md does it)
#   - DNS: an A record for the gateway's name (pbx.fullfilio.com) pointing at this server, DNS only (no proxy)
# What it asks for (typed here, never stored anywhere but /opt/fullfilio-pbx/gateway.env, mode 600):
#   - the password set for the database role pbx_gateway (SQL editor)
#   - the gateway token from Super Admin → Cloud Calling → Gateway → New gateway token
set -euo pipefail

DOMAIN="${DOMAIN:-pbx.fullfilio.com}"
BASE=/opt/fullfilio-pbx
REPO_DIR="$BASE/repo"
GW_DIR="$REPO_DIR/commerce/pbx-gateway"
ENV_FILE="$BASE/gateway.env"
CERT_DIR="$BASE/certs"
PROJECT_REF="tcjdgiohmhjqppzwoztj"
API_URL="${VD_API_URL:-https://fullfilio.com/functions/v1/voicedrive}"
COTURN_GID=65534   # the coturn image runs as nobody:nogroup and must read the TLS key

say()  { printf '\n\033[1;34m== %s\033[0m\n' "$*"; }
ok()   { printf '\033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '\033[33m! %s\033[0m\n' "$*"; }
die()  { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "Run as root (sudo -i first)."
[ -d "$GW_DIR" ] || die "Gateway code not found at $GW_DIR. Run the bootstrap steps in README.md first."

compose() { (cd "$GW_DIR" && docker compose "$@"); }

private_ip() {
  case "$1" in 10.*|192.168.*|127.*|169.254.*|100.6[4-9].*|100.[7-9][0-9].*|100.1[01][0-9].*|100.12[0-7].*) return 0;; esac
  case "$1" in 172.1[6-9].*|172.2[0-9].*|172.3[01].*) return 0;; esac
  return 1
}
valid_ip() { [[ "$1" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; }

add_iptsp() {
  [ $# -gt 0 ] || die "Give the IP address(es) the phone line company sends calls from."
  for ip in "$@"; do
    valid_ip "${ip%/*}" || die "Not an IPv4 address: $ip"
    ufw allow proto udp from "$ip" to any port 5060 comment 'IPTSP SIP' >/dev/null
    ufw allow proto tcp from "$ip" to any port 5060 comment 'IPTSP SIP' >/dev/null
    ok "SIP (5060) open to $ip"
  done
}

status() {
  say "Containers"; compose ps
  say "Trunk registrations"; compose exec -T asterisk asterisk -rx "pjsip show registrations" || true
  say "Firewall"; ufw status numbered
}

# The code's commit goes into the settings file, so Super Admin's server health shows which version runs.
stamp_commit() {
  local c; c="$(git -C "$REPO_DIR" rev-parse --short=12 HEAD 2>/dev/null || true)"
  [ -n "$c" ] && [ -f "$ENV_FILE" ] || return 0
  sed -i '/^GATEWAY_COMMIT=/d' "$ENV_FILE"
  echo "GATEWAY_COMMIT=$c" >> "$ENV_FILE"
}

update() {
  say "Fetching the latest gateway code"
  local branch; branch="$(git -C "$REPO_DIR" rev-parse --abbrev-ref HEAD)"
  git -C "$REPO_DIR" fetch --depth 1 origin "$branch"
  git -C "$REPO_DIR" reset --hard FETCH_HEAD
  ok "Code at $(git -C "$REPO_DIR" rev-parse --short HEAD)"
  stamp_commit
  ln -sf "$ENV_FILE" "$GW_DIR/.env"
  compose up -d --build
  ok "Restarted"
}

case "${1:-install}" in
  add-iptsp) shift; add_iptsp "$@"; exit 0;;
  status) status; exit 0;;
  update) update; exit 0;;
  install) ;;
  *) die "Unknown command: $1 (install, add-iptsp, update, status)";;
esac

# ---------------------------------------------------------------- 1. Packages
say "1/7 Packages"
. /etc/os-release
[ "${ID:-}" = ubuntu ] || warn "This was written for Ubuntu 24.04; found ${PRETTY_NAME:-unknown}."
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q ca-certificates curl git openssl ufw certbot docker.io docker-compose-v2 \
  fail2ban python3-systemd unattended-upgrades >/dev/null
systemctl enable --now docker >/dev/null
# Block addresses that keep guessing the SSH password (read from the journal: minimal images have no auth.log).
printf '[sshd]\nenabled = true\nbackend = systemd\n' > /etc/fail2ban/jail.d/sshd.local
systemctl enable fail2ban >/dev/null 2>&1 || true
systemctl restart fail2ban >/dev/null 2>&1 || warn "fail2ban did not start; the gateway does not need it."
ok "Docker $(docker --version | awk '{print $3}' | tr -d ,), Compose, certbot, firewall, fail2ban"

# ---------------------------------------------------------------- 2. Swap (2 GB servers build images more safely)
say "2/7 Swap"
if [ -z "$(swapon --show --noheadings)" ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  ok "2 GB swap added"
else
  ok "Swap already on"
fi

# ---------------------------------------------------------------- 3. Public IP
say "3/7 Public IP"
EXTERNAL_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}')"
if [ -z "$EXTERNAL_IP" ] || private_ip "$EXTERNAL_IP"; then
  warn "The server's own address is private (${EXTERNAL_IP:-none}); calls need the public one."
  read -r -p "Type this server's public IPv4 address: " EXTERNAL_IP
  valid_ip "$EXTERNAL_IP" || die "Not an IPv4 address."
fi
ok "Public IP $EXTERNAL_IP"

# ---------------------------------------------------------------- 4. Firewall
say "4/7 Firewall"
SSH_PORT="$(ss -tlnpH 2>/dev/null | awk '/"sshd"/ {n=split($4,a,":"); print a[n]; exit}')"
SSH_PORT="${SSH_PORT:-22}"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow "$SSH_PORT/tcp" comment 'SSH' >/dev/null
ufw allow 80/tcp comment 'certificate renewal' >/dev/null
ufw allow 8089/tcp comment 'softphones (wss)' >/dev/null
ufw allow 10000:20000/udp comment 'call audio (RTP)' >/dev/null
ufw allow 3478 comment 'TURN' >/dev/null
ufw allow 5349/tcp comment 'TURN over TLS' >/dev/null
ufw allow 49160:49200/udp comment 'TURN relay' >/dev/null
if [ -n "${IPTSP_IPS:-}" ]; then add_iptsp ${IPTSP_IPS//,/ }; fi
ufw --force enable >/dev/null
ok "Firewall on (SSH stays open on port $SSH_PORT)"
ufw status | grep -q 5060 || warn "SIP (5060) is closed until you add the line company's IP: bash $0 add-iptsp <IP>"

# ---------------------------------------------------------------- 5. TLS certificate
say "5/7 Certificate for $DOMAIN"
DNS_IP="$(getent ahostsv4 "$DOMAIN" | awk '{print $1; exit}' || true)"
if [ "$DNS_IP" != "$EXTERNAL_IP" ]; then
  die "$DOMAIN points to '${DNS_IP:-nothing}', not $EXTERNAL_IP. In Cloudflare add: Type A, Name pbx, IPv4 $EXTERNAL_IP, Proxy status DNS only (grey cloud). Wait a minute and run this again."
fi
if [ ! -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
  certbot certonly --standalone -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email -q
fi
# Let's Encrypt keeps symlinks that break inside containers, so the gateway reads real copies, refreshed on renewal.
HOOK=/etc/letsencrypt/renewal-hooks/deploy/fullfilio-pbx.sh
cat > "$HOOK" <<EOF
#!/bin/sh
set -e
mkdir -p "$CERT_DIR"
cp -L "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" "$CERT_DIR/fullchain.pem"
cp -L "/etc/letsencrypt/live/$DOMAIN/privkey.pem" "$CERT_DIR/privkey.pem"
chown root:$COTURN_GID "$CERT_DIR/privkey.pem"
chmod 644 "$CERT_DIR/fullchain.pem"
chmod 640 "$CERT_DIR/privkey.pem"
chmod 755 "$CERT_DIR"
if [ -L "$GW_DIR/.env" ]; then (cd "$GW_DIR" && docker compose restart proxy coturn >/dev/null 2>&1) || true; fi
EOF
chmod 755 "$HOOK"
"$HOOK"
ok "Certificate ready; renews by itself"

# ---------------------------------------------------------------- 6. Settings (.env)
say "6/7 Settings"
get() { [ -f "$ENV_FILE" ] && sed -n "s/^$1=//p" "$ENV_FILE" | head -n1 || true; }
ARI_PASSWORD="$(get ARI_PASSWORD)"; [ -n "$ARI_PASSWORD" ] || ARI_PASSWORD="$(openssl rand -hex 24)"
TURN_SECRET="$(get TURN_SECRET)";   [ -n "$TURN_SECRET" ] || TURN_SECRET="$(openssl rand -hex 24)"
DB_HOST="$(get DB_HOST)"
DB_PASSWORD="$(get DB_PASSWORD)"
VD_GATEWAY_TOKEN="$(get VD_GATEWAY_TOKEN)"

if [ -z "$DB_HOST" ]; then
  echo "Database host: Supabase → Connect → Session pooler → host (looks like aws-0-<region>.pooler.supabase.com)."
  read -r -p "Database host [aws-0-ap-southeast-1.pooler.supabase.com]: " DB_HOST
  DB_HOST="${DB_HOST:-aws-0-ap-southeast-1.pooler.supabase.com}"
fi
if [ -z "$DB_PASSWORD" ]; then
  read -r -s -p "Password you set for the database role pbx_gateway (hidden): " DB_PASSWORD; echo
  [ -n "$DB_PASSWORD" ] || die "The database password is needed."
fi
if [ -z "$VD_GATEWAY_TOKEN" ]; then
  read -r -s -p "Gateway token from Super Admin (hidden): " VD_GATEWAY_TOKEN; echo
  [ -n "$VD_GATEWAY_TOKEN" ] || die "The gateway token is needed."
fi

umask 077
cat > "$ENV_FILE" <<EOF
# Written by setup-server.sh. Secrets: keep this file on the server only.
EXTERNAL_IP=$EXTERNAL_IP
LOCAL_NET=10.0.0.0/8
ARI_PASSWORD=$ARI_PASSWORD
DB_HOST=$DB_HOST
DB_PORT=5432
DB_NAME=postgres
DB_USER=pbx_gateway.$PROJECT_REF
DB_PASSWORD=$DB_PASSWORD
DB_SSLMODE=require
VD_API_URL=$API_URL
VD_GATEWAY_TOKEN=$VD_GATEWAY_TOKEN
TLS_DIR=$CERT_DIR
TURN_REALM=$DOMAIN
TURN_SECRET=$TURN_SECRET
RTP_START=10000
RTP_END=20000
SIP_PORT=5060
STUN_ADDR=
EOF
chmod 600 "$ENV_FILE"
umask 022
ln -sf "$ENV_FILE" "$GW_DIR/.env"
ok "Settings saved in $ENV_FILE (only root can read it)"

# ---------------------------------------------------------------- 7. Start
say "7/7 Starting the gateway (the first build takes a few minutes)"
stamp_commit
compose up -d --build
sleep 15
compose ps
compose logs --tail 20 controller || true

say "Done. Put these in Super Admin → Cloud Calling → Gateway:"
cat <<EOF
  SIP domain:      $DOMAIN
  WebSocket:       wss://$DOMAIN:8089/ws
  TURN addresses:  turn:$DOMAIN:3478   turns:$DOMAIN:5349
  TURN secret:     $TURN_SECRET

Then:
  - Open SIP to the phone line company:  bash $0 add-iptsp <their SIP server IP>
  - Check everything:                    bash $0 status
EOF
