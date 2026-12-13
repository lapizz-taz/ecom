// Lukochuri engine types. Everything here is plain JSON-safe data so a GameState can be
// stored in localStorage (one phone) or Durable Object storage (online) as it is.

/** The game's languages: English (international words), Bangla (Bangladesh), Hindi (India). */
export type Lang = 'en' | 'bn' | 'hi';
export const LANGS: readonly Lang[] = ['en', 'bn', 'hi'];

/** A string in one or more languages. A pack fills at least its own language. */
export type Text = { [L in Lang]?: string };

export interface Word {
  id: string;
  /** English, or the word spelled in Latin letters (Bangla and Hindi packs): also a guess form. */
  en: string;
  bn?: string;
  hi?: string;
  /** A close but different word, given to the imposter in blind mode. */
  close?: Text;
  hints: Text[];
  aliases?: string[];
}

export interface Pack {
  id: string;
  /** Whose words these are: English packs, Bangladesh packs (Bangla) or India packs (Hindi). */
  lang: Lang;
  name: Text;
  emoji: string;
  premium: boolean;
  adult?: boolean;
  words: Word[];
}

/** The word packs available to a game. Passed in through ActionContext, never stored. */
export interface Catalog {
  packs: Pack[];
}

export type Mode = 'classic' | 'easy' | 'blind' | 'doubleTrouble' | 'ghostRound' | 'chaos';
export type ImposterCount = 1 | 2 | 3 | 'auto';
export type HintLevel = 'off' | 'vague' | 'strong';
/** The language the words are shown in: the language of the phone that set up the game. */
export type Language = Lang;

export interface Settings {
  mode: Mode;
  imposterCount: ImposterCount;
  clueRounds: 1 | 2 | 3;
  clueTimerSec: 0 | 15 | 30 | 45;
  discussionSec: 0 | 60 | 90 | 120;
  /** Vote timer. Not in the original spec list: needed so "voting auto-closes when the timer ends". */
  voteSec: 0 | 30 | 60 | 90;
  hint: HintLevel;
  imposterNeverFirst: boolean;
  /**
   * With two imposters in a round, each one's card names the other (not in blind mode, where an
   * imposter does not know they are one). Missing in games saved before it existed: read as on.
   */
  imposterTeam: boolean;
  lastGasp: boolean;
  rounds: number | 'endless';
  packIds: string[];
  language: Language;
}

export interface PlayerStats {
  imposterPoints: number;
  correctVotes: number;
  timesImposter: number;
  imposterStreak: number;
}

export interface Player {
  id: string;
  name: string;
  avatar: string;
  connected: boolean;
  isHost: boolean;
  score: number;
  stats: PlayerStats;
  /** Joined while a round was running: watches, and plays from the next round. */
  spectator: boolean;
  /** Order of joining (a counter, not a clock). */
  joinedAt: number;
  /** ctx.now when this player last (re)connected; host migration picks the smallest. */
  connectedSince: number;
}

export type Phase =
  | 'lobby'
  | 'reveal'
  | 'clues'
  | 'discussion'
  | 'vote'
  | 'revote'
  | 'result'
  | 'lastGasp'
  | 'scoreboard'
  | 'gameOver';

export interface Clue {
  playerId: string;
  /** Clue round, 1-based. */
  round: number;
  text?: string;
}

export type Notice =
  /** Two imposters were asked for but fewer than 4 players are playing: 1 imposter this round. */
  | 'TWO_IMPOSTERS_NEED_4'
  /** Three imposters were asked for but fewer than 6 players are playing: fewer this round. */
  | 'THREE_IMPOSTERS_NEED_6';

