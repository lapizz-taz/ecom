import { describe, expect, it } from 'vitest';
import { applyAction, createGame, MODES, type GameState, type Mode } from '@lukochuri/engine';
import {
  BUILT_IN_PACKS,
  catalogFor,
  DEFAULT_PACKS,
  packsFor,
  isPackLocked,
  MIN_FREE_WORDS,
  MIN_PREMIUM_WORDS,
  PARTY_PASS_ENFORCED,
  validatePacks,
} from '../src';

const FREE = [
  'deshi-food',
  'dhaka-life',
  'animals',
  'cricket',
  'campus',
  'eid-festivals',
  'jobs',
  'places',
  'objects',
];
const PREMIUM = ['streetwear', 'movies-drama', 'spicy', 'pagla', 'dushtu'];
const EN_FREE = [
  'en-food',
  'en-animals',
  'en-everyday',
  'en-jobs',
  'en-places',
  'en-sports',
  'en-travel',
  'en-nature',
];
const EN_PREMIUM = ['en-movies', 'en-fashion', 'en-spicy', 'en-crazy'];
const HI_FREE = [
  'hi-khana',
  'hi-shahar',
  'hi-janwar',
  'hi-cricket',
  'hi-college',
  'hi-tyohar',
  'hi-kaam',
  'hi-jagah',
  'hi-cheezein',
];
const HI_PREMIUM = ['hi-filmy', 'hi-fashion', 'hi-masala', 'hi-pagalpan'];
const ALL_PREMIUM = [...PREMIUM, ...EN_PREMIUM, ...HI_PREMIUM];
const ADULT = ['spicy', 'pagla', 'dushtu', 'en-spicy', 'en-crazy', 'hi-masala', 'hi-pagalpan'];

describe('built-in packs', () => {
  it('pass validation', () => {
    const r = validatePacks([...BUILT_IN_PACKS], { builtIn: true });
    expect(r.errors).toEqual([]);
  });

  it('are the packs in the spec, with the right flags and sizes', () => {
    expect(BUILT_IN_PACKS.map((p) => p.id)).toEqual([
      ...FREE,
      ...PREMIUM,
      ...EN_FREE,
      ...EN_PREMIUM,
      ...HI_FREE,
      ...HI_PREMIUM,
    ]);
    for (const p of BUILT_IN_PACKS) {
      const premium = ALL_PREMIUM.includes(p.id);
      expect(p.premium, p.id).toBe(premium);
      expect(p.adult === true, p.id).toBe(ADULT.includes(p.id));
      expect(p.words.length, p.id).toBeGreaterThanOrEqual(
        premium ? MIN_PREMIUM_WORDS : MIN_FREE_WORDS,
      );
      for (const w of p.words) {
        expect(w.close, `${p.id}/${w.id}`).toBeDefined();
        expect(w.hints.length, `${p.id}/${w.id}`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('the flagship packs are fully written: two hints on every word', () => {
    for (const id of ['deshi-food', 'dhaka-life', 'animals']) {
      const p = BUILT_IN_PACKS.find((x) => x.id === id);
      for (const w of p?.words ?? []) expect(w.hints.length, `${id}/${w.id}`).toBe(2);
    }
  });

  it('each language has its default packs, free and in that language', () => {
    for (const lang of ['en', 'bn', 'hi'] as const) {
      for (const id of DEFAULT_PACKS[lang]) {
        const pack = BUILT_IN_PACKS.find((p) => p.id === id);
        expect(pack?.premium, id).toBe(false);
        expect(pack?.lang, id).toBe(lang);
      }
    }
  });

  it('gives each language only its own ready-made packs', () => {
    for (const lang of ['en', 'bn', 'hi'] as const) {
      const ids = catalogFor({ lang, adult: true }).packs.map((p) => p.id);
      expect(ids.length).toBeGreaterThanOrEqual(10);
      expect(packsFor(lang).every((p) => p.lang === lang)).toBe(true);
      for (const p of BUILT_IN_PACKS) expect(ids.includes(p.id)).toBe(p.lang === lang);
    }
  });

  it('keeps Bangla out of the English and Hindi packs', () => {
    for (const p of [...packsFor('en'), ...packsFor('hi')]) {
      expect(JSON.stringify(p), p.id).not.toMatch(/[ঀ-৿]/);
    }
  });
});

describe('catalog', () => {
  it('hides 18+ packs unless they are switched on', () => {
    expect(catalogFor().packs.map((p) => p.id)).not.toContain('spicy');
    expect(catalogFor({ adult: true }).packs.map((p) => p.id)).toContain('spicy');
  });

  it('opens every pack while the Party Pass is not enforced, and adds custom packs', () => {
    expect(PARTY_PASS_ENFORCED).toBe(false);
    expect(BUILT_IN_PACKS.some((p) => isPackLocked(p))).toBe(false);
    const custom = { ...BUILT_IN_PACKS[0]!, id: 'my-pack', premium: false };
    expect(catalogFor({ custom: [custom] }).packs.at(-1)?.id).toBe('my-pack');
  });
});

describe('every pack plays in every mode', () => {
  const catalog = catalogFor({ adult: true });
  const modes = MODES.filter((m) => m !== 'ghostRound');
  for (const pack of BUILT_IN_PACKS) {
    it(pack.id, () => {
      for (const mode of [...modes, 'ghostRound' as Mode]) {
        const online = mode === 'ghostRound';
        let s: GameState = createGame({
          id: 'g',
          seed: 7,
          online,
          settings: { packIds: [pack.id], mode, rounds: 'endless' },
        });
        const step = (a: Parameters<typeof applyAction>[1]) => {
          const r = applyAction(s, a, { now: 0, catalog });
          if (!r.ok) throw new Error(`${pack.id} ${mode} ${a.type}: ${r.error.code}`);
          s = r.state;
        };
        for (let i = 0; i < 7; i++) step({ type: 'addPlayer', id: `p${i}`, name: `P${i}` });
        step({ type: 'startGame' });
        const seen = new Set<string>();
        for (let r = 0; r < pack.words.length; r++) {
          seen.add(s.round!.wordId);
          step({ type: 'endGame' });
          step({ type: 'playAgain' });
          step({ type: 'startGame' });
        }
        expect(seen.size, `${pack.id} ${mode}`).toBeGreaterThan(1);
      }
    });
  }
});
