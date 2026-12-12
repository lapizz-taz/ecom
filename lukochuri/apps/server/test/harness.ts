// A thin in-memory stand-in for the Durable Object: storage that round-trips through JSON (as
// real storage does), a manual clock, one alarm, and sockets that record what they were sent.

import { catalogFor, DEFAULT_PACK_IDS } from '@lukochuri/content';
import type { PlayerView } from '@lukochuri/engine';
import { RoomCore, type Attachment, type RoomIO, type RoomRecord } from '../src/core';
import type { ClientMessage, ServerMessage } from '../src/protocol';
import { randomHex } from '../src/random';

export class FakeSocket {
  sent: ServerMessage[] = [];
  closed: { code: number; reason: string } | null = null;
  attachment: Attachment | null = null;
  constructor(readonly label: string) {}

  views(): PlayerView[] {
    return this.sent.flatMap((m) => (m.t === 'view' ? [m.view] : []));
  }
  view(): PlayerView {
    const v = this.views().at(-1);
    if (!v) throw new Error(`${this.label} has no view yet`);
    return v;
  }
  errors(): string[] {
    return this.sent.flatMap((m) => (m.t === 'error' ? [m.code] : []));
  }
  welcome(): Extract<ServerMessage, { t: 'welcome' }> {
    const w = this.sent.find((m) => m.t === 'welcome');
    if (!w || w.t !== 'welcome') throw new Error(`${this.label} was not welcomed`);
    return w;
  }
  get id(): string {
    return this.welcome().playerId;
  }
}

export class TestRoom {
  clock = 1_000_000;
  stored: string | null = null;
  alarm: number | null = null;
  sockets: FakeSocket[] = [];
  core: RoomCore<FakeSocket>;

  constructor(readonly code = 'ABCDE') {
    this.core = this.makeCore();
  }

  makeCore(): RoomCore<FakeSocket> {
    const io: RoomIO<FakeSocket> = {
      now: () => this.clock,
      randomHex,
      load: async () => (this.stored ? (JSON.parse(this.stored) as RoomRecord) : null),
      save: async (r) => {
        this.stored = JSON.stringify(r);
      },
      wipe: async () => {
        this.stored = null;
      },
      setAlarm: async (at) => {
        this.alarm = at;
      },
      sockets: () => this.sockets.filter((s) => !s.closed),
      attachment: (s) => s.attachment,
      attach: (s, a) => {
        s.attachment = a;
      },
      send: (s, m) => {
        if (!s.closed) s.sent.push(JSON.parse(JSON.stringify(m)) as ServerMessage);
      },
      close: (s, code, reason) => {
        if (!s.closed) s.closed = { code, reason };
      },
    };
    return new RoomCore(io, catalogFor({ adult: true }), { packIds: [...DEFAULT_PACK_IDS] });
  }

  /** As if the Durable Object was evicted and woke up again: memory gone, storage and sockets kept. */
  hibernate(): void {
    this.core = this.makeCore();
  }

  record(): RoomRecord {
    if (!this.stored) throw new Error('room not stored');
    return JSON.parse(this.stored) as RoomRecord;
  }

  async create(): Promise<this> {
    await this.core.create(this.code);
    return this;
  }

  async join(name: string, token?: string): Promise<FakeSocket> {
    const s = new FakeSocket(name);
    this.sockets.push(s);
    await this.core.onConnect(s, { name, token: token ?? null });
    return s;
  }

  async send(s: FakeSocket, msg: ClientMessage | string): Promise<void> {
    await this.core.onMessage(s, typeof msg === 'string' ? msg : JSON.stringify(msg));
  }

  async act(
    s: FakeSocket,
    action: Extract<ClientMessage, { t: 'action' }>['action'],
  ): Promise<void> {
    await this.send(s, { t: 'action', action });
  }

  /** The socket drops (network gone, tab closed). */
  async drop(s: FakeSocket): Promise<void> {
    s.closed = { code: 1006, reason: 'gone' };
    await this.core.onClose(s);
  }

  /** Move the clock, firing the alarm every time it comes due (as the runtime would). */
  async advance(ms: number): Promise<void> {
    const end = this.clock + ms;
    for (let i = 0; i < 1000; i++) {
      if (this.alarm === null || this.alarm > end) break;
      this.clock = Math.max(this.clock, this.alarm);
      this.alarm = null;
      await this.core.onAlarm();
    }
    this.clock = end;
  }

  open(): FakeSocket[] {
    return this.sockets.filter((s) => !s.closed);
  }
}

/** Joins n players and starts a game; returns the sockets in join order (the first is host). */
export async function startedRoom(
  n: number,
  names?: string[],
): Promise<{ room: TestRoom; s: FakeSocket[] }> {
  const room = await new TestRoom().create();
  const s: FakeSocket[] = [];
  for (let i = 0; i < n; i++) s.push(await room.join(names?.[i] ?? `P${i + 1}`));
  await room.act(s[0]!, { type: 'startGame' });
  return { room, s };
}

export function imposterOf(s: FakeSocket[]): FakeSocket[] {
  return s.filter((x) => x.view().me?.card?.kind === 'imposter');
}

/** Everyone looks at their card, then all clue turns are taken. Ends in discussion. */
export async function toDiscussion(room: TestRoom, s: FakeSocket[]): Promise<void> {
  for (const x of s) await room.act(x, { type: 'revealDone', playerId: x.id });
  for (let guard = 0; guard < 100 && s[0]!.view().phase === 'clues'; guard++) {
    const speaker = s.find((x) => x.view().me?.isMyTurn);
    if (!speaker) throw new Error('no speaker');
    await room.act(speaker, {
      type: 'submitClue',
      playerId: speaker.id,
      text: `clue from ${speaker.label}`,
    });
  }
}
