# Lukochuri

An original "find the imposter" word party game for 3 to 20 players, in English, Bangla and Hindi.
The first launch asks the country: Bangladesh plays in Bangla, India in Hindi, everywhere else in
English (Settings changes it).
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

Home → Word packs → New pack: a name, an emoji and at least 5 words, in any language.
Packs stay on the phone. The share button copies a link (`/#pack=…`) that carries the whole pack in
the address's hash; opening it on another phone offers "Add this pack". In an online room the host's
chosen pack goes to the room, and the other phones see only its name. Details in `DECISIONS.md`.

## Adding words

The ready-made packs are JSON files in `packages/content/packs/`, one per pack, each in one language
(`"lang": "en"`, `"bn"` or `"hi"`; `en-*` English, `hi-*` Hindi, the rest Bangla). A Bangla word
looks like this (a Hindi one has `hi` in place of `bn`; an English one has only `en`):

```json
{
  "id": "elephant",
  "en": "Elephant",
  "bn": "হাতি",
  "close": { "en": "Rhinoceros", "bn": "গন্ডার" },
  "hints": [
    { "en": "Huge animal", "bn": "বিশাল প্রাণী" },
    { "en": "Trunk and tusks", "bn": "শুঁড় আর দাঁত" }
  ],
  "aliases": ["hati"]
}
```

- `en`: the English word, or the Latin spelling of a Bangla or Hindi word (for typed guesses).
- `id`: lowercase words joined by `-`, never used twice in the pack.
- `close`: a different but related word, the imposter's card in blind mode.
- `hints`: the first vague (1 to 3 words), the second stronger (2 to 5); neither may contain the word.
- `aliases`: other spellings a Last Gasp guess may use (optional).

A word may appear in one pack only. No brand names, real people, religious or political offence,
and nothing sexual outside the 18+ pack. Then check every pack:

```bash
npm run validate:packs   # names the pack, the word and what is wrong
npm test -w @lukochuri/content
```

A new pack file also needs one line in `packages/content/src/index.ts` (the `import` and its place
in `BUILT_IN_PACKS`). Packs need 60 words (30 for a premium pack).

## Deploying

Two parts: the web app (static files) on Vercel, and the room server on Cloudflare Workers (one
Durable Object per room, which Vercel does not have). One Phone needs only the web app.

1. **Room server (Cloudflare).** In `apps/server/wrangler.jsonc` set `ALLOWED_ORIGINS` to the web
   app's address (for example `https://lukochuri.vercel.app`), then:

   ```bash
   cd apps/server
   npx wrangler login        # or set CLOUDFLARE_API_TOKEN ("Edit Cloudflare Workers" template)
   npm run deploy            # prints https://lukochuri-server.<your-subdomain>.workers.dev
   ```

   The Workers Free plan is enough (SQLite-backed Durable Objects). The first deploy on an account
   asks you to pick a `workers.dev` subdomain in the Cloudflare dashboard.

2. **Web app (Vercel).** A Vercel project for this repository with **Root Directory**
   `lukochuri/apps/web`. `apps/web/vercel.json` sets the rest: install from the `lukochuri`
   workspace, `npm run build`, `dist`, every path served by `index.html` (so `/join/CODE` works),
   long caching for hashed files, and no build when nothing under `lukochuri/` changed. Add the
   environment variable:

   ```
   VITE_SERVER_URL=https://lukochuri-server.<your-subdomain>.workers.dev
   ```

   It is read at build time, so redeploy after changing it.

3. **Check:** open the site on two phones: One phone plays offline after the first visit; Online
   room → Create a room on one, join with the code or the QR on the other.

The server refuses rooms from any other website (`ALLOWED_ORIGINS`). Requests with no Origin
(scripts, `npm run play` with `SERVER_URL`) are allowed; the rate limit and message checks still
apply. No accounts, analytics, ads or trackers on either side.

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
