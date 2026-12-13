// Settings: defaults, mode presets and validation.

import type { Mode, Settings } from './types';

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 20;
/** Two imposters (setting 2, double trouble) need this many players. */
export const MIN_PLAYERS_FOR_TWO = 4;
/** Three imposters (setting 3) need this many players. */
export const MIN_PLAYERS_FOR_THREE = 6;
/** "Auto" picks two imposters from this many players. */
export const AUTO_TWO_FROM = 7;
/** Chaos may pick 2 imposters from this many players. */
export const CHAOS_MIN_FOR_TWO = 6;
export const MAX_IMPOSTER_STREAK = 2;
export const LAST_GASP_SEC = 20;
export const MAX_NAME_LENGTH = 16;
export const MAX_CLUE_LENGTH = 40;
export const MAX_ROUNDS = 50;

export const MODES: readonly Mode[] = [
  'classic',
  'easy',
  'blind',
  'doubleTrouble',
  'ghostRound',
  'chaos',
];
export const ROUND_OPTIONS = [3, 5, 7, 10, 'endless'] as const;

export const MODE_PRESETS: Record<Mode, Partial<Settings>> = {
  classic: { imposterCount: 1, hint: 'off' },
  easy: { imposterCount: 1, hint: 'vague' },
  blind: { imposterCount: 1, hint: 'off' },
  doubleTrouble: { imposterCount: 2, hint: 'off' },
  ghostRound: { imposterCount: 1, hint: 'off' },
  chaos: { hint: 'off' },
};

export function defaultSettings(online: boolean): Settings {
  return {
    mode: 'classic',
    imposterCount: 1,
    clueRounds: 2,
    clueTimerSec: 0,
    discussionSec: 90,
    voteSec: online ? 60 : 0,
    hint: 'off',
    imposterNeverFirst: true,
    imposterTeam: true,
    lastGasp: true,
    rounds: 5,
    packIds: [],
    language: 'en',
  };
}

const ALLOWED: { [K in keyof Settings]?: readonly unknown[] } = {
  mode: MODES,
  imposterCount: [1, 2, 3, 'auto'],
  clueRounds: [1, 2, 3],
  clueTimerSec: [0, 15, 30, 45],
  discussionSec: [0, 60, 90, 120],
  voteSec: [0, 30, 60, 90],
  hint: ['off', 'vague', 'strong'],
  imposterNeverFirst: [true, false],
  imposterTeam: [true, false],
  lastGasp: [true, false],
  language: ['en', 'bn', 'hi'],
};

export type SettingsCheck = { ok: true; settings: Settings } | { ok: false; message: string };

/**
 * Applies a partial change. A new mode applies its preset first, then the other fields in the
 * patch, so { mode: 'easy', hint: 'strong' } gives easy mode with strong hints.
 */
export function applySettingsPatch(
  current: Settings,
  patch: unknown,
  online: boolean,
): SettingsCheck {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, message: 'Settings must be an object.' };
  }
  const p = patch as Record<string, unknown>;
  const next: Settings = { ...current, packIds: current.packIds.slice() };

  if ('mode' in p) {
    if (!MODES.includes(p.mode as Mode)) return { ok: false, message: 'Unknown mode.' };
    const mode = p.mode as Mode;
    if (mode === 'ghostRound' && !online) {
      return { ok: false, message: 'Ghost Round is for online rooms only.' };
    }
    Object.assign(next, MODE_PRESETS[mode], { mode });
  }

  for (const [key, value] of Object.entries(p)) {
    if (key === 'mode') continue;
    if (key === 'rounds') {
      const ok =
        value === 'endless' ||
        (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_ROUNDS);
      if (!ok) return { ok: false, message: 'Rounds must be 1 to 50 or endless.' };
      next.rounds = value as Settings['rounds'];
      continue;
    }
    if (key === 'packIds') {
      if (
        !Array.isArray(value) ||
        value.length > 100 ||
        !value.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 80)
      ) {
        return { ok: false, message: 'packIds must be a list of pack ids.' };
      }
      next.packIds = Array.from(new Set(value as string[]));
      continue;
    }
    const allowed = ALLOWED[key as keyof Settings];
    if (!allowed) return { ok: false, message: `Unknown setting: ${key}.` };
    if (!allowed.includes(value)) return { ok: false, message: `Invalid value for ${key}.` };
    (next as unknown as Record<string, unknown>)[key] = value;
  }
  return { ok: true, settings: next };
}
