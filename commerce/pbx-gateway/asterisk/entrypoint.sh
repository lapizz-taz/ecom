#!/bin/sh
# Renders the config templates from environment variables, then starts Asterisk.
set -eu

need() { eval "v=\${$1:-}"; [ -n "$v" ] || { echo "VoiceDrive gateway: $1 is required" >&2; exit 1; }; }
need ARI_PASSWORD
# ARI controls every business's calls. Refuse the example password or a short one (security audit run 7, finding 5).
case "$ARI_PASSWORD" in change-me*) echo "VoiceDrive gateway: ARI_PASSWORD is still the example value; set a long random one" >&2; exit 1;; esac
[ "${#ARI_PASSWORD}" -ge 24 ] || { echo "VoiceDrive gateway: ARI_PASSWORD must be at least 24 characters" >&2; exit 1; }
need DB_HOST
need DB_NAME
need DB_USER
need DB_PASSWORD
need EXTERNAL_IP

export DB_PORT="${DB_PORT:-5432}"
export DB_SSLMODE="${DB_SSLMODE:-require}"
export LOCAL_NET="${LOCAL_NET:-10.0.0.0/8}"
export RTP_START="${RTP_START:-10000}"
export RTP_END="${RTP_END:-20000}"
export SIP_PORT="${SIP_PORT:-5060}"
export HTTP_PORT="${HTTP_PORT:-8088}"
export HTTP_BIND="${HTTP_BIND:-127.0.0.1}"
export HTTPS_PORT="${HTTPS_PORT:-8089}"
export STUN_ADDR="${STUN_ADDR:-}"

# Asterisk's web server carries ARI on every port it listens on, so it listens only on 127.0.0.1 and never
# speaks TLS itself. Browsers reach the SIP WebSocket through the "proxy" container (TLS on HTTPS_PORT), which
# forwards /ws only. WS_PROTOCOL is wss behind that proxy (docker-compose.yml), ws for local tests.
case "$HTTP_BIND" in
  127.0.0.1|::1|localhost) ;;
  *) echo "VoiceDrive gateway: HTTP_BIND must stay on 127.0.0.1 (ARI would be reachable from outside)" >&2; exit 1;;
esac
export WS_PROTOCOL="${WS_PROTOCOL:-ws}" TLS_ENABLE=no TLS_CERT=/dev/null TLS_KEY=/dev/null

# libpq (res_config_pgsql) reads the TLS mode from the environment.
export PGSSLMODE="$DB_SSLMODE"
# Asterisk drops to the asterisk user but keeps root's HOME, and with TLS on libpq looks for a client certificate
# in $HOME/.postgresql: "Permission denied" on /root ends the connection before the handshake (found on the live
# gateway, 26 Dec 2026; the local test used no TLS). The gateway signs in with a password, so no client certificate.
export HOME=/var/lib/asterisk PGSSLCERTMODE=disable

# Only our variables are substituted; dialplan ${EXTEN} etc. stay as written.
VARS='$HTTP_BIND $ARI_PASSWORD $DB_HOST $DB_PORT $DB_NAME $DB_USER $DB_PASSWORD $EXTERNAL_IP $LOCAL_NET $RTP_START $RTP_END $SIP_PORT $HTTP_PORT $HTTPS_PORT $STUN_ADDR $WS_PROTOCOL $TLS_ENABLE $TLS_CERT $TLS_KEY'
for f in /opt/voicedrive/conf/*.conf; do
  envsubst "$VARS" < "$f" > "/etc/asterisk/$(basename "$f")"
done
# Trunks are written here by the controller; start empty.
[ -f /etc/asterisk/vd/trunks.conf ] || : > /etc/asterisk/vd/trunks.conf
# Without a STUN server Asterisk must not try one (each try delays a call by seconds).
[ -n "$STUN_ADDR" ] || sed -i '/^stunaddr/d' /etc/asterisk/rtp.conf
chown -R asterisk:asterisk /etc/asterisk /var/lib/asterisk /var/spool/asterisk /var/log/asterisk 2>/dev/null || true
# Shared with the controller (same uid): tunes it saves, recordings it uploads and deletes.
mkdir -p /var/lib/voicedrive/sounds /var/spool/asterisk/recording
chown asterisk:asterisk /var/lib/voicedrive/sounds /var/spool/asterisk/recording 2>/dev/null || true
chmod 2775 /var/lib/voicedrive/sounds /var/spool/asterisk/recording 2>/dev/null || true
chmod 640 /etc/asterisk/res_pgsql.conf /etc/asterisk/ari.conf

# Server health (Super Admin → Cloud Calling → Server): ARI cannot tell whether Asterisk reaches the database or
# whether each phone line is registered, so every 30 seconds the CLI's answers go to two files the controller reads
# (same uid). The controller sends only their meaning: connected or not, Registered or not; never the database
# address or user name. A file older than 3 minutes tells Super Admin this loop stopped.
HEALTH_DIR=/var/lib/voicedrive/health
mkdir -p "$HEALTH_DIR"
chown asterisk:asterisk "$HEALTH_DIR" 2>/dev/null || true
chmod 750 "$HEALTH_DIR"
(
  umask 027
  sleep 20
  while :; do
    for item in "pgsql:realtime show pgsql status" "registrations:pjsip show registrations"; do
      name="${item%%:*}"
      if timeout 10 asterisk -rx "${item#*:}" > "$HEALTH_DIR/$name.tmp" 2>/dev/null; then
        chown asterisk:asterisk "$HEALTH_DIR/$name.tmp" 2>/dev/null || true
        mv -f "$HEALTH_DIR/$name.tmp" "$HEALTH_DIR/$name.txt"
      fi
    done
    sleep 30
  done
) &

exec "$@"
