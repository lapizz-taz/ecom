// Text cleaning (names, clues) and Last Gasp guess matching.

import type { Word } from './types';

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

/** True when the guess matches the word's English or Bangla form or any alias. */
export function matchGuess(guess: string, word: Pick<Word, 'en' | 'bn' | 'aliases'>): boolean {
  const g = normalizeGuess(guess);
  if (!g) return false;
  const forms = [word.en, word.bn, ...(word.aliases ?? [])];
  return forms.some((form) => normalizeGuess(form) === g);
}
