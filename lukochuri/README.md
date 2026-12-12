# Lukochuri

An original "find the imposter" word party game for 3 to 20 players, in English and Bangla.
Play on one phone passed around, or online with a 5-letter room code. Free, no ads, no accounts.

Status: **phase 5 of 8** (engine, word packs, One Phone UI, polish, and the online room server; the
online screens come in phase 6). See `DECISIONS.md` for choices the spec left open.

## Layout

```
packages/engine   pure TypeScript rules: createGame, applyAction, viewFor, scoring (no dependencies)
packages/content  word packs + schema + validation            (phase 2)
apps/web          Vite + React app (installable PWA): One Phone today; online and packs later
apps/server       Cloudflare Worker + one Room Durable Object per room code
```

## Setup

Node 20 or later.

```bash
npm install
npm run dev          # web app (http://localhost:5173) and room server (http://localhost:8787) together
npm run play         # with the server running: a scripted client plays one online round
npm test             # all workspaces
npm run e2e          # Playwright at 360x740: a 4-player game, install check, offline, How to play, Settings
npm run coverage     # engine coverage (fails under 95% lines)
npm run typecheck
npm run lint
```

Offline: open the app once (or install it from the browser menu, or Home → Install) and One Phone
works with no connection. `npm run build && npm run preview -w @lukochuri/web` serves the real
service worker at http://localhost:4173; the dev server has none.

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
