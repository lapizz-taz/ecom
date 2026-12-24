#!/usr/bin/env bash
# Runs the whole VoiceDrive gateway on one machine and tests every call path (local only, never production):
# a fresh local database, PostgREST, the voicedrive function (local-api.ts), the gateway's Asterisk and
# controller, the fake IPTSP, and a real Chromium softphone (e2e-local.mjs).
#
#   pbx-gateway/test/run-local.sh            start everything, then run the end-to-end test
#   pbx-gateway/test/run-local.sh start      start everything only
#   pbx-gateway/test/run-local.sh test       run the end-to-end test against what is running
#   pbx-gateway/test/run-local.sh stop       stop everything
#
# Needs: Docker (with the daemon running), a local Postgres you can reach as postgres (PGADMIN_URL,
# default postgres://postgres:postgres@localhost:5432/postgres), Node 22.18+, psql, and Playwright's Chromium.
# Work files (random local passwords, logs, bundles) go to VD_WORK (default $TMPDIR/vd-local), never the repo.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$(cd "$HERE/../.." && pwd)"                      # commerce/
WORK="${VD_WORK:-${TMPDIR:-/tmp}/vd-local}"
ADMIN_URL="${PGADMIN_URL:-postgres://postgres:postgres@localhost:5432/postgres}"
DB=vdlocal
DB_URL="${ADMIN_URL%/*}/$DB"
ASTERISK_IMAGE='andrius/asterisk@sha256:40c285e0332899ff5b6f77e4545aac754efe52bfb7eccfb76cd23f43d7d5e7a6'
GATEWAY_TOKEN='vdgw-local-test-token-0123456789abcdef'
mkdir -p "$WORK/trunks" "$WORK/sounds" "$WORK/recordings" "$WORK/storage"
chmod 700 "$WORK"
chmod 777 "$WORK/trunks" "$WORK/sounds" "$WORK/recordings"   # shared with the gateway's Asterisk user

stop_pid() { [ -f "$WORK/$1.pid" ] && kill "$(cat "$WORK/$1.pid")" 2>/dev/null || true; : > "$WORK/$1.pid"; }

stop() {
  stop_pid controller
  stop_pid api
  docker rm -f vd-asterisk vd-fake vd-postgrest >/dev/null 2>&1 || true
  echo "stopped"
}

