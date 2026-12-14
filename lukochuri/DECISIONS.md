# Decisions

Choices made where the spec was unclear or silent. Each keeps the rules in the spec true.

## Project

- **Where it lives.** The only repository in this workspace is Fullfilio's, so Lukochuri sits in its
  own self-contained folder, `lukochuri/`, with its own npm workspace root and lockfile. Nothing in
  it imports from Fullfilio. It can be moved to its own repository as it is.
- **Engine is consumed as TypeScript source** (`"main": "./src/index.ts"`): Vite and Wrangler both
  compile it, so there is no separate build step for the engine.

## Engine API

- **applyAction returns a result**: `{ ok: true, state } | { ok: false, error: { code, message } }`.
  It never throws, also not on garbage input, and never changes the state it was given.
- **Randomness lives in the state** (`rngState`, mulberry32). `createGame({ seed })` injects the seed,
  so the same seed and the same actions always give the same game, on a phone or on the server.
- **The word packs come in through the action context** (`ctx.catalog`), only for actions that deal a
  round (`startGame`, `nextRound`, and `removePlayer` when an imposter leaves and a new round is
  dealt). The dealt word and its pack are copied into the round, so `viewFor` never needs the catalog.
- **Authorization is in the engine.** `ctx.actorId` names who sent the action; leave it out for the
  system (one phone, server timers, joins). Host-only: settings, start, skip to discussion, end
  discussion, advance, next round, end game, play again, quick vote, removing or renaming others,
  giving the host away. Self-only: reveal, clue, vote, Last Gasp, leaving, renaming yourself. The
  speaker or the host may move to the next clue. System-only: connect/disconnect, timer expiry,
  automatic host migration. So the server never implements rules of its own.
- **Actions added to the spec's list**: `decideVote` (one-phone quick vote: the host enters who got
  the most raised hands), `advance` (move on from the result reveal to Last Gasp or the scoreboard),
  `playAgain` (end screen back to the lobby with the same players and settings), `timeUp` (the
  phase timer ran out; the engine checks `ctx.now >= phaseEndsAt`).
- **Phase timers are absolute times** (`phaseEndsAt`, ms). The engine sets them from `ctx.now`; the
  server's alarm or the one-phone clock sends `timeUp`.

## Rules

- **Vote timer.** The spec has no vote timer setting but says voting closes when the timer ends, so
  there is `voteSec` (0/30/60/90). Default 60 online, off on one phone (the ballot is passed around).
- **Two imposters need 4 players** (was 7 until 13 Dec 2026, when the owner asked for two
  imposters to be easy) when they come from the setting 2 or Double Trouble. With fewer, the round
  has 1 imposter and carries the notice `TWO_IMPOSTERS_NEED_4` for the host. With 4 or 5 players
  setup says that half the players are imposters and know each other, and still lets the game
  start. "Auto" still picks 2 only from 7 players. Chaos may pick 2 from 6, as the spec says.
- **Fairness.** Imposters are picked uniformly among players who have not been imposter in each of
  the last 2 rounds. (The fallback to everyone, for when too few are eligible, cannot happen with
  the player minimums above; it is there so a deal never fails.)
- **Blind mode** deals only words that have a close word; a pack without any gives `NO_WORDS`.
  The blind imposter gets no hint (they do not know they are the imposter).
