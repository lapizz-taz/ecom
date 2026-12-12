// The UI's text, always from the dictionaries in @lukochuri/content (no hard-coded strings).

import {
  en,
  formatNumber,
  translate,
  translateCount,
  type MessageKey,
  type UiLang,
  type Vars,
} from '@lukochuri/content/i18n';
import { textIn, type Language, type Text } from '@lukochuri/engine';
import { useApp } from '../store/app';

type CountBase = Parameters<typeof translateCount>[1];

export interface T {
  lang: UiLang;
  t: (key: MessageKey, vars?: Vars) => string;
  tc: (base: CountBase, count: number, vars?: Vars) => string;
  n: (value: number) => string;
  /** A pack, mode or word name in the UI language. */
  text: (value: Text) => string;
}

export function makeT(lang: UiLang): T {
  return {
    lang,
    t: (key, vars) => translate(lang, key, vars),
    tc: (base, count, vars) => translateCount(lang, base, count, vars),
    n: (value) => formatNumber(value, lang),
    text: (value) => textIn(value, lang),
  };
}

export function useT(): T {
  return makeT(useApp((s) => s.prefs.lang));
}

/** A secret word in the game's card language (falls back to the spelling it has). */
export function wordIn(value: Text, language: Language): string {
  return textIn(value, language);
}

/** The message for an error code from the engine or the room; unknown codes get a general one. */
export function errorKey(code: string): MessageKey {
  const key = `error.${code}`;
  return (key in en ? key : 'error.INVALID_ACTION') as MessageKey;
}
