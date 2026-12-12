# Lukochuri

An original "find the imposter" word party game for 3 to 20 players, in English and Bangla.
Play on one phone passed around, or online with a 5-letter room code. Free, no ads, no accounts.

Status: **phase 7 of 8** (engine, word packs, One Phone UI, polish, the online room server, the
online screens, and custom packs shared by link; deploying comes in phase 8). See `DECISIONS.md` for choices the spec left open.

## Layout

```
packages/engine   pure TypeScript rules: createGame, applyAction, viewFor, scoring (no dependencies)
packages/content  word packs + schema + validation            (phase 2)
apps/web          Vite + React app (installable PWA): One Phone, Online rooms, custom packs
apps/server       Cloudflare Worker + one Room Durable Object per room code
```

## Setup

Node 20 or later.

```bash
npm install
npm run dev          # web app (http://localhost:5173) and room server (http://localhost:8787) together
npm run play         # with the server running: a scripted client plays one online round
npm test             # all workspaces
npm run e2e          # Playwright at 360x740 (starts the web app and the room server): a 4-player
                     # game, three phones online with a refresh, Ghost round, install, offline, Settings
npm run coverage     # engine coverage (fails under 95% lines)
npm run typecheck
npm run lint
```

Offline: open the app once (or install it from the browser menu, or Home → Install) and One Phone
works with no connection. `npm run build && npm run preview -w @lukochuri/web` serves the real
service worker at http://localhost:4173; the dev server has none.

## Playing online locally

`npm run dev`, then open http://localhost:5173 → Online room → Create a room. Other phones on the
same Wi-Fi open `http://<laptop's address>:5173/join/CODE` (or scan the QR code in the lobby): the
app looks for the room server on port 8787 of the same host. Set `VITE_SERVER_URL` to use another
server.

## Your own word packs

Home → Word packs → New pack: a name, an emoji and at least 5 words (English, Bangla or both).
Packs stay on the phone. The share button copies a link (`/#pack=…`) that carries the whole pack in
the address's hash; opening it on another phone offers "Add this pack". In an online room the host's
chosen pack goes to the room, and the other phones see only its name. Details in `DECISIONS.md`.

## The room server

`apps/server` runs locally with `wrangler dev` (no Cloudflare account needed). It speaks:

| Request                        | Answer                                                         |
| ------------------------------ | -------------------------------------------------------------- |
| `POST /api/rooms`              | `{ code }`, a new 5-letter room                                |
| `GET /api/rooms/:code`         | `{ exists, full, started, players }`                           |
| `GET /ws/:code?name=…&token=…` | a WebSocket; the first message is `{ t: 'welcome', token, … }` |

Over the socket a phone sends `{ t: 'action', action }` or `{ t: 'ping' }` and gets
`{ t: 'view', view, serverTime }` after every change, `{ t: 'error', code, message }` or
`{ t: 'pong' }`. The messages and their checks are in `apps/server/src/protocol.ts`; the room's
behaviour (joins, reconnects, host hand-over, timers, rate limit, expiry) is in `src/core.ts`.

## Using the engine

```ts
import { applyAction, createGame, viewFor } from '@lukochuri/engine';

let state = createGame({ id: 'game-1', seed: 1234, online: false });
const ctx = { now: Date.now(), catalog }; // catalog: { packs: Pack[] }
for (const [id, name] of [
  ['a', 'Rafi'],
  ['b', 'তাসনিম'],
  ['c', 'Mitu'],
]) {
  const r = applyAction(state, { type: 'addPlayer', id, name }, ctx);
  if (r.ok) state = r.state;
}
const started = applyAction(state, { type: 'startGame' }, ctx);
// Show each player only viewFor(state, playerId); the shared screen uses viewFor(state, null).
```
