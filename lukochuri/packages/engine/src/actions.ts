// applyAction: the only way a game changes. Pure: the input state is never touched, and every
// invalid action comes back as a typed error instead of a throw.

import {
  applySettingsPatch,
  defaultSettings,
  MAX_CLUE_LENGTH,
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  MIN_PLAYERS,
} from './settings';
import { Rng } from './rng';
import {
  advanceClue,
  buildDeckKeys,
  checkProgress,
  connectedActive,
  currentClueRound,
  currentSpeaker,
  dealRound,
  ensureHost,
  enterDiscussion,
  enterResult,
  enterVote,
  err,
  finishRound,
  findPlayer,
  inRound,
  isActive,
  isGhost,
  lastGaspPending,
  pickHost,
  setHost,
  startPhaseTimer,
  tally,
  totalClueTurns,
  updatePaused,
  voidRound,
  voteTargets,
} from './rules';
import { cleanText, matchGuess } from './text';
import type {
  Action,
  ActionContext,
  ActionResult,
  GameError,
  GameState,
  Phase,
  Player,
  Round,
  Settings,
} from './types';

export const AVATARS = [
  'moon',
  'kite',
  'lantern',
  'boat',
  'leaf',
  'star',
  'drum',
  'fish',
  'shell',
  'cloud',
  'flame',
  'bell',
] as const;

export interface CreateGameOptions {
  id: string;
  seed: number;
  createdAt?: number;
  online?: boolean;
  settings?: Partial<Settings>;
}

export function createGame(options: CreateGameOptions): GameState {
  const online = options.online ?? false;
  const base = defaultSettings(online);
  const patched = options.settings ? applySettingsPatch(base, options.settings, online) : null;
  return {
    id: options.id,
    createdAt: options.createdAt ?? 0,
    online,
    settings: patched && patched.ok ? patched.settings : base,
    players: [],
    phase: 'lobby',
    round: null,
    roundHistory: [],
    deck: [],
    deckPos: 0,
    paused: false,
    roundsPlayed: 0,
    rngState: options.seed | 0,
    joinCounter: 0,
  };
}

export function applyAction(state: GameState, action: Action, ctx: ActionContext): ActionResult {
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') {
    return { ok: false, error: err('INVALID_ACTION', 'An action needs a type.') };
  }
  if (!ctx || typeof ctx.now !== 'number') {
    return { ok: false, error: err('INVALID_ACTION', 'The action context needs the time.') };
  }
  const draft = JSON.parse(JSON.stringify(state)) as GameState;
  const error = reduce(draft, action, ctx);
  return error ? { ok: false, error } : { ok: true, state: draft };
}

// ---------------------------------------------------------------------------
// Guards

const isSystem = (ctx: ActionContext) => ctx.actorId === undefined;

function requireHost(s: GameState, ctx: ActionContext): GameError | null {
  if (isSystem(ctx)) return null;
  return findPlayer(s, ctx.actorId as string)?.isHost
    ? null
    : err('NOT_ALLOWED', 'Only the host can do that.');
}

function requireSystem(ctx: ActionContext): GameError | null {
  return isSystem(ctx) ? null : err('NOT_ALLOWED', 'Only the game itself can do that.');
}

function requireSelf(ctx: ActionContext, playerId: string): GameError | null {
  return isSystem(ctx) || ctx.actorId === playerId
    ? null
    : err('NOT_ALLOWED', 'You can only do that for yourself.');
}

function requirePhase(s: GameState, ...phases: Phase[]): GameError | null {
  return phases.includes(s.phase) ? null : err('WRONG_PHASE', `Not possible during ${s.phase}.`);
}

function requireRunning(s: GameState): GameError | null {
  return s.paused ? err('PAUSED', 'Waiting for players to come back.') : null;
}

const str = (v: unknown): v is string => typeof v === 'string';

function first(...checks: (GameError | null)[]): GameError | null {
  return checks.find((c) => c !== null) ?? null;
}

// ---------------------------------------------------------------------------
// Names

