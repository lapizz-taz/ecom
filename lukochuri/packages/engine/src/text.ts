// Text cleaning (names, clues) and Last Gasp guess matching.

import type { Lang, Text, Word } from './types';

/** Strips HTML, control characters and extra spaces, then cuts to `max` characters. */
export function cleanText(input: unknown, max: number): string {
  if (typeof input !== 'string') return '';
  const plain = input
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(plain).slice(0, max).join('').trim();
}

/**
 * Normal form for comparing a guess with a word: case-insensitive, no punctuation or symbols,
 * no spaces, no zero-width joiners. Bangla letters and their vowel signs are kept.
 */
export function normalizeGuess(input: string): string {
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\p{Cf}]/gu, '')
    .replace(/\s+/gu, '');
}

/** True when the guess matches any form of the word (English or Latin spelling, Bangla, Hindi, aliases). */
export function matchGuess(
  guess: string,
  word: Pick<Word, 'en' | 'bn' | 'hi' | 'aliases'>,
): boolean {
  const g = normalizeGuess(guess);
  if (!g) return false;
  const forms = [word.en, word.bn, word.hi, ...(word.aliases ?? [])].filter(
    (f): f is string => !!f,
  );
  return forms.some((form) => normalizeGuess(form) === g);
}

/** The text in the language asked for, else English, else whatever the pack has. */
export function textIn(t: Text | null | undefined, lang: Lang | string): string {
  if (!t) return '';
  return t[lang as Lang] ?? t.en ?? t.bn ?? t.hi ?? '';
}
