import { describe, expect, it } from 'vitest';
import { MODES, type ErrorCode, type Notice } from '@lukochuri/engine';
import {
  bn,
  en,
  hi,
  formatNumber,
  pick,
  placeholders,
  toBanglaDigits,
  translate,
  translateCount,
  type MessageKey,
} from '../src/i18n';

const keys = Object.keys(en) as MessageKey[];

// Values that are fine without Bangla script in bn.ts.
const LATIN_OK: MessageKey[] = [
  'settings.language.en',
  'settings.language.hi',
  'online.codePlaceholder',
];

const ERROR_CODES: ErrorCode[] = [
  'INVALID_ACTION',
  'WRONG_PHASE',
  'NOT_ALLOWED',
  'UNKNOWN_PLAYER',
  'DUPLICATE_ID',
  'INVALID_NAME',
  'ROOM_FULL',
  'INVALID_SETTINGS',
  'NOT_ENOUGH_PLAYERS',
  'NO_CATALOG',
  'NO_WORDS',
  'ALREADY_DONE',
  'NOT_YOUR_TURN',
  'EMPTY_CLUE',
  'SELF_VOTE',
  'ALREADY_VOTED',
  'INVALID_TARGET',
  'TIMER_NOT_DONE',
  'PAUSED',
];
const NOTICES: Notice[] = ['TWO_IMPOSTERS_NEED_4', 'THREE_IMPOSTERS_NEED_6'];

describe('UI dictionaries', () => {
  it('have the same keys in English and Bangla', () => {
    expect(Object.keys(bn).sort()).toEqual(keys.slice().sort());
  });

  it('use the same placeholders in both languages', () => {
    for (const key of keys) expect(placeholders(bn[key]), key).toEqual(placeholders(en[key]));
  });

  it('have no empty strings, and Bangla in every Bangla string', () => {
    for (const key of keys) {
      expect(en[key].trim(), key).not.toBe('');
      expect(bn[key].trim(), key).not.toBe('');
      if (!LATIN_OK.includes(key)) expect(bn[key], key).toMatch(/[ঀ-৿]/);
    }
  });

  it('have every key in Hindi, with the same placeholders, in Devanagari', () => {
    expect(Object.keys(hi).sort()).toEqual(keys.slice().sort());
    for (const key of keys) {
      expect(placeholders(hi[key]), key).toEqual(placeholders(en[key]));
      expect(hi[key].trim(), key).not.toBe('');
      if (!LATIN_OK.includes(key) && !['settings.language.bn', 'packs.adult'].includes(key)) {
        expect(hi[key], key).toMatch(/[ऀ-ॿ]/);
      }
      if (key !== 'settings.language.bn') expect(hi[key], key).not.toMatch(/[ঀ-৿]/);
    }
  });

  it('cover every engine error code, notice and mode', () => {
    for (const code of ERROR_CODES) expect(keys).toContain(`error.${code}`);
    for (const notice of NOTICES) expect(keys).toContain(`notice.${notice}`);
    for (const mode of MODES) {
      expect(keys).toContain(`mode.${mode}`);
      expect(keys).toContain(`mode.${mode}.desc`);
    }
  });

  it('pair every plural key', () => {
    for (const key of keys.filter((k) => k.endsWith('.one'))) {
      expect(keys).toContain(key.replace(/\.one$/, '.other'));
    }
  });
});

describe('translate', () => {
  it('fills placeholders, with Bangla digits in Bangla', () => {
    expect(translate('en', 'clues.round', { n: 2, total: 3 })).toBe('Round 2 of 3');
    expect(translate('bn', 'clues.round', { n: 2, total: 3 })).toBe('রাউন্ড ২ / ৩');
    expect(translate('bn', 'clues.speaking', { name: 'Rafi' })).toBe('Rafi ক্লু দিচ্ছে');
    expect(translate('en', 'clues.speaking')).toBe('{name} gives a clue');
  });

  it('picks plurals', () => {
    expect(translateCount('en', 'packs.words', 1)).toBe('1 word');
    expect(translateCount('en', 'packs.words', 60)).toBe('60 words');
    expect(translateCount('bn', 'packs.words', 60)).toBe('৬০টা শব্দ');
  });

  it('formats numbers and word pairs', () => {
    expect(toBanglaDigits(2026)).toBe('২০২৬');
    expect(formatNumber(15, 'en')).toBe('15');
    expect(pick({ en: 'Fuchka', bn: 'ফুচকা' }, 'bn')).toBe('ফুচকা');
    expect(pick({ en: 'Fuchka', bn: 'ফুচকা' }, 'en')).toBe('Fuchka');
    expect(pick({ en: 'Samosa', hi: 'समोसा' }, 'hi')).toBe('समोसा');
    expect(pick({ en: 'Samosa' }, 'hi')).toBe('Samosa');
  });
});
