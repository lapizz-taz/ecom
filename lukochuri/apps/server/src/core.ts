// RoomCore: everything one online room does, apart from the Cloudflare plumbing. The Durable
// Object (room.ts) and the tests (an in-memory adapter) both drive it through RoomIO.
//
// The room never decides a game rule. It turns sockets into engine actions (joins, leaves,
// disconnects, timers, host migration) and sends each socket viewFor() of its own player only.

import {
  applyAction,
  createGame,
  MAX_PLAYERS,
  viewFor,
  type Action,
  type ActionContext,
  type Catalog,
  type GameState,
  type Settings,
} from '@lukochuri/engine';
import { parseCustomPack, toEnginePack, type CustomPack } from '@lukochuri/content';
import {
  CLOSE,
  clientMessage,
  MAX_MESSAGE_BYTES,
  MAX_PACK_BYTES,
  MAX_ROOM_PACKS,
  RATE_LIMIT_PER_SECOND,
  type RoomStatus,
  type ServerErrorCode,
  type ServerMessage,
} from './protocol';

/** The host is replaced after being disconnected this long. */
export const HOST_GRACE_MS = 30_000;
/** A disconnected player keeps their seat this long in the lobby... */
export const LOBBY_SEAT_MS = 60_000;
/** ...and this long once a game has started (a locked phone can come back with its score). */
export const GAME_SEAT_MS = 5 * 60_000;
/** The room is deleted after this long with no message from any player. */
export const ROOM_TTL_MS = 2 * 60 * 60_000;

/** What the room keeps in storage. Seat tokens are secrets: they never leave the server. */
export interface RoomRecord {
  v: 1;
  code: string;
  createdAt: number;
  lastActivity: number;
  game: GameState;
  /** reconnect token -> player id */
  seats: Record<string, string>;
  /** player id -> when they disconnected */
  goneSince: Record<string, number>;
  /** Custom packs the host shared with the room (only the room and the dealt card see words). */
  packs?: CustomPack[];
}

export interface Attachment {
  playerId: string;
}

export interface RoomIO<C> {
  now(): number;
  /** Random hex string of `bytes` bytes. */
  randomHex(bytes: number): string;
  load(): Promise<RoomRecord | null>;
  save(record: RoomRecord): Promise<void>;
  wipe(): Promise<void>;
  setAlarm(at: number | null): Promise<void>;
  /** Open sockets of this room. */
  sockets(): C[];
  attachment(socket: C): Attachment | null;
  attach(socket: C, attachment: Attachment): void;
  send(socket: C, message: ServerMessage): void;
  close(socket: C, code: number, reason: string): void;
}

export interface JoinRequest {
  name: string;
  token?: string | null;
}

export class RoomCore<C> {
  private record: RoomRecord | null = null;
  private loaded = false;
  /** When a phase timer was tried and refused, so the alarm does not spin on it. */
  private timerTried: number | null = null;
  private recent = new WeakMap<object, number[]>();
  private limited = new WeakMap<object, number>();

  constructor(
    private readonly io: RoomIO<C>,
    private readonly catalog: Catalog,
    /** Settings a new room starts with (the default packs). The host can change them. */
    private readonly defaults: Partial<Settings> = {},
  ) {}

  private async ready(): Promise<RoomRecord | null> {
    if (!this.loaded) {
      this.record = await this.io.load();
      this.loaded = true;
    }
    return this.record;
  }

  // -------------------------------------------------------------------------
  // HTTP side

  /** Creates the room. False if a room with this code already exists. */
  async create(code: string): Promise<boolean> {
    if (await this.ready()) return false;
    const now = this.io.now();
    const seed = parseInt(this.io.randomHex(4), 16) >>> 0;
    this.record = {
      v: 1,
      code,
      createdAt: now,
      lastActivity: now,
      game: createGame({ id: code, seed, createdAt: now, online: true, settings: this.defaults }),
      seats: {},
      goneSince: {},
    };
    await this.commit(false);
    return true;
  }

  async status(): Promise<RoomStatus> {
    const r = await this.ready();
    if (!r) return { exists: false, full: false, started: false, players: 0 };
    return {
      exists: true,
      full: r.game.players.length >= MAX_PLAYERS,
      started: r.game.phase !== 'lobby',
      players: r.game.players.length,
    };
  }