- **Votes**: no votes at all ends the vote with nobody eliminated (no revote). In a revote everyone
  votes again, for one of the tied players only. "Voted for a real imposter" uses the final votes
  (the revote's when there was one). Quick-vote rounds have no per-player votes, so no vote points.
- **The word stays secret until the Last Gasp is over.** On the result screen the voted player's
  role is shown, but the word is public only when no Last Gasp is pending; a caught imposter could
  otherwise read it off the shared screen before guessing. All imposter ids are public from the
  result on (chaos: the count too).
- **Last Gasp matching** ignores case, spaces, punctuation, symbols and zero-width joiners (NFKC),
  and accepts English, Bangla and aliases. A timeout counts as a wrong guess. A guess is cut to 40
  characters like a clue.
- **Leaving.** An imposter leaving during a round (reveal to Last Gasp) voids it: no points, kept in
  history as voided, and a new round is dealt (or the game waits on the scoreboard if fewer than 3
  remain). Voided rounds do not count towards the number of rounds. A civilian leaving is taken out
  of the speaking order and the votes (their vote and votes for them, before the tally); a tied
  candidate leaving a revote leaves the other candidate eliminated.
- **Disconnects** (not leaving): reveal, ghost clues and votes wait only for connected players; a
  disconnected speaker's turn is skipped. With fewer than 3 connected players in a round the game
  pauses (`paused`, timers stopped, game actions refused with `PAUSED`); when it resumes the current
  phase's timer starts again in full. When a disconnected player counts as gone is the server's
  call (phase 5): it then sends `removePlayer`.
- **Late joiners** are spectators until the next deal; their card is `{ kind: 'spectator' }`.
- **Names**: HTML and control characters stripped, 16 characters, duplicates (any case) get " 2",
  " 3"… Clues: the same cleaning, 40 characters.
- **Settings change in the lobby only.** Rounds: 3/5/7/10/endless in the UI; the engine accepts 1–50.
- **Player stats are hidden during play** (they would show who was imposter in a round in progress)
  and appear in the end-of-game summary. MVP, Best Liar and Sharp Eye list everyone tied for the
  top; an award with a top of 0 goes to nobody.

## Content (phase 2)

- **One validator for all packs** (`packages/content/src/validate.ts`): built-in packs get the
  strict rules (close word on every word, 60 words free / 30 premium); custom packs (phase 7) get
  the same checks with a minimum of 5 and no close word required.
- **A word appears in one pack only**, across all built-in packs (English or Bangla form), so a game
  with several packs never deals the same word twice in a deck. Aliases may not match another word
  of the same pack (a Last Gasp guess must not match two words).
- **Every built-in word has two hints**: `hints[0]` vague (a category or feeling, 1–3 words),
  `hints[1]` stronger (2–5 words). Neither may contain the word; the validator checks.
- **Brand names** are refused by a blocklist (case-insensitive, whole word). Everyday words that are
  also brand names (apple, yellow, rocket, keya) are not on it.
- **The 18+ pack** ("Spicy") is premium and `adult: true`; `catalogFor()` leaves it out unless
  Settings → Show 18+ packs is on. It is cheeky, not explicit.
- **Party Pass**: `PARTY_PASS_ENFORCED = false` lives in `@lukochuri/content`; `isPackLocked()` is
  the one place that reads it. No payment code.
- **UI dictionaries** live in `@lukochuri/content/i18n` (English and Bangla, same keys and
  placeholders, checked by the type and a test). Bangla uses the friendly তুমি form, as people talk
  at a party. Numbers in the Bangla UI use Bangla digits (০–৯). Plurals are `.one` / `.other` keys.
  Engine error codes and notices each have a message.

## One Phone UI (phase 3)

- **One store, saved after every action.** Zustand with `persist` writes preferences, saved groups,
  the setup draft and the whole one-phone `GameState` to `localStorage` (`lukochuri:v1`). A refresh
  or a locked phone comes back to the same screen. On one phone the device is the table, so it
  holds the full state; the screens still render only `viewFor()`.
- **Two kinds of view.** Shared screens use `viewFor(state, null)`, which holds no secrets. The only
  places that read a player's private view are the card after "I'm NAME" (reveal) and the ballot.
  The word is shown only while the card is pressed.
- **Who holds the phone** is worked out from the view, not stored: the next player in seat order
  who has not looked at their card (or voted). After a refresh the pass screen shows first, so a
  card is never left open.
- **Timers** come from the engine (`phaseEndsAt`); the phone only sends `timeUp` when one runs out.
  The vote timer stays off on one phone (a passed ballot cannot close itself fairly).
- **Words on cards default to both languages** (Bangla large, English under it); Setup → More
  settings changes it. The UI language is separate (the EN / বাং switch on every screen).
- **Voting style** (secret ballot or show of hands) is fixed when the game starts. Show of hands uses
  the engine's `decideVote`, so no per-player votes and no vote points that round.
- **Play again** keeps the players and settings and deals at once (`playAgain` then `startGame`).
- **Back button:** the browser or Android back button asks "Leave the game?" during a game and goes
  home from Setup. Leaving deletes the one-phone game.
- **Ghost round** is listed in Setup but disabled with "Online only".
- **Look:** the visual direction is the spec's own (dark, one bright accent, rounded cards, a hooded
  mascot). Inter and Hind Siliguri (Bangla text uses Hind Siliguri first). Icons, the 12 avatars and
  the mascot are drawn as SVG here; pack emoji come from the pack data. Online room, How to play,
  Packs and Settings arrive with their phases (4, 6, 7) and are not on Home yet. (How to play and
  Settings came in phase 4.)

