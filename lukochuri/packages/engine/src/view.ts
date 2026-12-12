// viewFor: what one player (or the shared table screen) may see. This is the secrecy boundary:
// the server sends only this to each socket, and the one-phone UI renders only this.
//
// Rules (spec section 5):
// - Nobody sees another player's role before the round's result.
// - An imposter's view never holds the secret word (they get the pack, a hint, or in blind
//   mode the close word on a card that looks like everyone else's).
// - Imposter ids and other players' vote targets appear only from 'result' on. The one exception:
//   with "imposters know each other" on, an imposter's own card names the other imposters.
//   Nobody else ever sees them before the result.
// - The word becomes public only once no Last Gasp is pending.
// The view is built field by field from scratch: nothing from GameState is passed through whole.

import {
  currentClueRound,
  currentSpeaker,
  findPlayer,
  inRound,
  isGhost,
  lastGaspPending,
  totalClueTurns,
} from './rules';
import { topBy } from './scoring';
import type { GameState, Mode, Notice, Phase, Round, Settings, Text } from './types';

export interface PackInfo {
  id: string;
  name: Text;
  emoji: string;
}

export interface PublicPlayer {
  id: string;
  name: string;
  avatar: string;
  connected: boolean;
  isHost: boolean;
  score: number;
  spectator: boolean;
}

/** A player's secret card. A blind-mode imposter gets kind 'word' with the close word. */
export type Card =
  | { kind: 'word'; word: Text; pack: PackInfo }
  | {
      kind: 'imposter';
      pack: PackInfo;
      hint: Text | null;
      /** The other imposters this round, when they know each other; otherwise empty. */
      partnerIds: string[];
    }
  | { kind: 'spectator' };

export interface MeView {
  id: string;
  isHost: boolean;
  spectator: boolean;
  card: Card | null;
  hasRevealed: boolean;
  hasVoted: boolean;
  myVote: string | null;
  isMyTurn: boolean;
  /** Ghost round: already typed a clue for the current clue round. */
  hasSubmittedClue: boolean;
  /** Last Gasp: this player is the caught imposter and may guess. */
  canGuess: boolean;
}

export interface ClueView {
  playerId: string;
  round: number;
  /** null for a spoken clue, or a ghost-round clue still hidden from this player. */
  text: string | null;
  hidden: boolean;
}

export interface Outcome {
  eliminatedId: string | null;
  eliminatedWasImposter: boolean;
  imposterIds: string[];
  votes: Record<string, string>;
  firstVotes: Record<string, string> | null;
  /** null while a Last Gasp is pending. */
  word: Text | null;
  /** Blind mode: what the imposter saw (null while a Last Gasp is pending). */
  closeWord: Text | null;
  pack: PackInfo;
  lastGaspPending: boolean;
  lastGaspGuess: string | null;
  lastGaspCorrect: boolean | null;
  /** Points this round, once scored. */
  deltas: Record<string, number> | null;
}

export interface RoundView {
  number: number;
  order: string[];
  clueRound: number;
  clueRoundsTotal: number;
  clueTurn: number;
  clueTurnsTotal: number;
  currentSpeakerId: string | null;
  clues: ClueView[];
  revealedIds: string[];
  /** Who has voted (not for whom). */
  votedIds: string[];
  revoteCandidates: string[] | null;
  /** null in chaos mode until the result. */
  imposterCount: number | null;
  deckReshuffled: boolean;
  notices: Notice[];
  voided: boolean;
  outcome: Outcome | null;
}

export interface HistoryEntry {
  number: number;
  voided: boolean;
  word: Text;
  pack: PackInfo;
  imposterIds: string[];
  eliminatedId: string | null;
  lastGaspCorrect: boolean | null;
  deltas: Record<string, number>;
}

export interface PlayerSummary {
  id: string;
  name: string;
  avatar: string;
  score: number;
  imposterPoints: number;
  correctVotes: number;
  timesImposter: number;
}

export interface GameSummary {
  players: PlayerSummary[];
  mvpIds: string[];
  bestLiarIds: string[];
  sharpEyeIds: string[];
}

export interface PlayerView {
  gameId: string;
  online: boolean;
  phase: Phase;
  paused: boolean;
  phaseEndsAt: number | null;
  settings: Settings;
  mode: Mode;
  players: PublicPlayer[];
  /** null for the shared table screen (one phone) or an unknown viewer. */
  me: MeView | null;
  round: RoundView | null;
  history: HistoryEntry[];
  roundsPlayed: number;
  summary: GameSummary | null;
}

const OUTCOME_PHASES: readonly Phase[] = ['result', 'lastGasp', 'scoreboard', 'gameOver'];

function packInfo(round: Round): PackInfo {
  return { id: round.pack.id, name: { ...round.pack.name }, emoji: round.pack.emoji };
}

/** Only the language forms: never aliases or anything else a word carries. */
function text(t: Text): Text {
  const out: Text = {};
  if (t.en) out.en = t.en;
  if (t.bn) out.bn = t.bn;
  if (t.hi) out.hi = t.hi;
  return out;
}

function cardFor(s: GameState, round: Round, playerId: string): Card {
  const player = findPlayer(s, playerId);
  if (!player || player.spectator || !round.order.concat(round.imposterIds).includes(playerId)) {
    return { kind: 'spectator' };
  }
  const pack = packInfo(round);
  if (!round.imposterIds.includes(playerId)) {
    return { kind: 'word', word: text(round.word), pack };
  }
  if (s.settings.mode === 'blind' && round.word.close) {
    return { kind: 'word', word: text(round.word.close), pack };
  }
  const hints = round.word.hints;
  const hint =
    s.settings.hint === 'vague'
      ? hints[0]
      : s.settings.hint === 'strong'
        ? (hints[1] ?? hints[0])
        : undefined;
  const team = s.settings.imposterTeam !== false;
  const partnerIds = team ? round.imposterIds.filter((id) => id !== playerId) : [];
  return { kind: 'imposter', pack, hint: hint ? text(hint) : null, partnerIds };
}