start() {
  stop >/dev/null
  # Random local passwords, made once per work folder.
  if [ ! -f "$WORK/local.env" ]; then
    node -e "const c=require('crypto');for(const k of ['JWT_SECRET','ARI_PASSWORD','AUTH_PASS','GW_DB_PASS'])console.log(k+'='+c.randomBytes(24).toString('hex'))" > "$WORK/local.env"
    chmod 600 "$WORK/local.env"
  fi
  set -a; . "$WORK/local.env"; set +a

  echo "== database $DB (migrations, seed, test line)"
  psql "$ADMIN_URL" -qAt -c "drop database if exists $DB with (force)" -c "create database $DB"
  psql "$DB_URL" -q -v ON_ERROR_STOP=1 -f "$APP/supabase/tests/support/supabase-stub.sql" > "$WORK/db.log"
  for f in $(ls "$APP"/supabase/migrations/*.sql | sort); do
    psql "$DB_URL" -q -v ON_ERROR_STOP=1 -f "$f" >> "$WORK/db.log" 2>&1 || { echo "migration failed: $f"; tail -5 "$WORK/db.log"; exit 1; }
  done
  psql "$DB_URL" -q -v ON_ERROR_STOP=1 -f "$APP/supabase/seed.sql" >> "$WORK/db.log" 2>&1
  psql "$DB_URL" -q -v ON_ERROR_STOP=1 -f "$HERE/setup-local.sql" >> "$WORK/db.log" 2>&1
  psql "$DB_URL" -q -v ON_ERROR_STOP=1 -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname = 'authenticator') then create role authenticator login noinherit; end if; end \$\$;" \
    -c "alter role authenticator password '$AUTH_PASS'" -c "grant anon, authenticated, service_role to authenticator" \
    -c "alter role pbx_gateway with login password '$GW_DB_PASS'"

  echo "== PostgREST"
  docker run -d --name vd-postgrest --network host -e PGRST_DB_URI="postgres://authenticator:$AUTH_PASS@127.0.0.1:5432/$DB" \
    -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$JWT_SECRET" -e PGRST_SERVER_PORT=3001 \
    -e PGRST_DB_EXTRA_SEARCH_PATH=public,extensions postgrest/postgrest:v12.2.3 > /dev/null

  echo "== local API (voicedrive function)"
  cat > "$WORK/jwt.mjs" <<'JS'
import { createHmac } from 'node:crypto'
const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const [kind, sub, email] = process.argv.slice(2)
const now = Math.floor(Date.now() / 1000)
const claims = kind === 'user' ? { sub, email, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 86400 } : { role: kind, iat: now, exp: now + 86400 }
const h = b({ alg: 'HS256', typ: 'JWT' }), p = b(claims)
console.log(`${h}.${p}.${createHmac('sha256', process.env.JWT_SECRET).update(`${h}.${p}`).digest('base64url')}`)
JS
  local owner
  owner="$(psql "$DB_URL" -Atc "select id from public.profiles where email = 'owner@example.com'")"
  {
    echo "SUPABASE_URL=http://127.0.0.1:54321"
    echo "SUPABASE_SERVICE_ROLE_KEY=$(node "$WORK/jwt.mjs" service_role)"
    echo "SUPABASE_ANON_KEY=$(node "$WORK/jwt.mjs" anon)"
    echo "OWNER_JWT=$(node "$WORK/jwt.mjs" user "$owner" owner@example.com)"
  } > "$WORK/keys.env"
  chmod 600 "$WORK/keys.env"
  (cd "$APP" && npx esbuild pbx-gateway/test/local-api.ts --bundle --platform=node --format=esm --outfile="$WORK/local-api.mjs" --log-level=warning \
    --banner:js="import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);")
  (cd "$APP" && npx esbuild pbx-gateway/test/softphone-harness.ts --bundle --format=iife --outfile="$WORK/harness.js" --log-level=warning)
  # Only the node command goes to the background (no "a && b &"), so nothing keeps this script's output open.
  (set -a; . "$WORK/local.env"; . "$WORK/keys.env"; set +a; cd "$WORK" || exit 1
   STORAGE_DIR="$WORK/storage" nohup node local-api.mjs > api.log 2>&1 < /dev/null & echo $! > "$WORK/api.pid")

  echo "== gateway Asterisk and the fake IPTSP"
  docker build -q -t vd-asterisk "$APP/pbx-gateway/asterisk" > /dev/null
  docker run -d --name vd-asterisk --network host -v "$WORK/trunks:/etc/asterisk/vd" -e ARI_PASSWORD="$ARI_PASSWORD" \
    -v "$WORK/sounds:/var/lib/voicedrive/sounds" -v "$WORK/recordings:/var/spool/asterisk/recording" \
    -e DB_HOST=127.0.0.1 -e DB_PORT=5432 -e DB_NAME=$DB -e DB_USER=pbx_gateway -e DB_PASSWORD="$GW_DB_PASS" -e DB_SSLMODE=disable \
    -e EXTERNAL_IP=127.0.0.1 -e LOCAL_NET=127.0.0.0/8 -e RTP_START=10000 -e RTP_END=10400 vd-asterisk > /dev/null
  printf '[general]\nenabled = no\n' > "$WORK/off.conf"
  docker run -d --name vd-fake --network host \
    -v "$HERE/fake-iptsp/pjsip.conf:/etc/asterisk/pjsip.conf:ro" -v "$HERE/fake-iptsp/extensions.conf:/etc/asterisk/extensions.conf:ro" \
    -v "$HERE/fake-iptsp/modules.conf:/etc/asterisk/modules.conf:ro" -v "$HERE/fake-iptsp/rtp.conf:/etc/asterisk/rtp.conf:ro" \
    -v "$WORK/off.conf:/etc/asterisk/http.conf:ro" -v "$WORK/off.conf:/etc/asterisk/manager.conf:ro" \
    --entrypoint /usr/sbin/asterisk "$ASTERISK_IMAGE" -f > /dev/null
  for _ in $(seq 1 30); do curl -s -o /dev/null "http://127.0.0.1:8088/ari/asterisk/info" -u "voicedrive:$ARI_PASSWORD" && break; sleep 1; done

  echo "== controller"
  rm -f "$WORK/trunks/trunks.conf"
  local owner_ids
  owner_ids="$(docker exec vd-asterisk id -u asterisk):$(docker exec vd-asterisk id -g asterisk)"
  (cd "$APP/pbx-gateway/controller" || exit 1
   VD_API_URL=http://127.0.0.1:54321/functions/v1/voicedrive VD_GATEWAY_TOKEN="$GATEWAY_TOKEN" ARI_PASSWORD="$ARI_PASSWORD" \
     TRUNKS_FILE="$WORK/trunks/trunks.conf" TRUNKS_OWNER="$owner_ids" PING_SECONDS=10 TRUNK_SYNC_SECONDS=20 \
     SOUNDS_DIR="$WORK/sounds" ASTERISK_SOUNDS_DIR=/var/lib/voicedrive/sounds RECORDINGS_DIR="$WORK/recordings" \
     nohup node src/main.ts > "$WORK/controller.log" 2>&1 < /dev/null & echo $! > "$WORK/controller.pid")
  for _ in $(seq 1 30); do docker exec vd-asterisk asterisk -rx "pjsip show registrations" | grep -q Registered && break; sleep 1; done
  docker exec vd-asterisk asterisk -rx "pjsip show registrations" | grep -E "vdtrunk|Objects"
  echo "running; logs in $WORK"
}

e2e() {
  set -a; . "$WORK/keys.env"; set +a
  set -a; . "$WORK/local.env"; set +a
  (cd "$APP" && PGURL="$DB_URL" HARNESS_JS="$WORK/harness.js" VD_WORK="$WORK" ARI_PASSWORD="$ARI_PASSWORD" node pbx-gateway/test/e2e-local.mjs)
}

case "${1:-all}" in
  start) start ;;
  test) e2e ;;
  stop) stop ;;
  all) start && e2e ;;
  *) echo "usage: $0 [start|test|stop|all]"; exit 2 ;;
esac