## Polish (phase 4)

- **Sounds are synthesized** with the Web Audio API (`src/lib/feedback.ts`): short tones and noise,
  no audio files, nothing to download or license. They start only after the first tap (browsers
  require it) and follow Settings → Sound. One sound per moment: a tap, peeking a card, passing,
  the last five seconds of a timer, discussion and vote starting, a revote drum, caught or escaped
  on the result flip, a right or wrong last gasp, and a fanfare at game over.
- **Haptics** use `navigator.vibrate` (Android Chrome; iPhones ignore it) and follow Settings →
  Vibration.
- **Wake lock** keeps the screen on during a game (not on Game over) and takes the lock again when
  the page comes back into view. Browsers without it just let the phone sleep.
- **Light theme:** Settings → Theme is Dark (default), Light or Same as phone. Light swaps the same
  tokens (`html[data-theme='light']`); the lantern yellow stays for buttons, and `glow` (the accent
  used on text, rings and icons) is darkened there so it keeps contrast on paper.
- **How to play** is four cards (swipe, arrows or Next); the last button goes straight to a new game.
  The examples are i18n keys, so they read naturally in both languages.
- **Settings:** language, theme, sound, vibration, 18+ packs (off by default; turning it off also
  takes adult packs out of the setup draft) and Reset all data (asks first; keeps the language).
- **PWA:** `vite-plugin-pwa` with Workbox. Every built file is precached, the update applies on the
  next visit (`autoUpdate`), and a toast says "Ready to play offline." the first time. Only the Latin
  and Bengali font subsets are loaded (about 1 MB precached in all). Words, React and motion are
  separate chunks. Icons (192, 512, maskable 512, Apple touch) are drawn from `public/icon.svg` by
  `scripts/make-icons.cjs`. Home shows Install only when the browser offers it.
- **Proof of installable:** Lighthouse 12 and later no longer has a PWA category, so installability is
  checked with Chrome's own check (DevTools Protocol `Page.getInstallabilityErrors`) in the e2e test.
  That check answers [] for any page in Playwright's headless shell, so the test uses the full
  Chromium build in a normal profile, and first checks that a page with no manifest does fail
  (`no-manifest`). Lighthouse 13 (mobile) on the built app: performance, accessibility and best
  practices 100 each (11 Dec 2026).

## Room server (phase 5)

- **One core, two shells.** `apps/server/src/core.ts` (RoomCore) is everything a room does; it
  talks to the platform through a small interface (storage, alarm, sockets, clock). The Durable
  Object (`room.ts`) is a thin shell over it using the WebSocket Hibernation API, and the tests use
  an in-memory stand-in (`test/harness.ts`), the spec's "thin in-memory adapter". The Workers
  Vitest pool needs Vitest 4 and this repo is on Vitest 3. The real Worker is checked with
  `wrangler dev` and the scripted client (`npm run play`).
- **The server sends actions; the engine decides.** Joining is `addPlayer`, a dropped socket
  `playerDisconnected`, a timer `timeUp`, the host hand-over `transferHost`, a seat given up
  `removePlayer`; all sent without an actor, as the system. A phone's actions carry its own seat as
  the actor, so the engine's own checks (host-only, self-only, phase, turn) apply.
- **What a phone may send** is a zod list (`protocol.ts`): the system actions and the one-phone
  quick vote are not on it. Unknown fields are refused. Raw text is capped at 200 characters and a
  message at 4 KB; the engine then cuts names to 16 and clues to 40 after stripping HTML.
- **The host is the first player to join**, normally the creator, who joins the moment the room is
  made (nobody else has the code yet). `POST /api/rooms` therefore returns only `{ code }`, as the
  spec says, with no extra creator secret.
