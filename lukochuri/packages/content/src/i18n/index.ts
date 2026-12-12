// Tiny i18n: three dictionaries (English, Bangla, Hindi), {placeholder} filling, .one/.other
// plurals and Bangla digits. Hindi uses the usual 0–9.

import { textIn, type Lang, type Text } from '@lukochuri/engine';
import { bn } from './bn';
import { en, type Dictionary, type MessageKey } from './en';
import { hi } from './hi';

export type UiLang = Lang;
export type { Dictionary, MessageKey };
export { en, bn, hi };

export const DICTIONARIES: Record<UiLang, Dictionary> = { en, bn, hi };

/** Each language's own name, as shown in the language list. */
export const LANGUAGE_NAMES: Record<UiLang, string> = { en: 'English', bn: 'বাংলা', hi: 'हिन्दी' };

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

/** A text in the chosen language, falling back to English (or any language the text has). */
export function pick(text: Text, lang: UiLang | string): string {
  return textIn(text, lang);
}
