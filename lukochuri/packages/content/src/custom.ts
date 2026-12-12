// Custom packs: made by players in the pack editor, kept on their phone, shared as a link.
//
// A custom pack is simpler than a built-in one: each word is one text in any language, and the
// close word (blind mode) and the hint are one optional text each. toEnginePack() turns it into
// an ordinary engine Pack, so the engine plays it like any other, whatever the game's language.
//
// The word is kept in `en` whatever its language; `bn` is only filled in packs made before the
// editor had one column (12 Dec 2026), and is still read.
//
// Share links carry the whole pack in the URL hash (#pack=…), which never reaches a server:
// JSON, deflate-compressed where the browser can, then base64url.

import { cleanText, normalizeGuess, type Pack } from '@lukochuri/engine';
import { z } from 'zod';
import { MIN_CUSTOM_WORDS } from './validate';

export const MAX_CUSTOM_WORDS = 150;
export const MAX_CUSTOM_PACKS = 30;
export const CUSTOM_NAME_LENGTH = 30;
export const CUSTOM_WORD_LENGTH = 40;
export const CUSTOM_PREFIX = 'custom-';

export interface CustomWord {
  en: string;
  bn: string;
  close: string;
  hint: string;
}

export interface CustomPack {
  /** custom-xxxxxxxx: kept when the pack is shared, so importing it twice replaces it. */
  id: string;
  name: string;
  emoji: string;
  words: CustomWord[];
}

const clean = (max: number) =>
  z
    .string()
    .max(max * 4)
    .transform((s) => cleanText(s, max));

const CustomWordSchema = z
  .object({
    en: clean(CUSTOM_WORD_LENGTH),
    bn: clean(CUSTOM_WORD_LENGTH),
    close: clean(CUSTOM_WORD_LENGTH),
    hint: clean(CUSTOM_WORD_LENGTH),
  })
  .strict()
  .refine((w) => w.en !== '' || w.bn !== '', 'a word needs English or Bangla');

/** A complete custom pack, as stored, shared and sent to a room. Text is cleaned on parse. */
export const CustomPackSchema = z
  .object({
    id: z.string().regex(/^custom-[a-z0-9]{6,16}$/),
    name: clean(CUSTOM_NAME_LENGTH).refine((s) => s !== '', 'a pack needs a name'),
    emoji: z
      .string()
      .max(32)
      .transform((s) => Array.from(cleanText(s, 8)).slice(0, 4).join('') || '✏️'),
    words: z.array(CustomWordSchema).min(MIN_CUSTOM_WORDS).max(MAX_CUSTOM_WORDS),
  })
  .strict();

export function newCustomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  return CUSTOM_PREFIX + Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('');
}

export function emptyWord(): CustomWord {
  return { en: '', bn: '', close: '', hint: '' };
}

export function isCustomPackId(id: string): boolean {
  return id.startsWith(CUSTOM_PREFIX);
}

/** Words with something written in them (the editor keeps empty rows while typing). */
export function filledWords(words: CustomWord[]): CustomWord[] {
  return words.filter((w) => w.en.trim() !== '' || w.bn.trim() !== '');
}

export type CustomProblem =
  | { code: 'name' }
  | { code: 'minWords'; min: number }
  | { code: 'maxWords'; max: number }
  | { code: 'duplicate'; index: number }
  | { code: 'closeSame'; index: number };

/** What stops a pack from being saved, in the editor's order. Empty rows are ignored. */
export function customProblems(pack: Pick<CustomPack, 'name' | 'words'>): CustomProblem[] {
  const problems: CustomProblem[] = [];
  if (!cleanText(pack.name, CUSTOM_NAME_LENGTH)) problems.push({ code: 'name' });
  const words = filledWords(pack.words);
  if (words.length < MIN_CUSTOM_WORDS) problems.push({ code: 'minWords', min: MIN_CUSTOM_WORDS });
  if (words.length > MAX_CUSTOM_WORDS) problems.push({ code: 'maxWords', max: MAX_CUSTOM_WORDS });
  const seen = new Set<string>();
  pack.words.forEach((w, index) => {
    if (!w.en.trim() && !w.bn.trim()) return;
    const forms = [w.en, w.bn].map((f) => normalizeGuess(f)).filter(Boolean);
    if (forms.some((f) => seen.has(f))) problems.push({ code: 'duplicate', index });
    forms.forEach((f) => seen.add(f));
    const close = normalizeGuess(w.close);
    if (close && forms.includes(close)) problems.push({ code: 'closeSame', index });
  });
  return problems;
}