function outcomeFor(s: GameState, round: Round): Outcome {
  const pending = s.phase !== 'gameOver' && lastGaspPending(s, round);
  const eliminatedId = round.eliminatedId ?? null;
  const scored = s.phase === 'scoreboard' || s.phase === 'gameOver';
  return {
    eliminatedId,
    eliminatedWasImposter: eliminatedId !== null && round.imposterIds.includes(eliminatedId),
    imposterIds: round.imposterIds.slice(),
    votes: { ...round.votes },
    firstVotes: round.firstVotes ? { ...round.firstVotes } : null,
    word: pending ? null : text(round.word),
    closeWord:
      pending || s.settings.mode !== 'blind' || !round.word.close ? null : text(round.word.close),
    pack: packInfo(round),
    lastGaspPending: pending,
    lastGaspGuess: round.lastGaspGuess ?? null,
    lastGaspCorrect: round.lastGaspCorrect ?? null,
    deltas: scored ? { ...round.deltas } : null,
  };
}

function cluesFor(s: GameState, round: Round, viewerId: string | null): ClueView[] {
  const ghostOpen = isGhost(s) && s.phase === 'clues';
  const openRound = round.clueTurn + 1;
  return round.clues.map((c) => {
    const hidden = ghostOpen && c.round === openRound && c.playerId !== viewerId;
    return {
      playerId: c.playerId,
      round: c.round,
      text: hidden ? null : (c.text ?? null),
      hidden,
    };
  });
}

function roundFor(s: GameState, round: Round, viewerId: string | null): RoundView {
  const showOutcome = OUTCOME_PHASES.includes(s.phase) && round.eliminatedId !== undefined;
  const voting = s.phase === 'vote' || s.phase === 'revote';
  return {
    number: round.number,
    order: round.order.slice(),
    clueRound: currentClueRound(s, round),
    clueRoundsTotal: s.settings.clueRounds,
    clueTurn: round.clueTurn,
    clueTurnsTotal: totalClueTurns(s, round),
    currentSpeakerId: s.phase === 'clues' ? currentSpeaker(s, round) : null,
    clues: cluesFor(s, round, viewerId),
    revealedIds: round.revealed.slice(),
    votedIds: voting ? Object.keys(round.votes) : [],
    revoteCandidates: round.revoteCandidates ? round.revoteCandidates.slice() : null,
    imposterCount: s.settings.mode === 'chaos' && !showOutcome ? null : round.imposterIds.length,
    deckReshuffled: round.deckReshuffled === true,
    notices: round.notices.slice(),
    voided: round.voided === true,
    outcome: showOutcome ? outcomeFor(s, round) : null,
  };
}

function summaryFor(s: GameState): GameSummary {
  const players = s.players.map((p) => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    score: p.score,
    imposterPoints: p.stats.imposterPoints,
    correctVotes: p.stats.correctVotes,
    timesImposter: p.stats.timesImposter,
  }));
  players.sort((a, b) => b.score - a.score);
  return {
    players,
    mvpIds: topBy(players, (p) => p.score).ids,
    bestLiarIds: topBy(players, (p) => p.imposterPoints).ids,
    sharpEyeIds: topBy(players, (p) => p.correctVotes).ids,
  };
}

export function viewFor(state: GameState, playerId: string | null): PlayerView {
  const s = state;
  const round = s.round && (inRound(s) || OUTCOME_PHASES.includes(s.phase)) ? s.round : null;
  const me = playerId ? findPlayer(s, playerId) : undefined;
  const voting = s.phase === 'vote' || s.phase === 'revote';

  let meView: MeView | null = null;
  if (me) {
    const live = round && inRound(s) ? round : null;
    meView = {
      id: me.id,
      isHost: me.isHost,
      spectator: me.spectator,
      card: live ? cardFor(s, live, me.id) : null,
      hasRevealed: !!live && live.revealed.includes(me.id),
      hasVoted: !!live && voting && me.id in live.votes,
      myVote: live && voting ? (live.votes[me.id] ?? null) : null,
      isMyTurn: !!live && s.phase === 'clues' && currentSpeaker(s, live) === me.id,
      hasSubmittedClue:
        !!live &&
        s.phase === 'clues' &&
        isGhost(s) &&
        live.clues.some((c) => c.playerId === me.id && c.round === live.clueTurn + 1),
      canGuess: !!live && s.phase === 'lastGasp' && live.eliminatedId === me.id,
    };
  }

  return {
    gameId: s.id,
    online: s.online,
    phase: s.phase,
    paused: s.paused,
    phaseEndsAt: s.phaseEndsAt ?? null,
    settings: {
      ...s.settings,
      imposterTeam: s.settings.imposterTeam !== false,
      packIds: s.settings.packIds.slice(),
    },
    mode: s.settings.mode,
    players: s.players.map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      connected: p.connected,
      isHost: p.isHost,
      score: p.score,
      spectator: p.spectator,
    })),
    me: meView,
    round: round ? roundFor(s, round, me?.id ?? null) : null,
    history: s.roundHistory.map((r) => ({
      number: r.number,
      voided: r.voided === true,
      word: text(r.word),
      pack: packInfo(r),
      imposterIds: r.imposterIds.slice(),
      eliminatedId: r.eliminatedId ?? null,
      lastGaspCorrect: r.lastGaspCorrect ?? null,
      deltas: { ...r.deltas },
    })),
    roundsPlayed: s.roundsPlayed,
    summary: s.phase === 'gameOver' ? summaryFor(s) : null,
  };
}
