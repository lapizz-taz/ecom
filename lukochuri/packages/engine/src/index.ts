// @lukochuri/engine: the pure, deterministic rules of Lukochuri.
// The web app and the room server only call createGame, applyAction and viewFor.

export * from './types';
export { createGame, applyAction, AVATARS } from './actions';
export type { CreateGameOptions } from './actions';
export { viewFor } from './view';
export type {
  Card,
  ClueView,
  GameSummary,
  HistoryEntry,
  MeView,
  Outcome,
  PackInfo,
  PlayerSummary,
  PlayerView,
  PublicPlayer,
  RoundView,
} from './view';
export { computeDeltas, scoreRound, topBy } from './scoring';
export type { Award } from './scoring';
export { mulberry32, mulberry32Step, Rng } from './rng';
export { cleanText, matchGuess, normalizeGuess, textIn } from './text';
export {
  applySettingsPatch,
  defaultSettings,
  MODE_PRESETS,
  MODES,
  ROUND_OPTIONS,
  MIN_PLAYERS,
  MAX_PLAYERS,
  MIN_PLAYERS_FOR_TWO,
  AUTO_TWO_FROM,
  MIN_PLAYERS_FOR_THREE,
  CHAOS_MIN_FOR_TWO,
  MAX_IMPOSTER_STREAK,
  LAST_GASP_SEC,
  MAX_NAME_LENGTH,
  MAX_CLUE_LENGTH,
} from './settings';
export { deckKey, lastGaspPending, ROUND_PHASES } from './rules';
