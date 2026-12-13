// One-phone flow helpers. Pure functions over the engine's state and views: the rules stay in
// the engine, these only decide whose turn it is to hold the phone.

import {
  applyAction,
  cleanText,
  createGame,
  defaultSettings,
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  MIN_PLAYERS,
  MIN_PLAYERS_FOR_TWO,
  MIN_PLAYERS_FOR_THREE,
  type Catalog,
  type GameError,
  type GameState,
  type PlayerView,
  type Settings,
} from '@lukochuri/engine';
import type { Language } from '@lukochuri/engine';
import type { MessageKey } from '@lukochuri/content/i18n';

export type VoteStyle = 'secret' | 'quick';

/** What the setup screen edits before a game exists. */
export interface Draft {
  names: string[];
  settings: Settings;
  voteStyle: VoteStyle;
}

export function defaultDraft(packIds: readonly string[], language: Language = 'en'): Draft {
  return {
    names: ['', '', '', ''],
    // The cards are in the phone's language (chosen on first launch, changed in Settings).
    settings: { ...defaultSettings(false), packIds: packIds.slice(), language },
    voteStyle: 'quick',
  };
}

/** Names as they will enter the game: empty ones become "Player n" in the UI language. */
export function finalNames(names: string[], placeholder: (n: number) => string): string[] {
  return names.map((n, i) => cleanText(n, MAX_NAME_LENGTH) || placeholder(i + 1));
}

export interface SetupCheck {
  /** Blocks Start. */
  problem: { key: MessageKey; vars?: Record<string, number> } | null;
  /** Shown, but Start still works. */
  warning: MessageKey | null;
}

export function checkSetup(draft: Draft): SetupCheck {
  const count = draft.names.length;
  let problem: SetupCheck['problem'] = null;
  if (count < MIN_PLAYERS) problem = { key: 'setup.needPlayers', vars: { min: MIN_PLAYERS } };
  else if (count > MAX_PLAYERS) problem = { key: 'setup.tooMany', vars: { max: MAX_PLAYERS } };
  else if (draft.settings.packIds.length === 0) problem = { key: 'setup.needPacks' };
  const s = draft.settings;
  // How many imposters the setup asks for (chaos decides by itself; auto starts at one).
  const wanted =
    s.mode === 'chaos'
      ? 1
      : s.mode === 'doubleTrouble'
        ? 2
        : s.imposterCount === 'auto'
          ? 1
          : s.imposterCount;
  let warning: MessageKey | null = null;
  if (wanted === 3 && count < MIN_PLAYERS_FOR_THREE) warning = 'setup.threeNeed6';
  else if (wanted === 2 && count < MIN_PLAYERS_FOR_TWO) warning = 'setup.twoNeed4';
  // Allowed, but say so: this many imposters is a lot for so few players.
  else if (wanted > 1 && count < 2 * wanted + 2) warning = 'setup.manyImposters';
  return { problem, warning };
}

export type BuildResult = { ok: true; state: GameState } | { ok: false; error: GameError };

/**
 * The settings a game really starts with. Talking it out has no clue timer and no set number of
 * rounds: "Play again" always deals the next one.
 */
export function playSettings(draft: Draft): Settings {
  return draft.voteStyle === 'quick'
    ? { ...draft.settings, clueTimerSec: 0, rounds: 'endless' }
    : draft.settings;
}

/** A new one-phone game with these players, already dealt (phase 'reveal'). */
export function buildGame(
  draft: Draft,
  names: string[],
  catalog: Catalog,
  options: { id: string; seed: number; now: number },
): BuildResult {
  let state = createGame({ id: options.id, seed: options.seed, createdAt: options.now });
  const steps = [
    { type: 'updateSettings' as const, settings: playSettings(draft) },
    ...names.map((name, i) => ({ type: 'addPlayer' as const, id: `p${i + 1}`, name })),
    { type: 'startGame' as const },
  ];
  for (const action of steps) {
    const r = applyAction(state, action, { now: options.now, catalog });
    if (!r.ok) return r;
    state = r.state;
  }
  return { ok: true, state };
}

/** Players dealt into the current round, in seat order (the order the phone goes round). */
export function seated(view: PlayerView): string[] {
  const inRound = new Set(view.round?.order ?? []);
  return view.players.filter((p) => inRound.has(p.id)).map((p) => p.id);
}

/** The seated players still waiting for their turn with the phone, in seat order. */
function waiting(view: PlayerView, doneIds: readonly string[] | undefined): string[] {
  const done = new Set(doneIds ?? []);
  return seated(view).filter((id) => !done.has(id));
}

/** Who looks at their card next, or null when everyone has. */
export function nextToReveal(view: PlayerView): string | null {
  return waiting(view, view.round?.revealedIds)[0] ?? null;
}

/** Who casts a secret ballot next, or null when everyone has. */
export function nextVoter(view: PlayerView): string | null {
  return waiting(view, view.round?.votedIds)[0] ?? null;
}

/** Who a voter may vote for: everyone else, or in a revote the tied players other than them. */
export function voteOptions(view: PlayerView, voterId: string): string[] {
  const pool = view.round?.revoteCandidates ?? seated(view);
  return pool.filter((id) => id !== voterId);
}

/** True once the last scheduled round has been scored. */
export function isFinalRound(view: PlayerView): boolean {
  const rounds = view.settings.rounds;
  return rounds !== 'endless' && view.roundsPlayed >= rounds;
}
