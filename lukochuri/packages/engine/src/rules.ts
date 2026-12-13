// Round rules: dealing, phase transitions, timers, vote tallying and pausing.
// Every function here mutates a draft GameState that applyAction cloned first.

import {
  CHAOS_MIN_FOR_TWO,
  LAST_GASP_SEC,
  MAX_IMPOSTER_STREAK,
  MIN_PLAYERS,
  MIN_PLAYERS_FOR_TWO,
  AUTO_TWO_FROM,
  MIN_PLAYERS_FOR_THREE,
} from './settings';
import { Rng } from './rng';
import { scoreRound } from './scoring';
import type { Catalog, GameError, GameState, Notice, Phase, Player, Round, Word } from './types';

export const ROUND_PHASES: readonly Phase[] = [
  'reveal',
  'clues',
  'discussion',
  'vote',
  'revote',
  'result',
  'lastGasp',
];

export function err(code: GameError['code'], message: string): GameError {
  return { code, message };
}

export function findPlayer(s: GameState, id: string): Player | undefined {
  return s.players.find((p) => p.id === id);
}

export function activePlayers(s: GameState): Player[] {
  return s.players.filter((p) => !p.spectator);
}

export function connectedActive(s: GameState): Player[] {
  return s.players.filter((p) => !p.spectator && p.connected);
}

export function isActive(s: GameState, id: string): boolean {
  const p = findPlayer(s, id);
  return !!p && !p.spectator;
}

export function inRound(s: GameState): boolean {
  return ROUND_PHASES.includes(s.phase);
}

// ---------------------------------------------------------------------------
// Host

/** The connected player who has been connected the longest (ties: who joined first). */
export function pickHost(s: GameState, exceptId?: string): Player | undefined {
  const candidates = s.players.filter((p) => p.id !== exceptId);
  const pool = candidates.some((p) => p.connected)
    ? candidates.filter((p) => p.connected)
    : candidates;
  return pool
    .slice()
    .sort((a, b) => a.connectedSince - b.connectedSince || a.joinedAt - b.joinedAt)[0];
}

export function setHost(s: GameState, id: string): void {
  for (const p of s.players) p.isHost = p.id === id;
}

export function ensureHost(s: GameState): void {
  if (s.players.length === 0 || s.players.some((p) => p.isHost)) return;
  const next = pickHost(s);
  if (next) setHost(s, next.id);
}

// ---------------------------------------------------------------------------
// Words

export interface WordEntry {
  word: Word;
  pack: Round['pack'];
}

export function deckKey(packId: string, wordId: string): string {
  return `${packId}/${wordId}`;
}

export function indexCatalog(catalog: Catalog): Map<string, WordEntry> {
  const index = new Map<string, WordEntry>();
  for (const pack of catalog.packs) {
    const info = { id: pack.id, name: pack.name, emoji: pack.emoji };
    for (const word of pack.words) index.set(deckKey(pack.id, word.id), { word, pack: info });
  }
  return index;
}

/** The deck keys for the chosen packs (blind mode: only words that have a close word). */
export function buildDeckKeys(s: GameState, catalog: Catalog): string[] {
  const keys: string[] = [];
  for (const pack of catalog.packs) {
    if (!s.settings.packIds.includes(pack.id)) continue;
    for (const word of pack.words) {
      if (s.settings.mode === 'blind' && !word.close) continue;
      keys.push(deckKey(pack.id, word.id));
    }
  }
  return keys;
}