  // -------------------------------------------------------------------------
  // Sockets

  async onConnect(socket: C, join: JoinRequest): Promise<void> {
    const r = await this.ready();
    if (!r)
      return this.refuse(socket, 'ROOM_NOT_FOUND', 'No room with this code.', CLOSE.NOT_FOUND);
    const now = this.io.now();
    const seatId = join.token ? r.seats[join.token] : undefined;
    const seat = seatId ? r.game.players.find((p) => p.id === seatId) : undefined;

    if (seat && join.token) {
      // The same player again (refresh, locked screen, a new tab): take the seat back.
      for (const other of this.socketsOf(seat.id)) {
        this.io.close(other, CLOSE.REPLACED, 'Opened somewhere else.');
      }
      this.io.attach(socket, { playerId: seat.id });
      delete r.goneSince[seat.id];
      r.lastActivity = now;
      this.apply({ type: 'playerReconnected', playerId: seat.id }, now);
      this.io.send(socket, { t: 'welcome', code: r.code, playerId: seat.id, token: join.token });
      await this.commit(true);
      return;
    }

    if (r.game.players.length >= MAX_PLAYERS) {
      return this.refuse(
        socket,
        'ROOM_FULL',
        `This room already has ${MAX_PLAYERS} players.`,
        CLOSE.FULL,
      );
    }
    const playerId = this.io.randomHex(8);
    const result = applyAction(
      r.game,
      { type: 'addPlayer', id: playerId, name: String(join.name ?? '') },
      { now, catalog: this.roomCatalog() },
    );
    if (!result.ok) {
      return this.refuse(socket, result.error.code, result.error.message, CLOSE.INVALID_NAME);
    }
    r.game = result.state;
    const token = this.io.randomHex(16);
    r.seats[token] = playerId;
    r.lastActivity = now;
    this.io.attach(socket, { playerId });
    this.io.send(socket, { t: 'welcome', code: r.code, playerId, token });
    await this.commit(true);
  }

  async onMessage(socket: C, raw: string | ArrayBuffer): Promise<void> {
    const now = this.io.now();
    if (!this.allow(socket, now)) {
      return this.error(socket, 'RATE_LIMITED', 'Too many messages. Slow down a little.', now);
    }
    const size = typeof raw === 'string' ? raw.length : raw.byteLength;
    if (size > MAX_PACK_BYTES) {
      return this.error(socket, 'MESSAGE_TOO_BIG', 'That message is too big.');
    }
    const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
    // Only a custom pack may be bigger than an ordinary message.
    if (size > MAX_MESSAGE_BYTES && !text.startsWith('{"t":"pack"')) {
      return this.error(socket, 'MESSAGE_TOO_BIG', 'That message is too big.');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return this.error(socket, 'BAD_MESSAGE', 'Not JSON.');
    }
    const msg = clientMessage.safeParse(parsed);
    if (!msg.success) return this.error(socket, 'BAD_MESSAGE', 'Unknown or malformed message.');
    if (msg.data.t === 'ping') return this.io.send(socket, { t: 'pong' });

    const r = await this.ready();
    if (!r)
      return this.refuse(socket, 'ROOM_NOT_FOUND', 'No room with this code.', CLOSE.NOT_FOUND);
    const playerId = this.io.attachment(socket)?.playerId;
    if (!playerId || !r.game.players.some((p) => p.id === playerId)) {
      return this.error(socket, 'NOT_JOINED', 'You are not in this room.');
    }

    r.lastActivity = now;
    if (msg.data.t === 'pack') return this.addPack(socket, playerId, msg.data.pack);
    const result = applyAction(r.game, msg.data.action as Action, {
      now,
      actorId: playerId,
      catalog: this.roomCatalog(),
    });
    if (!result.ok) {
      this.io.send(socket, { t: 'error', code: result.error.code, message: result.error.message });
      // Activity still counts, even when the action was refused.
      await this.io.save(r);
      return;
    }
    r.game = result.state;
    this.timerTried = null;
    const action = msg.data.action;
    if (action.type === 'removePlayer' && action.playerId === playerId) {
      // Left on purpose.
      this.io.close(socket, CLOSE.LEFT, 'You left the room.');
      return this.commit(true, socket);
    }
    await this.commit(true);
  }