export interface Round {
  /** 0-based count of rounds dealt in this game, voided ones included. */
  index: number;
  /** 1-based number shown to players (voided rounds are not counted). */
  number: number;
  /** Deck key: `${packId}/${wordId}`. */
  wordId: string;
  /** Snapshot of the word and its pack, so views never need the catalog. */
  word: Word;
  pack: { id: string; name: Text; emoji: string };
  imposterIds: string[];
  order: string[];
  /** Normal play: index into the speaking turns (order.length * clueRounds).
   *  Ghost round: the clue round being typed, 0-based. */
  clueTurn: number;
  clues: Clue[];
  revealed: string[];
  votes: Record<string, string>;
  /** The first vote, kept when a revote replaced it. */
  firstVotes?: Record<string, string>;
  revoteCandidates?: string[];
  /** undefined: not decided yet; null: nobody was eliminated. */
  eliminatedId?: string | null;
  lastGaspGuess?: string;
  lastGaspCorrect?: boolean;
  deltas: Record<string, number>;
  voided?: boolean;
  deckReshuffled?: boolean;
  /** Ended with showAnswer: the answer was shown without a vote, so nobody scores. */
  answerOnly?: boolean;
  notices: Notice[];
}

export interface GameState {
  id: string;
  createdAt: number;
  online: boolean;
  settings: Settings;
  players: Player[];
  phase: Phase;
  round: Round | null;
  /** Scored or voided rounds, oldest first. */
  roundHistory: Round[];
  deck: string[];
  deckPos: number;
  phaseEndsAt?: number;
  /** In a round with fewer than 3 connected players: everything waits. */
  paused: boolean;
  /** Rounds scored (voided rounds do not count). */
  roundsPlayed: number;
  /** mulberry32 state; the engine's only source of randomness. */
  rngState: number;
  /** Counter for Player.joinedAt. */
  joinCounter: number;
}

export type Action =
  | { type: 'addPlayer'; id: string; name: string; avatar?: string }
  | { type: 'removePlayer'; playerId: string }
  | { type: 'renamePlayer'; playerId: string; name: string }
  | { type: 'updateSettings'; settings: Partial<Settings> }
  | { type: 'startGame' }
  | { type: 'revealDone'; playerId: string }
  | { type: 'nextClue' }
  | { type: 'submitClue'; playerId: string; text: string }
  | { type: 'startDiscussion' }
  | { type: 'endDiscussion' }
  | { type: 'castVote'; voterId: string; targetId: string }
  /** One-phone quick vote: the host enters who got the most raised hands (null: nobody). */
  | { type: 'decideVote'; targetId: string | null }
  /**
   * One-phone "talk it out": no typed clues and no vote. The host holds "Who was it?" and the
   * round goes straight to the result with nobody eliminated and no points.
   */
  | { type: 'showAnswer' }
  /** Move on from the result reveal (to Last Gasp or the scoreboard). */
  | { type: 'advance' }
  | { type: 'submitLastGasp'; guess: string; playerId?: string }
  | { type: 'nextRound' }
  | { type: 'endGame' }
  /** From the end screen back to the lobby with the same players and settings. */
  | { type: 'playAgain' }
  | { type: 'playerDisconnected'; playerId: string }
  | { type: 'playerReconnected'; playerId: string }
  /** No playerId: the system picks the longest-connected player. */
  | { type: 'transferHost'; playerId?: string }
  /** The phase timer ran out (server alarm or the one-phone clock). */
  | { type: 'timeUp' };

export type ActionType = Action['type'];

export type ErrorCode =
  | 'INVALID_ACTION'
  | 'WRONG_PHASE'
  | 'NOT_ALLOWED'
  | 'UNKNOWN_PLAYER'
  | 'DUPLICATE_ID'
  | 'INVALID_NAME'
  | 'ROOM_FULL'
  | 'INVALID_SETTINGS'
  | 'NOT_ENOUGH_PLAYERS'
  | 'NO_CATALOG'
  | 'NO_WORDS'
  | 'ALREADY_DONE'
  | 'NOT_YOUR_TURN'
  | 'EMPTY_CLUE'
  | 'SELF_VOTE'
  | 'ALREADY_VOTED'
  | 'INVALID_TARGET'
  | 'TIMER_NOT_DONE'
  | 'PAUSED';

export interface GameError {
  code: ErrorCode;
  message: string;
}

export type ActionResult = { ok: true; state: GameState } | { ok: false; error: GameError };

export interface ActionContext {
  /** Current time in ms (Date.now() on the caller's side). */
  now: number;
  /** Who sent the action. Leave out for the system (one phone, server timers, joins). */
  actorId?: string;
  /** Needed by actions that deal a round: startGame, nextRound, removePlayer (an imposter leaving). */
  catalog?: Catalog;
}
