import { describe, expect, it } from 'vitest';
import { cleanText, matchGuess, normalizeGuess } from '../src';

describe('cleanText', () => {
  it('strips HTML, control characters and extra spaces', () => {
    expect(cleanText('  <b>Hi</b>   there<script>x</script> ', 40)).toBe('Hi therex');
    expect(cleanText('a\u0000b\nc', 40)).toBe('a b c');
    expect(cleanText('1 < 2 > 0', 40)).toBe('1 0');
    expect(cleanText('a < b', 40)).toBe('a b');
  });

  it('cuts to the limit and handles non-strings', () => {
    expect(cleanText('abcdefghijklmnopqrstuvwxyz', 16)).toBe('abcdefghijklmnop');
    expect(cleanText('রাফসান আহমেদ চৌধুরী', 6)).toBe('রাফসান');
    expect(cleanText(42, 10)).toBe('');
    expect(cleanText('   ', 10)).toBe('');
  });
});

describe('Last Gasp matching', () => {
  const word = { en: 'Ice Cream', bn: 'আইসক্রিম', aliases: ['icecream', 'kulfi'] };

  it('is case-insensitive and ignores spaces and punctuation', () => {
    expect(matchGuess('ice cream', word)).toBe(true);
    expect(matchGuess('  ICE-CREAM!! ', word)).toBe(true);
    expect(matchGuess('Ice.Cream?', word)).toBe(true);
    expect(matchGuess('"icecream"', word)).toBe(true);
  });

  it('accepts the Bangla form, with punctuation and joiners', () => {
    expect(matchGuess('আইসক্রিম', word)).toBe(true);
    expect(matchGuess('আইসক্রিম।', word)).toBe(true);
    expect(matchGuess(' আইস ক্রিম ', word)).toBe(true);
    expect(matchGuess('আইস‌ক্রিম', word)).toBe(true);
  });

  it('accepts aliases and rejects wrong or empty guesses', () => {
    expect(matchGuess('Kulfi', word)).toBe(true);
    expect(matchGuess('cream', word)).toBe(false);
    expect(matchGuess('', word)).toBe(false);
    expect(matchGuess('!!!', word)).toBe(false);
    expect(matchGuess('kulfi', { en: 'Kulfi', bn: 'কুলফি' })).toBe(true);
  });

  it('normalizes full-width and composed forms', () => {
    expect(normalizeGuess('ＫＵＬＦＩ')).toBe('kulfi');
  });
});