  async onClose(socket: C): Promise<void> {
    const playerId = this.io.attachment(socket)?.playerId;
    if (!playerId) return;
    // The seat is still open on another socket (it was taken over): nothing changed.
    if (this.socketsOf(playerId).some((s) => s !== socket)) return;
    const r = await this.ready();
    if (!r) return;
    const player = r.game.players.find((p) => p.id === playerId);
    if (!player || !player.connected) return;
    const now = this.io.now();
    r.goneSince[playerId] = now;
    this.apply({ type: 'playerDisconnected', playerId }, now);
    await this.commit(true, socket);
  }

  // -------------------------------------------------------------------------
  // The alarm: phase timers, host migration, seats given up, expiry.

  async onAlarm(): Promise<void> {
    const r = await this.ready();
    if (!r) return;
    const now = this.io.now();

    if (now >= r.lastActivity + ROOM_TTL_MS) return this.destroy('ROOM_EXPIRED', CLOSE.EXPIRED);

    let changed = false;
    const g = () => r.game;

    // 1. A phase timer ran out.
    const ends = g().phaseEndsAt;
    if (ends !== undefined && !g().paused && now >= ends && this.timerTried !== ends) {
      if (this.apply({ type: 'timeUp' }, now)) changed = true;
      else this.timerTried = ends;
    }

    // 2. Seats given up after a long disconnect.
    const seatMs = g().phase === 'lobby' ? LOBBY_SEAT_MS : GAME_SEAT_MS;
    for (const [id, since] of Object.entries(r.goneSince)) {
      const p = g().players.find((x) => x.id === id);
      if (!p || p.connected) {
        delete r.goneSince[id];
        continue;
      }
      if (now >= since + seatMs) {
        delete r.goneSince[id];
        if (this.apply({ type: 'removePlayer', playerId: id }, now)) changed = true;
      }
    }

    // 3. The host has been gone 30 seconds: the longest-connected player takes over.
    const host = g().players.find((p) => p.isHost);
    const since = host ? r.goneSince[host.id] : undefined;
    if (
      host &&
      !host.connected &&
      since !== undefined &&
      now >= since + HOST_GRACE_MS &&
      g().players.some((p) => p.connected && p.id !== host.id)
    ) {
      if (this.apply({ type: 'transferHost' }, now)) changed = true;
    }

    if (changed) {
      this.timerTried = null;
      await this.commit(true);
    } else {
      await this.schedule();
    }
  }

  // -------------------------------------------------------------------------

  /** The built-in packs and the custom packs this room was given. */
  private roomCatalog(): Catalog {
    const custom = this.record?.packs ?? [];
    if (custom.length === 0) return this.catalog;
    return { packs: [...this.catalog.packs, ...custom.map(toEnginePack)] };
  }

  /**
   * The host shares a custom pack (before a game, or between games). The same id replaces the
   * old copy. With three already, one not chosen in the settings makes room.
   */
  private async addPack(socket: C, playerId: string, input: unknown): Promise<void> {
    const r = this.record as RoomRecord;
    const g = r.game;
    const host = g.players.find((p) => p.id === playerId)?.isHost;
    const pack = parseCustomPack(input);
    if (!host || (g.phase !== 'lobby' && g.phase !== 'gameOver') || !pack) {
      await this.io.save(r);
      return this.error(socket, 'PACK_REFUSED', 'Only the host can add a pack, before the game.');
    }
    let packs = (r.packs ?? []).filter((p) => p.id !== pack.id);
    if (packs.length >= MAX_ROOM_PACKS) {
      const spare = packs.find((p) => !g.settings.packIds.includes(p.id));
      if (!spare) {
        await this.io.save(r);
        return this.error(socket, 'PACK_LIMIT', `A room can use ${MAX_ROOM_PACKS} custom packs.`);
      }
      packs = packs.filter((p) => p !== spare);
    }
    r.packs = [...packs, pack];
    await this.commit(true);
  }

