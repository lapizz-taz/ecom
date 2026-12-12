// The online protocol between a phone and its room. Shared by the server and the web app.
// Client -> server: { t: 'action', action } | { t: 'ping' }. Server -> client: one of
// ServerMessage. Every client message is checked here before the engine sees it; the engine
// then checks the rules (phase, turn, who may do what).

import { z } from 'zod';
import type { ErrorCode, PlayerView } from '@lukochuri/engine';

/** 5 letters from an alphabet without look-alikes (no I, L, O). */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 5;
export const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/** A message bigger than this is refused before it is parsed. */
export const MAX_MESSAGE_BYTES = 4096;
/** A custom pack message may be bigger: up to 150 words in two languages. */
export const MAX_PACK_BYTES = 64 * 1024;
/** Custom packs a room keeps at once. */
export const MAX_ROOM_PACKS = 3;
/** Per socket: at most this many messages in any one second. */
export const RATE_LIMIT_PER_SECOND = 10;

export function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isRoomCode(code: string): boolean {
  return CODE_PATTERN.test(code);
}

// Raw lengths are capped generously here; the engine cuts names to 16 and clues to 40 characters
// after stripping HTML.
const id = z.string().min(1).max(64);
const text = z.string().max(200);

/**
 * The actions a phone may send. System actions (joining, connection changes, timers, automatic
 * host migration) and the one-phone quick vote are not here: only the room sends those.
 */
export const clientAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('removePlayer'), playerId: id }).strict(),
  z.object({ type: z.literal('renamePlayer'), playerId: id, name: text }).strict(),
  z.object({ type: z.literal('updateSettings'), settings: z.record(z.unknown()) }).strict(),
  z.object({ type: z.literal('startGame') }).strict(),
  z.object({ type: z.literal('revealDone'), playerId: id }).strict(),
  z.object({ type: z.literal('nextClue') }).strict(),
  z.object({ type: z.literal('submitClue'), playerId: id, text }).strict(),
  z.object({ type: z.literal('startDiscussion') }).strict(),
  z.object({ type: z.literal('endDiscussion') }).strict(),
  z.object({ type: z.literal('castVote'), voterId: id, targetId: id }).strict(),
  z.object({ type: z.literal('advance') }).strict(),
  z.object({ type: z.literal('submitLastGasp'), guess: text, playerId: id.optional() }).strict(),
  z.object({ type: z.literal('nextRound') }).strict(),
  z.object({ type: z.literal('endGame') }).strict(),
  z.object({ type: z.literal('playAgain') }).strict(),
  z.object({ type: z.literal('transferHost'), playerId: id }).strict(),
]);
export type ClientAction = z.infer<typeof clientAction>;

export const clientMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('action'), action: clientAction }).strict(),
  z.object({ t: z.literal('ping') }).strict(),
  /** The host shares one of their custom packs with the room (checked by the room). */
  z.object({ t: z.literal('pack'), pack: z.unknown() }).strict(),
]);
export type ClientMessage = z.infer<typeof clientMessage>;

/** Errors from the room itself; the engine's own codes come through as they are. */
export type RoomErrorCode =
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_EXPIRED'
  | 'BAD_MESSAGE'
  | 'MESSAGE_TOO_BIG'
  | 'RATE_LIMITED'
  | 'NOT_JOINED'
  | 'PACK_REFUSED'
  | 'PACK_LIMIT';

/** A custom pack the room has, as every phone may see it (no words). */
export interface RoomPack {
  id: string;
  name: string;
  emoji: string;
  words: number;
}

export type ServerErrorCode = RoomErrorCode | ErrorCode;

export type ServerMessage =
  /** Sent once a socket has a seat. Keep the token (per room) to take the same seat back. */
  | { t: 'welcome'; code: string; playerId: string; token: string }
  /** After every change: this player's own view, and the server's clock for timers. */
  | { t: 'view'; view: PlayerView; serverTime: number; packs: RoomPack[] }
  | { t: 'error'; code: ServerErrorCode; message: string }
  | { t: 'pong' };

/** WebSocket close codes the room uses (4000-4999 are free for applications). */
export const CLOSE = {
  /** The player left the room themselves. */
  LEFT: 1000,
  EXPIRED: 4000,
  /** The same seat was opened on another tab or phone. */
  REPLACED: 4001,
  /** The host removed the player, or their seat was given up after a long disconnect. */
  REMOVED: 4003,
  NOT_FOUND: 4004,
  INVALID_NAME: 4005,
  FULL: 4009,
} as const;

/** GET /api/rooms/:code */
export interface RoomStatus {
  exists: boolean;
  full: boolean;
  started: boolean;
  players: number;
}
