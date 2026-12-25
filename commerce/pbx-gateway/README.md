# VoiceDrive PBX gateway

The gateway connects your staff's browser phones (WebRTC) to the IPTSP's SIP
trunk. It is three containers on one Linux server:

| Container | What it does |
|---|---|
| `asterisk` | Asterisk 23. Its web server (ARI and the SIP WebSocket) listens on 127.0.0.1:8088 only. Trunks register to the IPTSP over UDP/TCP 5060. |
| `proxy` | nginx with the TLS certificate on 8089. Softphones connect with `wss://<host>:8089/ws`; it forwards `/ws` to Asterisk and answers 404 to anything else, so ARI is never public. |
| `controller` | Node.js app that runs every call. It asks the Fullfilio app whether a call may start, rings agents, bridges calls, times them, and reports how each one ended. Billing uses that report. It also keeps the trunk config in step with the app. |
| `coturn` | TURN relay so softphones on strict office or mobile networks still get audio. Its credentials are time-limited. |

```
Browser (SIP.js) ──wss──▶ proxy (/ws only) ──ws──▶ Asterisk ◀──SIP/RTP──▶ IPTSP trunk (09xxx DID)
                             │ ARI (127.0.0.1)
                         controller ──HTTPS + gateway token──▶ Supabase edge function "voicedrive" ──▶ Postgres
Asterisk ──Postgres (read-only pbx_gw views)──▶ softphone logins
```

## Security model

- **Softphone passwords.** The app creates a random password each time a phone starts. The browser receives it once, and the database stores only its digest (`MD5(user:voicedrive:password)`) for 15 minutes. Asterisk reads that digest through the `pbx_gw` views, using a role that can read nothing else.
- **Trunk passwords.** These live in Supabase Vault. The controller receives them with the gateway token and writes them to a file that only the Asterisk user can read. They never reach a browser.
- **ARI.** ARI can place and hang up any business's calls. It is reachable only on 127.0.0.1; the gateway refuses to start with the example `ARI_PASSWORD` or one shorter than 24 characters, or with `HTTP_BIND` off 127.0.0.1.
- **Trunks.** A business trunk is matched only by the IPTSP's IP address (`identify_by = ip`), never by a SIP user name, so a softphone connection cannot pose as a trunk.
- **Call authorization.** Every outgoing call must be requested in the app first. The request is sent with the call as the `X-VD-Call-Id` header. At dial time the gateway checks the number, the balance, the channel limit, the paid seats and maintenance. Calls nobody requested are refused.
- **Billing.** Billing uses the gateway's own timing: whole seconds from the customer answering to hang-up, × 0.40 tk/60 + 15% VAT. Each call is charged once. A call is cut at the longest time the balance and the business's limit allow.

## Quick setup on a fresh Ubuntu 24.04 server

`deploy/setup-server.sh` does sections 1 and 4 below by itself: Docker, swap, firewall, the Let's Encrypt
certificate (copied where the containers can read it, renewed by itself), `.env` with generated ARI and TURN
secrets, and `docker compose up`. You still do section 2 (database password) and section 3 (Super Admin).

1. DNS: `A pbx → <server IP>`, **DNS only** (a proxied record breaks SIP and TURN).
2. On the server, as root, make a read-only deploy key and add it to the GitHub repository (Settings → Deploy keys):
   ```sh
   mkdir -p /root/.ssh && chmod 700 /root/.ssh
   [ -f /root/.ssh/fullfilio_pbx ] || ssh-keygen -t ed25519 -N "" -q -f /root/.ssh/fullfilio_pbx -C pbx-gateway
   printf 'Host github.com\n  IdentityFile /root/.ssh/fullfilio_pbx\n  IdentitiesOnly yes\n  StrictHostKeyChecking accept-new\n' > /root/.ssh/config
   cat /root/.ssh/fullfilio_pbx.pub
   ```
3. Clone only the gateway and run the setup (it asks for the pbx_gateway password and the gateway token, hidden):
   ```sh
   apt-get update -q && apt-get install -y -q git
   git clone --depth 1 --filter=blob:none --sparse -b <branch> git@github.com:<owner>/<repo>.git /opt/fullfilio-pbx/repo
   git -C /opt/fullfilio-pbx/repo sparse-checkout set commerce/pbx-gateway
   bash /opt/fullfilio-pbx/repo/commerce/pbx-gateway/deploy/setup-server.sh
   ```
4. Later: `setup-server.sh add-iptsp <IP>` (SIP open only to the line company), `status`, `update`.

Secrets stay in `/opt/fullfilio-pbx/gateway.env` (mode 600), linked as `.env`. The deploy key can read the
repository, so treat the server's root login like any other production credential.

## 1. Server

- Linux VPS with a public IPv4 address. Docker and the Compose plugin installed.
- A domain name pointing to the server, for example `pbx.example.com`, with a TLS certificate. Let's Encrypt works:
  ```sh
  certbot certonly --standalone -d pbx.example.com
  ```
- Firewall:

  | Port | Open to |
  |---|---|
  | 8089/tcp | everyone (WSS for softphones, through the proxy) |
  | 10000–20000/udp | everyone (RTP audio) |
  | 3478/udp+tcp, 5349/tcp, 49160–49200/udp | everyone (TURN) |
  | 5060/udp+tcp | **only the IPTSP's IP addresses** |
  | 8088 (ARI) | nobody; it is bound to 127.0.0.1 |

## 2. Database access for the gateway

The migration creates the `pbx_gateway` role without login rights. In the Supabase SQL Editor, give it a password:

```sql
alter role pbx_gateway with login password 'a-long-random-password';
```

Connect through the **session** pooler (port 5432) with the user `pbx_gateway.<project-ref>`.

