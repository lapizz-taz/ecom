// Tiny i18n: two dictionaries, {placeholder} filling, .one/.other plurals and Bangla digits.

import { bn } from './bn';
import { en, type Dictionary, type MessageKey } from './en';

export type UiLang = 'en' | 'bn';
export type { Dictionary, MessageKey };
export { en, bn };

export const DICTIONARIES: Record<UiLang, Dictionary> = { en, bn };

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

/** 2026 → ২০২৬ */
export function toBanglaDigits(value: string | number): string {
  return String(value).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)] as string);
}

/** Numbers in the UI language's digits. */
export function formatNumber(value: number, lang: UiLang): string {
  return lang === 'bn' ? toBanglaDigits(value) : String(value);
}

export type Vars = Record<string, string | number>;

/** The placeholders a message uses, e.g. ['name', 'count']. */
export function placeholders(message: string): string[] {
  return [...message.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string).sort();
}

function fill(message: string, lang: UiLang, vars: Vars = {}): string {
  return message.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const v = vars[name];
    if (v === undefined) return whole;
    return typeof v === 'number' ? formatNumber(v, lang) : v;
  });
}

export function translate(lang: UiLang, key: MessageKey, vars?: Vars): string {
  return fill(DICTIONARIES[lang][key] ?? en[key], lang, vars);
}

type PluralBase = MessageKey extends infer K ? (K extends `${infer B}.one` ? B : never) : never;

/** translateCount('en', 'packs.words', 3) → "3 words" */
export function translateCount(lang: UiLang, base: PluralBase, count: number, vars?: Vars): string {
  const key = `${base}.${count === 1 ? 'one' : 'other'}` as MessageKey;
  return translate(lang, key, { ...vars, count });
}

/** A Text-like pair in the chosen word language ('both' joins them). */
export function pick(text: { en: string; bn: string }, lang: UiLang | 'both'): string {
  if (lang === 'both') return text.en === text.bn ? text.en : `${text.bn} · ${text.en}`;
  return text[lang];
}
