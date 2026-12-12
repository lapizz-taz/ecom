// A scripted client: creates a room over HTTP, joins four players over WebSockets, plays one full
// round (one player refreshes in the middle and takes the same seat back), and checks each step.
//   npm run dev -w @lukochuri/server        (wrangler dev on :8787)
//   npm run play -w @lukochuri/server       (SERVER_URL=... to point elsewhere)

import type { PlayerView } from '@lukochuri/engine';
import type { ClientAction, RoomStatus, ServerMessage } from '../src/protocol';

const BASE = (process.env.SERVER_URL ?? 'http://localhost:8787').replace(/\/$/, '');
const WS_BASE = BASE.replace(/^http/, 'ws');

function check(ok: unknown, what: string): void {
  if (!ok) throw new Error(`FAILED: ${what}`);
  console.log(`  ok  ${what}`);
}

class Client {
  ws!: WebSocket;
  messages: ServerMessage[] = [];
  playerId = '';
  token = '';
  private waiters: (() => void)[] = [];

  constructor(
    readonly name: string,
    readonly code: string,
  ) {}

  async connect(token?: string): Promise<this> {
    const url = `${WS_BASE}/ws/${this.code}?name=${encodeURIComponent(this.name)}${token ? `&token=${token}` : ''}`;
    this.ws = new WebSocket(url);
    this.ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data)) as ServerMessage;
      this.messages.push(m);
      if (m.t === 'welcome') {
        this.playerId = m.playerId;
        this.token = m.token;
      }
      for (const w of this.waiters.splice(0)) w();
    });
    await this.until(() => this.messages.some((m) => m.t === 'view'), 'first view');
    return this;
  }

  view(): PlayerView {
    const v = this.messages.findLast((m) => m.t === 'view');
    if (!v || v.t !== 'view') throw new Error(`${this.name}: no view`);
    return v.view;
  }

  act(action: ClientAction): void {
    this.ws.send(JSON.stringify({ t: 'action', action }));
  }

  async until(test: () => boolean, what: string, ms = 5000): Promise<void> {
    const end = Date.now() + ms;
    while (!test()) {
      if (Date.now() > end) throw new Error(`${this.name}: timed out waiting for ${what}`);
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
        setTimeout(resolve, 100);
      });
    }
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      this.ws.addEventListener('close', () => resolve());
      this.ws.close();
    });
  }
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, init);
  return (await res.json()) as T;
}

async function main(): Promise<void> {
  console.log(`Lukochuri room server at ${BASE}`);

  const missing = await json<RoomStatus>('/api/rooms/ZZZZZ');
  check(!missing.exists, 'an unknown code does not exist');

  const { code } = await json<{ code: string }>('/api/rooms', { method: 'POST' });
  check(/^[ABCDEFGHJKMNPQRSTUVWXYZ]{5}$/.test(code), `created room ${code}`);
  const fresh = await json<RoomStatus>(`/api/rooms/${code.toLowerCase()}`);
  check(fresh.exists && !fresh.started && !fresh.full, 'status: exists, not started, not full');

  const names = ['Rafi', 'তাসনিম', 'Mitu', 'Joy'];
  const players: Client[] = [];
  for (const n of names) players.push(await new Client(n, code).connect());
  const host = players[0]!;
  check(host.view().me?.isHost, 'the first player is host');
  check(new Set(players.map((p) => p.token)).size === 4, 'each player got their own token');
  await host.until(() => host.view().players.length === 4, 'four players');
  check(
    host
      .view()
      .players.map((p) => p.name)
      .join(',') === names.join(','),
    'everyone sees all four names',
  );

  host.ws.send('{"t":"ping"}');
  await host.until(() => host.messages.some((m) => m.t === 'pong'), 'pong');
  check(true, 'ping is answered with pong');

  host.act({ type: 'startGame' });
  for (const p of players) await p.until(() => p.view().phase === 'reveal', 'reveal');
  check(true, 'the game started for everyone');
  const started = await json<RoomStatus>(`/api/rooms/${code}`);
  check(started.started, 'status: started');

  const imposters = players.filter((p) => p.view().me?.card?.kind === 'imposter');
  const civilians = players.filter((p) => p.view().me?.card?.kind === 'word');
  check(imposters.length === 1 && civilians.length === 3, 'one imposter card, three word cards');
  const word = civilians[0]!.view().me!.card!;
  const imp = imposters[0]!;
  if (word.kind === 'word' && word.word.en) {
    check(
      !JSON.stringify(imp.messages).includes(word.word.en),
      'the imposter never received the word',
    );
  }

  // A player refreshes in the middle of the round and takes the same seat back.
  const refresher = civilians[1]!;
  const seat = refresher.playerId;
  await refresher.close();
  await host.until(
    () => host.view().players.find((p) => p.id === seat)?.connected === false,
    'disconnect seen',
  );
  check(true, `${refresher.name} dropped; others see them offline`);
  const again = await new Client(refresher.name, code).connect(refresher.token);
  check(again.playerId === seat, `${refresher.name} came back to the same seat`);
  check(again.view().me?.card?.kind === 'word', 'with the same card');
  players[players.indexOf(refresher)] = again;

  for (const p of players) p.act({ type: 'revealDone', playerId: p.playerId });
  await host.until(() => host.view().phase === 'clues', 'clues');
  check(true, 'everyone looked at their card');

  for (let turn = 0; turn < 8; turn++) {
    if (host.view().phase !== 'clues') break;
    const speakerId = host.view().round?.currentSpeakerId;
    const speaker = players.find((p) => p.playerId === speakerId);
    if (!speaker) throw new Error('no speaker');
    await speaker.until(() => !!speaker.view().me?.isMyTurn, 'my turn');
    const before = host.view().round?.clueTurn;
    speaker.act({
      type: 'submitClue',
      playerId: speaker.playerId,
      text: `<b>clue</b> ${turn + 1}`,
    });
    await host.until(
      () => host.view().round?.clueTurn !== before || host.view().phase !== 'clues',
      'next clue',
    );
  }
  await host.until(() => host.view().phase === 'discussion', 'discussion');
  check(
    host.view().round?.clues.every((c) => !c.text?.includes('<')),
    'all 8 clues given, HTML stripped',
  );

  host.act({ type: 'endDiscussion' });
  await host.until(() => host.view().phase === 'vote', 'vote');
  for (const p of players) {
    const target = p === imp ? players.find((x) => x !== imp)! : imp;
    p.act({ type: 'castVote', voterId: p.playerId, targetId: target.playerId });
  }
  await host.until(() => host.view().phase === 'result', 'result');
  check(host.view().round?.outcome?.eliminatedId === imp.playerId, 'the imposter was voted out');

  host.act({ type: 'advance' });
  await imp.until(() => imp.view().phase === 'lastGasp' && !!imp.view().me?.canGuess, 'last gasp');
  imp.act({ type: 'submitLastGasp', guess: 'no idea' });
  await host.until(() => host.view().phase === 'scoreboard', 'scoreboard');
  const scores = host.view().players.map((p) => `${p.name} ${p.score}`);
  check(
    host.view().players.every((p) => p.score === (p.id === imp.playerId ? 0 : 2)),
    `scored: ${scores.join(', ')}`,
  );
  const word2 = host.view().round?.outcome?.word;
  check(!!word2, `the word is public now: ${word2?.en} / ${word2?.bn}`);

  for (const p of players) await p.close();
  console.log('\nOne full round played over the network. All checks passed.');
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