  /** What every phone may know about the room's custom packs: names and sizes, no words. */
  private roomPacks() {
    return (this.record?.packs ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      emoji: p.emoji,
      words: p.words.length,
    }));
  }

  /** Applies a system action (no actor). Returns whether the game changed. */
  private apply(action: Action, now: number, extra: Partial<ActionContext> = {}): boolean {
    const r = this.record as RoomRecord;
    const result = applyAction(r.game, action, { now, catalog: this.roomCatalog(), ...extra });
    if (!result.ok) return false;
    r.game = result.state;
    return true;
  }

  /** Save, drop seats of players who are gone, send every socket its view, set the alarm. */
  private async commit(broadcast: boolean, skip?: C): Promise<void> {
    const r = this.record as RoomRecord;
    if (r.game.players.length === 0 && r.game.joinCounter > 0) {
      // Everyone has left: the room goes, and its code is free again.
      return this.destroy('ROOM_EXPIRED', CLOSE.EXPIRED);
    }
    const ids = new Set(r.game.players.map((p) => p.id));
    for (const [token, id] of Object.entries(r.seats)) {
      if (!ids.has(id)) delete r.seats[token];
    }
    for (const id of Object.keys(r.goneSince)) if (!ids.has(id)) delete r.goneSince[id];

    await this.io.save(r);

    for (const socket of this.io.sockets()) {
      if (socket === skip) continue;
      const playerId = this.io.attachment(socket)?.playerId;
      if (!playerId) continue;
      if (!ids.has(playerId)) {
        // Left, removed by the host, or the seat was given up.
        this.io.close(socket, CLOSE.REMOVED, 'You are no longer in this room.');
        continue;
      }
      if (broadcast) {
        this.io.send(socket, {
          t: 'view',
          view: viewFor(r.game, playerId),
          serverTime: this.io.now(),
          packs: this.roomPacks(),
        });
      }
    }
    await this.schedule();
  }

  private async schedule(): Promise<void> {
    const r = this.record;
    if (!r) return this.io.setAlarm(null);
    const g = r.game;
    const times: number[] = [r.lastActivity + ROOM_TTL_MS];
    if (g.phaseEndsAt !== undefined && !g.paused && this.timerTried !== g.phaseEndsAt) {
      times.push(g.phaseEndsAt);
    }
    const seatMs = g.phase === 'lobby' ? LOBBY_SEAT_MS : GAME_SEAT_MS;
    for (const [id, since] of Object.entries(r.goneSince)) {
      times.push(since + seatMs);
      if (g.players.some((p) => p.id === id && p.isHost)) times.push(since + HOST_GRACE_MS);
    }
    await this.io.setAlarm(Math.min(...times));
  }

  private async destroy(code: ServerErrorCode, closeCode: number): Promise<void> {
    for (const socket of this.io.sockets()) {
      this.io.send(socket, { t: 'error', code, message: 'This room has closed.' });
      this.io.close(socket, closeCode, 'Room closed.');
    }
    this.record = null;
    await this.io.setAlarm(null);
    await this.io.wipe();
  }

  private socketsOf(playerId: string): C[] {
    return this.io.sockets().filter((s) => this.io.attachment(s)?.playerId === playerId);
  }

  private refuse(socket: C, code: ServerErrorCode, message: string, closeCode: number): void {
    this.io.send(socket, { t: 'error', code, message });
    this.io.close(socket, closeCode, message.slice(0, 120));
  }

  private error(socket: C, code: ServerErrorCode, message: string, now?: number): void {
    if (code === 'RATE_LIMITED' && now !== undefined) {
      // Say it at most once a second; the extra messages are dropped quietly.
      const last = this.limited.get(socket as object) ?? -Infinity;
      if (now - last < 1000) return;
      this.limited.set(socket as object, now);
    }
    this.io.send(socket, { t: 'error', code, message });
  }

  /** At most RATE_LIMIT_PER_SECOND messages in any one second, per socket. */
  private allow(socket: C, now: number): boolean {
    const key = socket as object;
    const times = (this.recent.get(key) ?? []).filter((t) => now - t < 1000);
    if (times.length >= RATE_LIMIT_PER_SECOND) {
      this.recent.set(key, times);
      return false;
    }
    times.push(now);
    this.recent.set(key, times);
    return true;
  }
}