- **Tokens.** A seat's reconnect token is 16 random bytes, sent once in the `welcome` message and
  kept only in the room's storage (never in a view). A token for a seat that no longer exists
  simply joins as a new player. Opening the same seat on a second tab closes the first (code 4001)
  without marking the player disconnected.
- **When a disconnected player counts as gone** (the engine leaves this to the server): 1 minute in
  the lobby, 5 minutes once a game has started, so a locked phone can come back with its score.
  Then the room sends `removePlayer`, with the engine's rules for leaving (an imposter voids the
  round). The host is handed over after 30 seconds away, to the longest-connected player.
- **Timers.** Every timer is one Durable Object alarm set to the earliest of: the phase's end (not
  while paused), the host hand-over, a seat given up, and expiry. A refused `timeUp` is not tried
  again until the state changes, so an alarm can never spin.
- **Expiry.** A room is deleted 2 hours after the last message from any player (timers firing do
  not count), and at once when every player has left; its code can then be used again.
- **Rate limit:** 10 messages in any one second per socket; extra ones are dropped, with one
  `RATE_LIMITED` error a second. `{"t":"ping"}` is answered by the runtime itself
  (`setWebSocketAutoResponse`), so pings do not wake a hibernating room.
- **New rooms start with the default packs** (Deshi Food, Dhaka Life, Animals). The room's catalog
  has every built-in pack, the 18+ one included; each phone offers that pack only when it is
  switched on there. Custom packs online arrive with phase 7.
- **Origins.** `ALLOWED_ORIGINS` (a Worker variable) lists the web origins that may use the rooms;
  empty allows any, for local dev. Phase 8 sets it to the Vercel address. Requests with no Origin
  (scripts) are allowed. `POST /api/rooms` has no per-address limit yet; codes come from 23^5
  (about 6.4 million) and a code in use is never handed out twice.
- **Storage** is SQLite-backed (`new_sqlite_classes`), the only kind on the Workers Free plan, with
  room for long endless games (2 MB a value).

## Online UI (phase 6)

- **One set of game screens, two tables.** The screens read a `Table` (`src/lib/table.tsx`): one
  phone runs the engine itself and anyone holding it may press every button; online, actions go to
  the room, host-only buttons show only on the host's phone (the others read "Waiting for the
  host…"), and timers are read against the server's clock (the `serverTime` offset). Discussion,
  Result, Scores and Game over are shared; Reveal, Clues, Vote and Last gasp have online versions,
  because online nobody passes a phone: everyone sees their own card, types their own clue and
  casts their own vote. The phone never applies a rule online; it only shows the view it is sent.
- **Normal mode clues online:** the speaker types a clue (it shows on every phone) or taps "I said
  it out loud"; the host can still move to the next player or skip to the discussion. A host who
  is the speaker gives their clue first. The typed clues stay on screen during the discussion.
- **Leaving.** In the lobby, Leave gives the seat up. Mid-game, Leave closes the connection but the
  phone keeps the seat's token, so joining with the same code within the server's 5 minutes takes
  the player back to the same seat ("You can rejoin with the same code"). Game over → Home gives
  the seat up. A refresh reconnects at once with the token.
- **The share buttons:** the phone's own share sheet where there is one (`navigator.share`);
  otherwise WhatsApp (`wa.me`) and Messenger (`fb-messenger://`, phones with the app) links, and
  Copy link everywhere. The QR code is drawn locally (`qrcode` package), nothing is fetched.
- **Join links** are `/join/CODE`: the app opens Online with the code filled in, then puts the
  address back to `/`.
- **18+ packs online** show in the host's pack list only when 18+ is on in the host's settings.
- **Tests:** `e2e/online.spec.ts` runs three browser contexts against `wrangler dev`: create, join by
  link and by code, a full round (a refresh before "Seen it" and another on the speaker's turn,
  each back on the same seat with the same card and clues), voting, Last gasp, scores; and a Ghost
  round where the clues stay hidden until all three are sent. Of about 60 runs, one failed once
  early, with no output kept; the likely cause is the local server's first request after it starts,
  so waits in the e2e tests are 10 s.

## Packs and custom packs (phase 7)