function drawWord(
  s: GameState,
  rng: Rng,
  index: Map<string, WordEntry>,
): { key: string; entry: WordEntry; reshuffled: boolean } | null {
  let reshuffled = false;
  for (let tries = 0; tries <= s.deck.length; tries++) {
    if (s.deckPos >= s.deck.length) {
      if (s.deck.length === 0) return null;
      const last = s.deck[s.deck.length - 1];
      s.deck = rng.shuffle(s.deck);
      // Never deal the same word twice in a row across a reshuffle.
      if (s.deck.length > 1 && s.deck[0] === last) {
        [s.deck[0], s.deck[1]] = [s.deck[1] as string, s.deck[0] as string];
      }
      s.deckPos = 0;
      reshuffled = true;
    }
    const key = s.deck[s.deckPos++] as string;
    const entry = index.get(key);
    if (entry) return { key, entry, reshuffled };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dealing

function imposterCountFor(s: GameState, players: number, rng: Rng): [number, Notice[]] {
  const { mode, imposterCount } = s.settings;
  if (mode === 'chaos') {
    return [players >= CHAOS_MIN_FOR_TWO && rng.next() < 0.5 ? 2 : 1, []];
  }
  if (imposterCount === 'auto') return [players >= AUTO_TWO_FROM ? 2 : 1, []];
  if (imposterCount === 3) {
    if (players >= MIN_PLAYERS_FOR_THREE) return [3, []];
    return [players >= MIN_PLAYERS_FOR_TWO ? 2 : 1, ['THREE_IMPOSTERS_NEED_6']];
  }
  if (imposterCount === 2) {
    return players >= MIN_PLAYERS_FOR_TWO ? [2, []] : [1, ['TWO_IMPOSTERS_NEED_4']];
  }
  return [1, []];
}

/** Picks imposters: nobody more than MAX_IMPOSTER_STREAK rounds in a row, otherwise uniform. */
function pickImposters(candidates: Player[], count: number, rng: Rng): string[] {
  const eligible = candidates.filter((p) => p.stats.imposterStreak < MAX_IMPOSTER_STREAK);
  const pool = eligible.length >= count ? eligible : candidates;
  return rng.sample(pool, count).map((p) => p.id);
}

/**
 * Deals a new round: spectators join, a word is drawn, imposters and the speaking order are
 * chosen. Moves the game to 'reveal'.
 */
export function dealRound(s: GameState, catalog: Catalog | undefined): GameError | null {
  if (!catalog) return err('NO_CATALOG', 'The word packs are needed to deal a round.');
  const index = indexCatalog(catalog);
  for (const p of s.players) p.spectator = false;
  const players = connectedActive(s);
  if (players.length < MIN_PLAYERS) {
    return err('NOT_ENOUGH_PLAYERS', `At least ${MIN_PLAYERS} connected players are needed.`);
  }

  const rng = new Rng(s.rngState);
  const drawn = drawWord(s, rng, index);
  if (!drawn) return err('NO_WORDS', 'The chosen packs have no words.');

  const [count, notices] = imposterCountFor(s, players.length, rng);
  const imposterIds = pickImposters(players, count, rng);
  for (const p of activePlayers(s)) {
    if (imposterIds.includes(p.id)) {
      p.stats.imposterStreak += 1;
      p.stats.timesImposter += 1;
    } else {
      p.stats.imposterStreak = 0;
    }
  }

  let order = rng.shuffle(players.map((p) => p.id));
  if (s.settings.imposterNeverFirst && imposterIds.includes(order[0] as string)) {
    const firstCivilian = order.findIndex((id) => !imposterIds.includes(id));
    order = order.slice(firstCivilian).concat(order.slice(0, firstCivilian));
  }

  s.round = {
    index: s.round ? s.round.index + 1 : 0,
    number: s.roundsPlayed + 1,
    wordId: drawn.key,
    word: drawn.entry.word,
    pack: drawn.entry.pack,
    imposterIds,
    order,
    clueTurn: 0,
    clues: [],
    revealed: [],
    votes: {},
    deltas: {},
    notices,
    ...(drawn.reshuffled ? { deckReshuffled: true } : {}),
  };
  s.rngState = rng.state;
  s.phase = 'reveal';
  s.phaseEndsAt = undefined;
  s.paused = false;
  return null;
}

// ---------------------------------------------------------------------------
// Timers

export function phaseSeconds(s: GameState): number {
  switch (s.phase) {
    case 'clues':
      return s.settings.clueTimerSec;
    case 'discussion':
      return s.settings.discussionSec;
    case 'vote':
    case 'revote':
      return s.settings.voteSec;
    case 'lastGasp':
      return LAST_GASP_SEC;
    default:
      return 0;
  }
}

export function startPhaseTimer(s: GameState, now: number): void {
  const sec = phaseSeconds(s);
  s.phaseEndsAt = sec > 0 && !s.paused ? now + sec * 1000 : undefined;
}

// ---------------------------------------------------------------------------
// Clues

export function isGhost(s: GameState): boolean {
  return s.settings.mode === 'ghostRound';
}

export function totalClueTurns(s: GameState, round: Round): number {
  return isGhost(s) ? s.settings.clueRounds : round.order.length * s.settings.clueRounds;
}

export function currentSpeaker(s: GameState, round: Round): string | null {
  if (isGhost(s) || round.order.length === 0) return null;
  if (round.clueTurn >= totalClueTurns(s, round)) return null;
  return round.order[round.clueTurn % round.order.length] ?? null;
}

export function currentClueRound(s: GameState, round: Round): number {
  if (isGhost(s)) return Math.min(round.clueTurn, s.settings.clueRounds - 1) + 1;
  if (round.order.length === 0) return 1;
  return Math.min(Math.floor(round.clueTurn / round.order.length), s.settings.clueRounds - 1) + 1;
}

/** Skips speakers who are disconnected, then starts the turn or moves to discussion. */
function settleClueTurn(s: GameState, round: Round, now: number): void {
  const total = totalClueTurns(s, round);
  if (!isGhost(s)) {
    while (round.clueTurn < total) {
      const speaker = currentSpeaker(s, round);
      if (speaker && findPlayer(s, speaker)?.connected) break;
      round.clueTurn += 1;
    }
  }
  if (round.clueTurn >= total) enterDiscussion(s, now);
  else startPhaseTimer(s, now);
}

export function enterClues(s: GameState, round: Round, now: number): void {
  s.phase = 'clues';
  round.clueTurn = 0;
  settleClueTurn(s, round, now);
}

export function advanceClue(s: GameState, round: Round, now: number): void {
  round.clueTurn += 1;
  settleClueTurn(s, round, now);
}

export function enterDiscussion(s: GameState, now: number): void {
  s.phase = 'discussion';
  startPhaseTimer(s, now);
}

export function enterVote(s: GameState, round: Round, now: number): void {
  s.phase = 'vote';
  round.votes = {};
  delete round.revoteCandidates;
  delete round.firstVotes;
  startPhaseTimer(s, now);
}

// ---------------------------------------------------------------------------
// Votes

/** Players who may be voted for now. */
export function voteTargets(s: GameState, round: Round): string[] {
  if (s.phase === 'revote' && round.revoteCandidates) return round.revoteCandidates;
  return activePlayers(s).map((p) => p.id);
}

export function tally(s: GameState, round: Round, now: number): void {
  const targets = voteTargets(s, round);
  const counts = new Map<string, number>();
  for (const target of Object.values(round.votes)) {
    if (!targets.includes(target)) continue;
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  const top = Math.max(0, ...counts.values());
  const leaders = top === 0 ? [] : [...counts].filter(([, n]) => n === top).map(([id]) => id);

  if (leaders.length === 1) return enterResult(s, round, leaders[0] as string);
  if (leaders.length > 1 && s.phase === 'vote') {
    s.phase = 'revote';
    round.firstVotes = round.votes;
    round.votes = {};
    round.revoteCandidates = leaders;
    startPhaseTimer(s, now);
    return;
  }
  // No votes at all, or a second tie: nobody is eliminated.
  enterResult(s, round, null);
}

export function enterResult(s: GameState, round: Round, eliminatedId: string | null): void {
  round.eliminatedId = eliminatedId;
  s.phase = 'result';
  s.phaseEndsAt = undefined;
}

export function lastGaspPending(s: GameState, round: Round): boolean {
  return (
    s.settings.lastGasp &&
    s.settings.mode !== 'blind' &&
    typeof round.eliminatedId === 'string' &&
    round.imposterIds.includes(round.eliminatedId) &&
    round.lastGaspCorrect === undefined
  );
}

export function finishRound(s: GameState, round: Round): void {
  scoreRound(s, round);
  s.roundsPlayed += 1;
  s.roundHistory.push(JSON.parse(JSON.stringify(round)) as Round);
  s.phase = 'scoreboard';
  s.phaseEndsAt = undefined;
}

export function voidRound(s: GameState, round: Round): void {
  round.voided = true;
  round.deltas = {};
  s.roundHistory.push(JSON.parse(JSON.stringify(round)) as Round);
}

// ---------------------------------------------------------------------------
// Completion checks and pausing

/** Re-checks whether the current step is complete (after a vote, a leave, a disconnect...). */
export function checkProgress(s: GameState, now: number): void {
  const round = s.round;
  if (!round || s.paused) return;
  const present = connectedActive(s).map((p) => p.id);
  switch (s.phase) {
    case 'reveal':
      if (present.every((id) => round.revealed.includes(id))) enterClues(s, round, now);
      return;
    case 'clues': {
      if (isGhost(s)) {
        const clueRound = round.clueTurn + 1;
        const done = present.every((id) =>
          round.clues.some((c) => c.playerId === id && c.round === clueRound),
        );
        if (done) advanceClue(s, round, now);
      } else {
        const speaker = currentSpeaker(s, round);
        if (!speaker || !findPlayer(s, speaker)?.connected) settleClueTurn(s, round, now);
      }
      return;
    }
    case 'vote':
    case 'revote':
      if (present.every((id) => id in round.votes)) tally(s, round, now);
      return;
    default:
      return;
  }
}

export function updatePaused(s: GameState, now: number): void {
  const was = s.paused;
  s.paused = inRound(s) && connectedActive(s).length < MIN_PLAYERS;
  if (s.paused && !was) s.phaseEndsAt = undefined;
  if (!s.paused && was) startPhaseTimer(s, now);
}