function uniqueName(s: GameState, wanted: string, selfId?: string): string {
  const taken = new Set(
    s.players.filter((p) => p.id !== selfId).map((p) => p.name.toLocaleLowerCase()),
  );
  if (!taken.has(wanted.toLocaleLowerCase())) return wanted;
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`;
    const base = Array.from(wanted)
      .slice(0, MAX_NAME_LENGTH - suffix.length)
      .join('')
      .trim();
    const candidate = `${base}${suffix}`;
    if (!taken.has(candidate.toLocaleLowerCase())) return candidate;
  }
}

function pickAvatar(s: GameState, wanted: unknown): string {
  if (str(wanted) && (AVATARS as readonly string[]).includes(wanted)) return wanted;
  const used = new Set(s.players.map((p) => p.avatar));
  return AVATARS.find((a) => !used.has(a)) ?? (AVATARS[s.joinCounter % AVATARS.length] as string);
}

// ---------------------------------------------------------------------------

function reduce(s: GameState, a: Action, ctx: ActionContext): GameError | null {
  const now = ctx.now;
  switch (a.type) {
    case 'addPlayer': {
      const guard = first(requireHost(s, ctx), requirePhase(s, ...ALL_BUT_GAME_OVER));
      if (guard) return guard;
      if (!str(a.id) || !a.id || a.id.length > 64)
        return err('INVALID_ACTION', 'A player needs an id.');
      if (findPlayer(s, a.id)) return err('DUPLICATE_ID', 'That player is already in the game.');
      if (s.players.length >= MAX_PLAYERS)
        return err('ROOM_FULL', `At most ${MAX_PLAYERS} players.`);
      const name = cleanText(a.name, MAX_NAME_LENGTH);
      if (!name) return err('INVALID_NAME', 'A name is needed.');
      const player: Player = {
        id: a.id,
        name: uniqueName(s, name),
        avatar: pickAvatar(s, a.avatar),
        connected: true,
        isHost: false,
        score: 0,
        stats: { imposterPoints: 0, correctVotes: 0, timesImposter: 0, imposterStreak: 0 },
        spectator: s.phase !== 'lobby',
        joinedAt: s.joinCounter++,
        connectedSince: now,
      };
      s.players.push(player);
      ensureHost(s);
      updatePaused(s, now);
      return null;
    }

    case 'removePlayer': {
      if (!str(a.playerId)) return err('INVALID_ACTION', 'Which player?');
      const p = findPlayer(s, a.playerId);
      if (!p) return err('UNKNOWN_PLAYER', 'No such player.');
      if (ctx.actorId !== a.playerId) {
        const guard = requireHost(s, ctx);
        if (guard) return guard;
      }
      removePlayer(s, p, ctx);
      return null;
    }

    case 'renamePlayer': {
      if (!str(a.playerId)) return err('INVALID_ACTION', 'Which player?');
      const p = findPlayer(s, a.playerId);
      if (!p) return err('UNKNOWN_PLAYER', 'No such player.');
      if (ctx.actorId !== a.playerId) {
        const guard = requireHost(s, ctx);
        if (guard) return guard;
      }
      const name = cleanText(a.name, MAX_NAME_LENGTH);
      if (!name) return err('INVALID_NAME', 'A name is needed.');
      p.name = uniqueName(s, name, p.id);
      return null;
    }

    case 'updateSettings': {
      const guard = first(requireHost(s, ctx), requirePhase(s, 'lobby'));
      if (guard) return guard;
      const checked = applySettingsPatch(s.settings, a.settings, s.online);
      if (!checked.ok) return err('INVALID_SETTINGS', checked.message);
      s.settings = checked.settings;
      return null;
    }

    case 'startGame': {
      const guard = first(requireHost(s, ctx), requirePhase(s, 'lobby'));
      if (guard) return guard;
      if (connectedActive(s).length < MIN_PLAYERS) {
        return err('NOT_ENOUGH_PLAYERS', `At least ${MIN_PLAYERS} players are needed.`);
      }
      if (!ctx.catalog) return err('NO_CATALOG', 'The word packs are needed to start.');
      const keys = buildDeckKeys(s, ctx.catalog);
      if (keys.length === 0) return err('NO_WORDS', 'Choose at least one pack with words.');
      const rng = new Rng(s.rngState);
      s.deck = rng.shuffle(keys);
      s.deckPos = 0;
      s.rngState = rng.state;
      s.round = null;
      s.roundHistory = [];
      s.roundsPlayed = 0;
      return dealRound(s, ctx.catalog);
    }

    case 'revealDone': {
      const guard = first(requirePhase(s, 'reveal'), requireRunning(s));
      if (guard) return guard;
      if (!str(a.playerId) || !isActive(s, a.playerId))
        return err('UNKNOWN_PLAYER', 'No such player.');
      const self = requireSelf(ctx, a.playerId);
      if (self) return self;
      const round = s.round as Round;
      if (round.revealed.includes(a.playerId)) return err('ALREADY_DONE', 'Already seen.');
      round.revealed.push(a.playerId);
      checkProgress(s, now);
      return null;
    }

    case 'nextClue': {
      const guard = first(requirePhase(s, 'clues'), requireRunning(s));
      if (guard) return guard;
      const round = s.round as Round;
      const speaker = currentSpeaker(s, round);
      if (!isSystem(ctx) && ctx.actorId !== speaker) {
        const host = requireHost(s, ctx);
        if (host) return host;
      }
      if (speaker) round.clues.push({ playerId: speaker, round: currentClueRound(s, round) });
      advanceClue(s, round, now);
      return null;
    }

    case 'submitClue': {
      const guard = first(requirePhase(s, 'clues'), requireRunning(s));
      if (guard) return guard;
      if (!str(a.playerId) || !isActive(s, a.playerId))
        return err('UNKNOWN_PLAYER', 'No such player.');
      const self = requireSelf(ctx, a.playerId);
      if (self) return self;
      const text = cleanText(a.text, MAX_CLUE_LENGTH);
      if (!text) return err('EMPTY_CLUE', 'Type a clue first.');
      const round = s.round as Round;
      const clueRound = currentClueRound(s, round);
      if (isGhost(s)) {
        if (round.clues.some((c) => c.playerId === a.playerId && c.round === clueRound)) {
          return err('ALREADY_DONE', 'You already gave a clue this round.');
        }
        round.clues.push({ playerId: a.playerId, round: clueRound, text });
        checkProgress(s, now);
        return null;
      }
      if (currentSpeaker(s, round) !== a.playerId) return err('NOT_YOUR_TURN', 'Not your turn.');
      round.clues.push({ playerId: a.playerId, round: clueRound, text });
      advanceClue(s, round, now);
      return null;
    }

    case 'startDiscussion': {
      const guard = first(requireHost(s, ctx), requirePhase(s, 'clues'), requireRunning(s));
      if (guard) return guard;
      enterDiscussion(s, now);
      return null;
    }

    case 'endDiscussion': {
      const guard = first(requireHost(s, ctx), requirePhase(s, 'discussion'), requireRunning(s));
      if (guard) return guard;
      enterVote(s, s.round as Round, now);
      return null;
    }

    case 'castVote': {
      const guard = first(requirePhase(s, 'vote', 'revote'), requireRunning(s));
      if (guard) return guard;
      if (!str(a.voterId) || !isActive(s, a.voterId))
        return err('UNKNOWN_PLAYER', 'No such voter.');
      const self = requireSelf(ctx, a.voterId);
      if (self) return self;
      if (!str(a.targetId) || !isActive(s, a.targetId))
        return err('INVALID_TARGET', 'No such player.');
      if (a.voterId === a.targetId) return err('SELF_VOTE', 'You cannot vote for yourself.');
      const round = s.round as Round;
      if (!voteTargets(s, round).includes(a.targetId)) {
        return err('INVALID_TARGET', 'Vote for one of the tied players.');
      }
      if (a.voterId in round.votes) return err('ALREADY_VOTED', 'You already voted.');
      round.votes[a.voterId] = a.targetId;
      checkProgress(s, now);
      return null;
    }

    case 'decideVote': {
      const guard = first(
        requireHost(s, ctx),
        requirePhase(s, 'vote', 'revote'),
        requireRunning(s),
      );
      if (guard) return guard;
      if (a.targetId !== null && (!str(a.targetId) || !isActive(s, a.targetId))) {
        return err('INVALID_TARGET', 'No such player.');
      }
      const round = s.round as Round;
      round.votes = {};
      enterResult(s, round, a.targetId);
      return null;
    }

    case 'showAnswer': {
      const guard = first(
        requireHost(s, ctx),
        requirePhase(s, 'clues', 'discussion', 'vote', 'revote'),
        requireRunning(s),
      );
      if (guard) return guard;
      const round = s.round as Round;
      round.votes = {};
      round.answerOnly = true;
      enterResult(s, round, null);
      return null;
    }

    case 'advance': {
      const guard = first(requireHost(s, ctx), requirePhase(s, 'result'));
      if (guard) return guard;
      const round = s.round as Round;
      if (lastGaspPending(s, round)) {
        s.phase = 'lastGasp';
        startPhaseTimer(s, now);
      } else {
        finishRound(s, round);
      }
      return null;
    }

    case 'submitLastGasp': {
      const guard = first(requirePhase(s, 'lastGasp'), requireRunning(s));
      if (guard) return guard;
      const round = s.round as Round;
      const caught = round.eliminatedId as string;
      if (a.playerId !== undefined && a.playerId !== caught) {
        return err('NOT_ALLOWED', 'Only the caught imposter guesses.');
      }
      const self = requireSelf(ctx, caught);
      if (self) return self;
      const guess = cleanText(a.guess, MAX_CLUE_LENGTH);
      round.lastGaspGuess = guess;
      round.lastGaspCorrect = matchGuess(guess, round.word);
      finishRound(s, round);
      return null;
    }

    case 'nextRound': {
      const guard = first(requireHost(s, ctx), requirePhase(s, 'scoreboard'));
      if (guard) return guard;
      if (s.settings.rounds !== 'endless' && s.roundsPlayed >= s.settings.rounds) {
        s.phase = 'gameOver';
        return null;
      }
      return dealRound(s, ctx.catalog);
    }

    case 'endGame': {
      const guard = first(requireHost(s, ctx), requirePhase(s, ...ALL_BUT_LOBBY));
      if (guard) return guard;
      if (s.round && inRound(s)) voidRound(s, s.round);
      s.phase = 'gameOver';
      s.phaseEndsAt = undefined;
      s.paused = false;
      return null;
    }

    case 'playAgain': {
      const guard = first(requireHost(s, ctx), requirePhase(s, 'gameOver'));
      if (guard) return guard;
      for (const p of s.players) {
        p.score = 0;
        p.spectator = false;
        p.stats = { imposterPoints: 0, correctVotes: 0, timesImposter: 0, imposterStreak: 0 };
      }
      s.phase = 'lobby';
      s.round = null;
      s.roundHistory = [];
      s.roundsPlayed = 0;
      s.phaseEndsAt = undefined;
      return null;
    }

    case 'playerDisconnected':
    case 'playerReconnected': {
      const guard = requireSystem(ctx);
      if (guard) return guard;
      const p = str(a.playerId) ? findPlayer(s, a.playerId) : undefined;
      if (!p) return err('UNKNOWN_PLAYER', 'No such player.');
      const connected = a.type === 'playerReconnected';
      if (p.connected === connected) return null;
      p.connected = connected;
      if (connected) p.connectedSince = now;
      updatePaused(s, now);
      checkProgress(s, now);
      return null;
    }

    case 'transferHost': {
      if (a.playerId === undefined) {
        const guard = requireSystem(ctx);
        if (guard) return guard;
        const current = s.players.find((p) => p.isHost);
        const next = pickHost(s, current?.id);
        if (next) setHost(s, next.id);
        return null;
      }
      const guard = requireHost(s, ctx);
      if (guard) return guard;
      if (!str(a.playerId) || !findPlayer(s, a.playerId))
        return err('UNKNOWN_PLAYER', 'No such player.');
      setHost(s, a.playerId);
      return null;
    }

    case 'timeUp': {
      const guard = first(requireSystem(ctx), requireRunning(s));
      if (guard) return guard;
      if (s.phaseEndsAt === undefined || now < s.phaseEndsAt) {
        return err('TIMER_NOT_DONE', 'The timer has not run out.');
      }
      const round = s.round as Round;
      switch (s.phase) {
        case 'clues':
          if (!isGhost(s)) {
            const speaker = currentSpeaker(s, round);
            if (speaker) round.clues.push({ playerId: speaker, round: currentClueRound(s, round) });
          }
          advanceClue(s, round, now);
          return null;
        case 'discussion':
          enterVote(s, round, now);
          return null;
        case 'vote':
        case 'revote':
          // Missing votes count as no vote.
          tally(s, round, now);
          return null;
        case 'lastGasp':
          round.lastGaspCorrect = false;
          finishRound(s, round);
          return null;
        /* c8 ignore next 2 */
        default:
          return err('WRONG_PHASE', 'No timer in this phase.');
      }
    }

    default:
      return err('INVALID_ACTION', `Unknown action: ${(a as { type: string }).type}.`);
  }
}

const ALL_BUT_GAME_OVER: Phase[] = [
  'lobby',
  'reveal',
  'clues',
  'discussion',
  'vote',
  'revote',
  'result',
  'lastGasp',
  'scoreboard',
];
const ALL_BUT_LOBBY: Phase[] = [...ALL_BUT_GAME_OVER.slice(1), 'gameOver'];

// ---------------------------------------------------------------------------
// Leaving

function removePlayer(s: GameState, p: Player, ctx: ActionContext): void {
  const now = ctx.now;
  const round = s.round;
  const playing = inRound(s) && round && !p.spectator;
  const wasHost = p.isHost;

  if (playing && round.imposterIds.includes(p.id)) {
    // An imposter left: the round is void (no points) and a new one starts.
    s.players = s.players.filter((x) => x.id !== p.id);
    if (wasHost) ensureHost(s);
    voidRound(s, round);
    if (dealRound(s, ctx.catalog)) {
      s.phase = 'scoreboard';
      s.phaseEndsAt = undefined;
      s.paused = false;
    }
    return;
  }

  if (playing) removeFromRound(s, round, p.id, now);
  s.players = s.players.filter((x) => x.id !== p.id);
  if (wasHost) ensureHost(s);
  if (s.players.length === 0) {
    s.phase = s.phase === 'lobby' ? 'lobby' : 'gameOver';
    s.phaseEndsAt = undefined;
    s.paused = false;
    return;
  }
  updatePaused(s, now);
  checkProgress(s, now);
}

/** A civilian left mid-round: take them out of the speaking order and the votes. */
function removeFromRound(s: GameState, round: Round, id: string, now: number): void {
  round.revealed = round.revealed.filter((x) => x !== id);

  const idx = round.order.indexOf(id);
  if (idx >= 0) {
    const len = round.order.length;
    if (!isGhost(s) && s.phase === 'clues') {
      let r = Math.floor(round.clueTurn / len);
      let pos = round.clueTurn % len;
      const wasSpeaking = idx === pos;
      if (idx < pos) pos -= 1;
      const nextLen = len - 1;
      if (pos >= nextLen) {
        r += 1;
        pos = 0;
      }
      round.order.splice(idx, 1);
      round.clueTurn = r * nextLen + pos;
      if (round.clueTurn >= totalClueTurns(s, round)) enterDiscussion(s, now);
      else if (wasSpeaking) startPhaseTimer(s, now);
    } else {
      round.order.splice(idx, 1);
    }
  }

  if (s.phase === 'vote' || s.phase === 'revote') {
    for (const [voter, target] of Object.entries(round.votes)) {
      if (voter === id || target === id) delete round.votes[voter];
    }
    if (round.revoteCandidates?.includes(id)) {
      round.revoteCandidates = round.revoteCandidates.filter((x) => x !== id);
      if (round.revoteCandidates.length < 2) {
        enterResult(s, round, round.revoteCandidates[0] ?? null);
      }
    }
  }
}