## 3. Settings in the app (Super Admin)

Go to **Settings → VoiceDrive PBX → Super Admin**.

1. **Gateway**
   - SIP domain: `pbx.example.com`
   - WebSocket: `wss://pbx.example.com:8089/ws`
   - TURN addresses: `turn:pbx.example.com:3478`, `turns:pbx.example.com:5349`
   - Save a **TURN secret** (the same value as `TURN_SECRET` below).
   - Click **New gateway token** and copy it. It is shown once.
2. **Business** (for each one)
   - DID / caller ID: `09639XXXXXX`
   - Trunk host and port, transport, SIP username and **trunk password**, all from your IPTSP contract.
   - Dial format: `LOCAL` (01XXXXXXXXX) unless the IPTSP asks for `+880` or `880`.
   - Switch the line on.

## 4. Start the gateway

```sh
cd pbx-gateway
cp .env.example .env      # fill in every value
docker compose up -d --build
docker compose logs -f controller
```

Within a minute the controller writes the trunks, registers them with the IPTSP and checks in. Then, in **Super Admin**, the business shows the gateway as online. Click **Confirm bridge ready**. The business can now buy a package and agents can start their phones under **My Setup**.

Useful checks:

```sh
docker compose exec asterisk asterisk -rx "pjsip show registrations"   # trunk Registered?
docker compose exec asterisk asterisk -rx "pjsip show contacts"        # online softphones
docker compose exec asterisk asterisk -rx "pjsip show endpoint vdtrunk-1"
```

## How calls flow

**Outgoing**
1. The agent clicks Call. The app checks the line, seat, balance and channels, and creates a call request.
2. The browser sends an INVITE with `X-VD-Call-Id`. Asterisk passes it to the controller.
3. The controller asks the app again (`gw_outbound_start`). Only then does it dial `PJSIP/<number>@vdtrunk-<business>` with the business DID as caller ID.
4. On answer the controller bridges both sides and starts the clock. On hang-up it reports `gw_ended`, and the app charges the call.

**Incoming**
1. A call arrives on the business trunk at its DID.
2. The app (`gw_inbound_start`) returns the available agents (online, marked available, within paid seats, not on a call) and the call group's strategy (ring all, or longest idle first).
3. The controller rings their softphones with `X-VD-Call-Id`. The browser uses that ID to show the caller's orders. The first agent to answer gets the call.
4. If nobody answers, the call is logged as a missed call (`NO_ANSWER`) and appears in **Missed & Callback**.

## Caller tune and call recording

Both are set per phone line in **Settings → Phone → Recording and caller tune** (owners and admins, `pbx.manage`).

- **Caller tune.** The manager picks an audio file; the browser makes it an 8 kHz mono WAV (at most 5 minutes) and uploads it to the private bucket `pbx-audio`. Each allowed incoming call tells the controller the tune's version; a version it does not have is fetched once (`gw_media`, a 10-minute link), checked and kept in `vd-sounds`. The caller is answered and hears the tune, on repeat, while agents ring; it stops when an agent answers. Without a tune the caller hears ringing, unanswered, as before. Answering early means the caller's own call time starts when the tune starts.
- **Recording** (off until turned on). The joined call (both sides) is recorded from the moment it is joined. With a recording notice uploaded, it plays to both sides first and is in the recording. After the call the controller makes a 16 kbit/s mono MP3 (about 120 KB a minute) with `lame`, uploads it through a signed link the app gives only for lines that record (`gw_recording_target`), reports it (`gw_recording_done`) and deletes its copies. Failed uploads are retried every 5 minutes from `vd-recordings`, so a restart loses nothing; after 7 days a file is removed. Recordings are kept for the line's "keep for" days (7 to 365, 90 to start) and then deleted by a daily job (`purge_recordings`). Owners, admins and anyone with call tracking (`calls.view`) play them from Call history; each play is in the audit log.
- Tell callers that calls are recorded (the notice does this) and decide how long you keep them before turning recording on.

## Tests

- Unit tests (controller): `npx vitest run pbx-gateway`
- End-to-end, on one Linux machine with Docker, a local Postgres and Node 22.18+: `test/run-local.sh` (`start`, `test`, `stop`). It builds a fresh local database (migrations, seed, `setup-local.sql`), runs PostgREST, the real `voicedrive` function (`test/local-api.ts`), the gateway's Asterisk and controller, and a fake IPTSP (a second Asterisk on 127.0.0.2:5070). A real Chromium using SIP.js (`test/softphone-harness.ts`) then runs `test/e2e-local.mjs`, 34 checks:
  - registers, makes an answered call (audio checked both ways), a busy call and a call nobody requested;
  - receives a call; a call when nobody is available, and one nobody picks up, become missed calls; so does a call to an agent whose phone was closed without telling the app;
  - calls back a missed caller;
  - checks every charge, the ledger and the balance; the balance running out mid-call (the call is cut on time and never overdraws); and a call refused for an empty balance.
  Since 24 Dec 2026 it also checks the caller tune (heard while the agent rings, stopped on answer), the recording notice played into the joined call, incoming and outgoing recordings uploaded as MP3s with no copy left on the gateway, and no recording once it is turned off (local-api.ts stands in for Supabase Storage). Last run 24 Dec 2026: 48 passed; it found that Asterisk did not load PJSIP since the 19 Dec look-up cache (res_sorcery_memory_cache was not loaded) and that recording and the notice need chan_bridge_media; both are loaded now.
  Earlier, 4 Dec 2026: 34 passed. It found and fixed: the time limit started late and billing rounded up past the money held (now timed from the answer, and the database bills at most the allowed seconds), and a new gateway with no trunk yet never showed as online.

## Not covered by this gateway

- **Several gateways for one business.** Run one gateway per region.