- **Word packs screen** (Home → Word packs, and "Make your own pack" in the pack list of a new game
  or a room): your packs (edit, share) above the ready-made ones, whose words can be opened to
  read. 18+ packs show only with Settings → Show 18+ packs.
- **A custom pack** (`packages/content/src/custom.ts`): a name (up to 30 characters), an emoji and
  5 to 150 words. Each word is written in English, Bangla or both (one fills the other in the
  game), with an optional close word (blind mode) and an optional hint. With no hint the imposter
  sees the pack's name. Two words the same, or a close word equal to its word, are refused. Text
  is cleaned like player names (no HTML or control characters). This replaces the phase 2 note that
  custom packs would go through the built-in validator: its language checks (English letters in
  `en`, Bangla letters in `bn`) do not fit a pack where one language may be missing.
- **Stored on the phone only** (localStorage, with the rest of the app's state), up to 30 packs.
  A pack is checked again when it is read back. Resetting the app in Settings deletes them.
- **Share links** are `https://…/#pack=…`: the pack, compressed (deflate) and base64url-encoded, in
  the address's hash, which the browser never sends to a server. A link that will not decode, or
  decodes to something that is not a valid pack, says "This pack link is broken"; unpacking stops
  at 200 kB (a small link cannot unpack into something huge). Opening a link shows the pack's name
  and size, not its words, so the person who adds it can still play; the hash is taken out of the
  address once read. A pack with the same id as one already on the phone replaces it ("Adding it
  again updates it").
- **Online:** when the host picks a custom pack, the phone sends it to the room once
  (`{t:'pack'}`, up to 64 kB, the only message allowed above 4 kB). Only the host, only in the lobby
  or after a game; up to 3 custom packs per room (a new one replaces one not chosen). The room
  keeps them for its own life, deals from them like the built-in packs, and every phone is told
  only their names and sizes; the words reach a phone only as its own card. If the host changes,
  the new host sees the room's packs by name and can keep using them.
- **The host's taps in the lobby show at once** and build on each other until the room confirms
  them (or 3 seconds pass). Before, two quick taps could both start from the room's old settings
  and the second undid the first; the end-to-end test caught a room dealing from a pack the host
  had just turned off.
- **Party Pass:** `PARTY_PASS_ENFORCED` (in `@lukochuri/content`) is still `false`. Set to `true`,
  premium packs show "Needs Party Pass", cannot be chosen, and `catalogFor()` leaves them out, so a
  game cannot deal from them. Custom packs are never premium. No payment code.
- **Tests:** `packages/content/test/custom.test.ts` (rules, cleaning, links, broken and oversized
  links, a game dealt from a custom pack), `apps/server/test/packs.test.ts` (host only, before the
  game, the limit of 3, names but no words to the other phones, kept after the room sleeps), and
  `e2e/packs.spec.ts`: one browser makes a pack and copies its link, a second browser opens it,
  adds it and plays a full one-phone round dealt from it; a broken link; and an online room where
  the host's pack is the only one chosen and every civilian's word comes from it.

## Deploy (decided 11 Dec 2026, for phase 8)

- **The web app goes to Vercel** (the owner's choice), as a new Vercel project of its own with its
  root at `lukochuri/apps/web`, not the repository's existing project. Online rooms need a Durable
  Object per room, which Vercel does not offer, so `apps/server` stays on Cloudflare Workers and the
  web app reads its address from an environment variable. Nothing is deployed before phase 8.
- **Config (phase 8):** `apps/web/vercel.json` installs from the `lukochuri` workspace root (the
  web app imports the engine, content and server packages as source), serves every path with
  `index.html` (join links), caches hashed files for a year and the service worker never, and adds
  plain security headers (no CSP yet: the inline styles of the animation library would need
  `unsafe-inline`). Its `ignoreCommand` skips a build when nothing under `lukochuri/` changed, so
  the rest of the repository does not rebuild the game.
- **Origins:** the deployed Worker accepts browsers only from `ALLOWED_ORIGINS` (the Vercel
  address); `npm run dev` passes it empty so local dev, phones on the same Wi-Fi and the tests
  accept any. Checked locally with the origin restricted as in production: the full e2e suite
  passes and another origin gets 403.
- **Live (12 Dec 2026):** the web app is the Vercel project "lukochuri" (team idk-5618), production at
  https://lukochuri.vercel.app, deployed from this branch. Vercel Authentication stays on for previews
  only. The room server is not deployed yet, so Online room says it cannot reach the server; once it
  is, set `VITE_SERVER_URL` on the Vercel project and redeploy.
- **Preview deployments** of the web app use the production room server only if their address is
  added to `ALLOWED_ORIGINS`; by default only the production address is.

## Countries and languages (12 Dec 2026, after the first live version)

- **First launch asks "Where are you playing?"** (the owner's request): Bangladesh → Bangla, India →
  Hindi, the United States, the United Kingdom, Canada, Australia or "Somewhere else" → English. The
  answer sets the app's language and its ready-made packs; Settings → Language changes both later
  (the draft's packs become that language's defaults, the player's own packs stay chosen, a notice
  says so). The EN / বাং switch left the header. A join or pack link opened on a first launch waits
  until the question is answered. Phones that used the app before are asked once.
- **One language per game.** Every ready-made pack has a `lang` (`en`, `bn` or `hi`) and holds words
  in that language only; a card shows one word, never two languages (the "both" setting is gone, and
  Setup has no card-language control: the cards are in the phone's language). English lists only the
  English packs: words known anywhere, with no Bangladesh or India local words; Bangla lists the 12
  Bangladesh packs; Hindi lists new India packs with everyday Indian words, in Devanagari with a
  Latin spelling in `en` for the Last Gasp guess. The validator checks each pack in its own script.
- **Word shape:** `en` is always present (the English word, or the Latin spelling of a Bangla or
  Hindi word, kept for typed guesses); `bn` and `hi` are the word in that script. A running game
  keeps its own language even if the phone's language changes.
- **Online:** the room plays in the host's language; the host's phone sets the room's language and
  that language's default packs when the room opens (and again if the host changes language).
  The room server's starting packs are the English ones until then.
- **Custom packs** have one "Word" column in any language (stored as before; older packs with a
  separate Bangla spelling show it and move it into the one field on the next edit). They can be
  played in any language.
- **Hand-over screens name who is next** ("Next: Mitu", "Last one") on the one-phone reveal and the
  secret ballot, so nobody has to ask who to pass to.
- **Fonts:** Hind (Devanagari) joins Inter and Hind Siliguri; it is Hind Siliguri's sibling, so the
  three scripts look related.

## Imposters know each other (12 Dec 2026, the owner's request)

- **With two imposters in a round, each one's card names the other** ("Your partner: Arif", with
  their avatar), on the one-phone card and online on the card and the card chip during clues.
  Double trouble's description changed to "Two imposters on one team".
- **A setting, on by default:** "Imposters know each other" in More settings, shown when a round
  can have two (Double trouble, Chaos, or 2 / Auto imposters). Off gives the old rule: neither
  knows the other. Games and rooms saved before it existed read it as on.
- **Secrecy rule, amended on purpose:** an imposter's own card is the only place another
  imposter's id appears before the result (`Card.partnerIds`). Civilians, the shared table screen
  and every other part of an imposter's view stay as before; the secrecy tests check that a
  civilian's view is unchanged when the roles swap, that the card names exactly the partner, and
  that with the setting off neither imposter can tell who the other is.
- **Not in blind mode:** a blind imposter gets a word card and does not know they are an
  imposter, so they never learn of a partner. In Chaos, only the imposters learn that this round
  has two; everyone else still learns the count at the result.

## The country decides which languages are offered

- Bangladesh offers Bangla and English, India offers Hindi and English, and every other country
  (United States, United Kingdom, Canada, Australia, elsewhere) offers English only. Settings shows
  the Language switch only when there is more than one to choose; outside Bangladesh and India it is
  not there at all (`COUNTRY_LANGS`, `langsFor` in `apps/web/src/store/app.ts`).
- The country can be changed later in Settings → Country. Changing it switches the language and the
  packs to that country's own, as on the first launch.
- `setLang` ignores a language the country does not offer, and a phone saved before this rule with
  such a language goes back to its country's own language on the next load.
- English has no Bangla or Banglish words anywhere: the How to play example is now "Pizza", and the
  language hint no longer names other languages.

## A thousand more words per language (12 Dec 2026)

- About 1,000 new words per language, spread over that language's packs: English 592 → 1,592,
  Bangla 687 → 1,689, Hindi 654 → 1,656 (4,937 in all, 35 packs). Free packs grew by about 90 to
  100 words each and premium packs by about 65; existing words were not changed.
- Words are unique within a language across every pack, as the validator requires. Where two packs
  wanted the same word, the newer one gave way.
- Religious festivals and weddings are named only by their customs and objects (Havan, Nikah,
  Dhunuchi Nach, Easter Egg), described plainly, as the festival packs already did. No doctrine,
  no named films, actors, brands or real people. Mild drinking and party words sit only in the
  18+ packs, next to the ones already there.
- New Hindi words also carry an English line in their close word and hints. The game shows the
  game's language, so this changes nothing on screen.

## Fewer steps in a One Phone game (13 Dec 2026, the owner's request)

- Seeing your card: the card is on the pass screen at once (whose turn, who is next). Hold to see,
  then "Hide and pass on". The separate "I'm Rafi" tap is gone: anyone could press it, so it never
  kept a card secret.
- Clues: one screen with the speaking order and one tap, "Everyone has spoken" (the engine's
  `startDiscussion`). Clues are said out loud, so there is no tap per speaker. With a clue timer
  the engine still moves the turn on by itself and the current speaker is marked.
- Secret vote: pick a name and confirm; no "I'm Rafi" tap. Each voter's screen starts empty.
- Result: the card turns over by itself after a short drumroll (also online).
- Last Gasp: the guess box shows at once, under "Give the phone to …".
- A 4-player round went from about 30 taps to about 15. The rules and the engine did not change.
- Voting together is the default (13 Dec 2026, the owner: "it will be on us and there will be two
  options"): the group decides out loud and one tap records who they picked (or nobody, for a
  tie). The secret ballot stays as the second option in game setup. Phones saved before this
  switch to voting together once (store version 2).
- Seeing the cards and the vote on the phone use a list of everyone's names (13 Dec 2026, the
  owner: "the names, then click there, then hold to see, then back, then again all names").
  Tap your name, hold the card, tap Done (or "Not me"), and the names come back, in any order;
  names already done are marked and cannot be tapped again. The secret vote works the same way:
  tap your name, pick, confirm. The engine already accepted any order.

## Talk it out, two imposters in one tap, and the 18+ crazy packs (13 Dec 2026)

The owner sent a screen recording of another party app ("like this, very easy steps, not many")
and asked for two imposters and an 18+ section of crazy, funny words. The mechanics were taken,
not the look: the screens use Lukochuri's own colours, mascot and type.

- **Talk it out** is the first voting option and the default (it replaces "Vote together"). After
  the names list, one screen says who starts and shows everyone round a circle in speaking order,
  with an arrow from the first to the second. The group says a word each and points; then someone
  holds "Who was it?" (just under a second, so a stray tap does nothing) and the answer shows: the
  imposters' names and the secret word with its pack. "Play again" deals the next round at once.
  No typed clues, no discussion timer, no vote screen, no Last Gasp, no scores.
- The engine ends that round: a new host action `showAnswer` (from clues, discussion or vote) goes
  to the result with nobody voted out and marks the round `answerOnly`, which scores 0 for
  everyone. The UI never decides the outcome. The Worker does not accept it (one phone only).
- Talking it out starts with no clue timer and endless rounds (`playSettings`), so no timer moves
  the phases on behind the talk screen and "Play again" never runs out of rounds.
- The secret ballot keeps the full game: clue rounds, discussion, the vote on the phone, the
  result flip, Last Gasp and scores. The old "vote together" screen (one tap for who the group
  picked) is gone, since talking it out does the same without a tap.
- **Setup is one screen**: names in two columns (each with ×, "Add player" focuses the new one,
  Enter adds the next), saved groups, then three tiles above Start: Imposters (a tap switches 1
  and 2), Packs and Rules. Packs and Rules open a sheet from the bottom. Rules has the voting
  style, the mode, imposters, hint, "Imposters know each other", "Imposter never goes first",
  and, for the secret ballot only, rounds, clue rounds, discussion, clue timer and Last Gasp. The
  online lobby keeps its own long settings screen and shares the mode and pack pickers.
- **18+ section**: the packs sheet (and the online lobby) shows the 18+ packs in a section of their
  own, "18+ · Crazy & spicy", with the same "I am 18 or older" switch as Settings when it is off.
- **New 18+ packs**, one per language, premium and adult like the other spicy packs: "Crazy Night
  (18+)" (`en-crazy`, 80 words), "পাগলামি (১৮+)" (`pagla`, 78) and "पागलपन (18+)" (`hi-pagalpan`,
  79). Funny, embarrassing moments of adult life (group chats, weddings, exes, nosy relatives,
  office parties); cheeky but nothing explicit, no anatomy, no drugs; no alcohol in the Bangla pack.
  Three words were taken out after review: a religious official (কাজী অফিস), a weight comment
  (মোটা হয়ে গেছো) and a mild insult (बेवड़ा).

## Three imposters (13 Dec 2026)

- Imposters can be 1, 2, 3 or auto. Three needs 6 players: with fewer the engine deals two (from 4
  players) or one, and says so with the notice `THREE_IMPOSTERS_NEED_6`, as it already did for two.
  Auto still picks two from 7 players and never three; three is only ever chosen on purpose.
- The Imposters tile on Setup cycles 1 → 2 → 3 → 1 with one tap each. Setup warns before Start:
  three with fewer than 6 players, two with fewer than 4, and "Lots of imposters for this many
  players" when there are fewer than two crewmates per imposter plus two (two below 6, three below 8).
- With "Imposters know each other" on (the default), each imposter's card lists the other
  imposters' names, so with three each sees two names. `partnerIds` was already a list, so the
  secrecy rule is unchanged: only an imposter's own card carries it, and no one else's view does.

## "দুষ্টু (১৮+)", a properly adult Bangla pack (13 Dec 2026)

- Asked for by the owner ("Bangla 18+ words like dildo, condom, sex"). `dushtu`, 80 words, premium
  and adult, so it shows only in the 18+ section after "I am 18 or older" is switched on. The spec
  bans sexual words in non-adult packs only; this pack is adult, so sexual words are allowed here.
- Single words and short phrases about adult life: sex, condom, dildo, lingerie, a quickie, the
  emergency pill, a booty call, বাসর রাত, পরকীয়া, চটি গল্প, the গোপন রোগ wall posters. Hints are
  cheeky, never graphic. Consenting adults only: nothing about minors or puberty, nothing without
  consent (no leaked videos), no sex work, no slurs or curse words, no brands (no Viagra).
- The 18+ note now says "Some packs are properly naughty", so nobody switches it on expecting only
  the mild spicy packs.

## The card to see your word fills the screen (13 Dec 2026)

- On one phone, after tapping your name, the whole screen is the card: the name at the top, the
  card filling everything down to "Not me" and "Done", and the word in very large type while you
  hold it. No header on that screen ("Not me" goes back). The online reveal keeps the card shape.
- 14 Dec 2026: the online card fills the screen too (under the header, above "Seen it"). An installed
  app now looks for a new version whenever it comes back on screen and every 5 minutes, because a
  phone that kept the app open never saw the full-screen card after it was published.

## Bangla 18+ packs: only words everyone knows (14 Dec 2026)

- The owner and friends did not know many words: mostly English slang written in Bangla letters.
  Taken out: from দুষ্টু 48 (ফোরপ্লে, ফেটিশ, স্পুনিং, শীৎকার, বুটি কল, থ্রিসাম, হিকি, লঞ্জারি and
  the like), from স্পাইসি 14 (সিচুয়েশনশিপ, ঘোস্টিং, রিবাউন্ড, উইংম্যান, রেড ফ্ল্যাগ…), from পাগলামি
  3 (ফটোবম্ব, ভুলে রিপ্লাই অল, পকেট ডায়াল). দুষ্টু got six easy words (প্রেগন্যান্ট, আন্ডারওয়্যার,
  নাইটি, ডাবল বেড, দরজা লক, রোমান্টিক মুড), so it has 38. Hard close words (what an imposter sees
  in blind mode) were made easy too. The English and Hindi 18+ packs are unchanged.