/** Checks and cleans a pack from anywhere (storage, a link, a socket). Null if it is not one. */
export function parseCustomPack(input: unknown): CustomPack | null {
  const parsed = CustomPackSchema.safeParse(input);
  if (!parsed.success) return null;
  const pack = { ...parsed.data, words: parsed.data.words.filter((w) => w.en || w.bn) };
  if (pack.words.length < MIN_CUSTOM_WORDS) return null;
  return pack;
}

const same = (text: string) => ({ en: text, bn: text, hi: text });

/** The engine's view of a custom pack. Words fill in the other language from the one given. */
export function toEnginePack(pack: CustomPack): Pack {
  return {
    id: pack.id,
    // Custom packs show in every language; their words are shown as they were written.
    lang: 'en',
    name: same(pack.name),
    emoji: pack.emoji,
    premium: false,
    words: filledWords(pack.words).map((w, i) => {
      const en = w.en || w.bn;
      const bn = w.bn || w.en;
      // A word with no hint of its own gets the pack's name: the imposter knows that anyway.
      const hint = w.hint || pack.name;
      return {
        id: `w${i + 1}`,
        en,
        bn,
        hi: en,
        ...(w.close ? { close: same(w.close) } : {}),
        hints: [same(hint)],
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Share links

/** Compact form in a link: [en, bn, close, hint] per word, trailing blanks left off. */
interface Wire {
  i: string;
  n: string;
  e: string;
  w: string[][];
}

function toWire(pack: CustomPack): Wire {
  return {
    i: pack.id,
    n: pack.name,
    e: pack.emoji,
    w: filledWords(pack.words).map((w) => {
      const row = [w.en, w.bn, w.close, w.hint];
      while (row.length > 1 && row[row.length - 1] === '') row.pop();
      return row;
    }),
  };
}

function fromWire(wire: unknown): CustomPack | null {
  if (!wire || typeof wire !== 'object') return null;
  const { i, n, e, w } = wire as Partial<Wire>;
  if (!Array.isArray(w) || w.length > MAX_CUSTOM_WORDS) return null;
  return parseCustomPack({
    id: i,
    name: n,
    emoji: e,
    words: w.map((row) => {
      const [en = '', bn = '', close = '', hint = ''] = Array.isArray(row)
        ? row.map((x) => (typeof x === 'string' ? x : ''))
        : [];
      return { en, bn, close, hint };
    }),
  });
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

const canCompress = () =>
  typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

type Stream = { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> };

/** Runs bytes through a (de)compression stream; null once the output passes `limit`. */
async function pipe(
  bytes: Uint8Array,
  stream: Stream,
  limit = Infinity,
): Promise<Uint8Array | null> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  const reader = source.pipeThrough(stream).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const MAX_UNPACKED = 200_000;

/** Links can be at most this long once encoded (about 4x a full 150-word Bangla pack). */
export const MAX_LINK_PAYLOAD = 60_000;

/**
 * The pack as the part of a share link after "#pack=". "z" + deflate where the browser can
 * compress, "j" + plain JSON otherwise; both base64url.
 */
export async function encodePackLink(pack: CustomPack): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(toWire(pack)));
  const packed = canCompress()
    ? await pipe(json, new CompressionStream('deflate-raw') as Stream)
    : null;
  return packed ? 'z' + toBase64Url(packed) : 'j' + toBase64Url(json);
}

/** Reads a "#pack=" value. Null for anything that is not a valid pack. Never throws. */
export async function decodePackLink(payload: string): Promise<CustomPack | null> {
  if (!payload || payload.length > MAX_LINK_PAYLOAD) return null;
  const kind = payload[0];
  const bytes = fromBase64Url(payload.slice(1));
  if (!bytes) return null;
  try {
    let json: Uint8Array | null = null;
    if (kind === 'j') json = bytes;
    else if (kind === 'z' && canCompress()) {
      // A small link must not unpack into something huge.
      json = await pipe(bytes, new DecompressionStream('deflate-raw') as Stream, MAX_UNPACKED);
    }
    if (!json) return null;
    return fromWire(JSON.parse(new TextDecoder().decode(json)));
  } catch {
    return null;
  }
}

/** Finds "#pack=…" in a URL hash. */
export function packPayloadFrom(hash: string): string | null {
  const m = /(?:^#|&)pack=([^&]+)/.exec(hash);
  return m ? (m[1] as string) : null;
}
