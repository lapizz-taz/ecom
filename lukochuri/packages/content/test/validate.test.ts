import { describe, expect, it } from 'vitest';
import { MIN_CUSTOM_WORDS, validatePacks } from '../src/validate';

function word(i: number, extra: Record<string, unknown> = {}) {
  return {
    id: `w${i}`,
    en: `Thing ${i}`,
    bn: `জিনিস ${i}`,
    close: { en: `Item ${i}`, bn: `বস্তু ${i}` },
    hints: [{ en: 'Some hint', bn: 'একটা ইঙ্গিত' }],
    ...extra,
  };
}

function pack(n: number, extra: Record<string, unknown> = {}, words?: unknown[]) {
  return {
    id: 'test-pack',
    lang: 'bn',
    name: { en: 'Test', bn: 'পরীক্ষা' },
    emoji: '🧪',
    premium: false,
    words: words ?? Array.from({ length: n }, (_, i) => word(i)),
    ...extra,
  };
}

const builtIn = { builtIn: true };

describe('validatePacks', () => {
  it('accepts a good pack and counts its words', () => {
    const r = validatePacks([pack(60)], builtIn);
    expect(r.errors).toEqual([]);
    expect(r.counts).toEqual([
      { id: 'test-pack', name: 'Test', words: 60, premium: false, adult: false, minimum: 60 },
    ]);
  });

  it('enforces the minimum sizes: 60 free, 30 premium, 5 custom', () => {
    expect(validatePacks([pack(59)], builtIn).errors[0]).toMatch(/59 words, needs at least 60/);
    expect(validatePacks([pack(30, { premium: true })], builtIn).ok).toBe(true);
    expect(validatePacks([pack(29, { premium: true })], builtIn).ok).toBe(false);
    expect(validatePacks([pack(MIN_CUSTOM_WORDS)]).ok).toBe(true);
    expect(validatePacks([pack(MIN_CUSTOM_WORDS - 1)]).ok).toBe(false);
  });

  it('fails on schema problems', () => {
    const bad = [
      pack(60, { id: 'Bad Id' }),
      pack(60, { extra: 1 }),
      pack(60, {}, [word(1, { hints: [] }), ...Array.from({ length: 59 }, (_, i) => word(i + 2))]),
      pack(60, {}, [word(1, { id: 'Not Kebab' })]),
      { id: 'x' },
      null,
    ];
    for (const p of bad) expect(validatePacks([p], builtIn).ok).toBe(false);
  });

  it('fails when a Bangla pack has no Bangla', () => {
    const cases = [
      word(1, { bn: 'Thing' }),
      word(1, { close: { en: 'Item', bn: 'Item' } }),
      word(1, { hints: [{ en: 'Hint', bn: 'Hint' }] }),
    ];
    for (const w of cases) {
      const r = validatePacks(
        [pack(60, {}, [w, ...Array.from({ length: 59 }, (_, i) => word(i + 2))])],
        builtIn,
      );
      expect(r.errors.join('\n')).toMatch(/is not in Bangla/);
    }
    expect(validatePacks([pack(60, { name: { en: 'T', bn: 'T' } })], builtIn).errors[0]).toMatch(
      /name.bn is not in Bangla/,
    );
  });

  it('needs a close word in built-in packs only, and it must differ', () => {
    const noClose = { ...word(1) } as Record<string, unknown>;
    delete noClose.close;
    const rest = Array.from({ length: 59 }, (_, i) => word(i + 2));
    expect(validatePacks([pack(60, {}, [noClose, ...rest])], builtIn).errors[0]).toMatch(
      /missing close/,
    );
    expect(validatePacks([pack(60, {}, [noClose, ...rest])]).ok).toBe(true);
    const same = word(1, { close: { en: 'thing 1!', bn: 'অন্য' } });
    expect(validatePacks([pack(60, {}, [same, ...rest])], builtIn).errors[0]).toMatch(
      /same as the word/,
    );
  });

  it('fails when a hint gives the word away', () => {
    const rest = Array.from({ length: 59 }, (_, i) => word(i + 2));
    const en = word(1, { en: 'Kettle', hints: [{ en: 'A kettle for tea', bn: 'চা' }] });
    const bn = word(1, { bn: 'কেটলি', hints: [{ en: 'Tea', bn: 'চায়ের কেটলি' }] });
    expect(validatePacks([pack(60, {}, [en, ...rest])], builtIn).errors[0]).toMatch(
      /gives the word away/,
    );
    expect(validatePacks([pack(60, {}, [bn, ...rest])], builtIn).errors[0]).toMatch(
      /gives the word away/,
    );
    const fine = word(1, { en: 'Cat', hints: [{ en: 'Catches mice', bn: 'ইঁদুর ধরে' }] });
    expect(validatePacks([pack(60, {}, [fine, ...rest])], builtIn).ok).toBe(true);
  });

  it('fails on duplicates in a pack and across packs', () => {
    const rest = Array.from({ length: 58 }, (_, i) => word(i + 3));
    const dupId = [word(1), word(1, { en: 'Other', bn: 'অন্যটা' }), ...rest];
    expect(validatePacks([pack(60, {}, dupId)], builtIn).errors[0]).toMatch(/duplicate word id/);
    const dupEn = [word(1), word(2, { en: 'THING 1' }), ...rest];
    expect(validatePacks([pack(60, {}, dupEn)], builtIn).errors.join()).toMatch(/duplicates w1/);
    const aliasClash = [word(1), word(2, { aliases: ['thing 1'] }), ...rest];
    expect(validatePacks([pack(60, {}, aliasClash)], builtIn).errors.join()).toMatch(
      /duplicates w1/,
    );
    const a = pack(60);
    const b = pack(60, { id: 'other-pack' });
    const r = validatePacks([a, b], builtIn);
    expect(r.errors.some((e) => /is also in test-pack/.test(e))).toBe(true);
    expect(validatePacks([a, a], builtIn).errors).toContain('test-pack: duplicate pack id');
  });

  it('fails on brand names in built-in packs', () => {
    const rest = Array.from({ length: 59 }, (_, i) => word(i + 2));
    const branded = word(1, { en: 'Pepsi' });
    expect(validatePacks([pack(60, {}, [branded, ...rest])], builtIn).errors[0]).toMatch(
      /brand name/,
    );
    const apple = word(1, { en: 'Apple' });
    expect(validatePacks([pack(60, {}, [apple, ...rest])], builtIn).ok).toBe(true);
  });

  it('adult packs must be premium', () => {
    expect(validatePacks([pack(60, { adult: true })], builtIn).errors[0]).toMatch(
      /must be premium/,
    );
    expect(validatePacks([pack(30, { adult: true, premium: true })], builtIn).ok).toBe(true);
  });
});
