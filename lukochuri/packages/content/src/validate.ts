// Pack validation beyond the schema: Bangla present, close words and hints, duplicates,
// minimum sizes, brand names. Used by `npm run validate:packs`, the tests and (later) the
// custom pack editor.

import { normalizeGuess } from '@lukochuri/engine';
import { LANGS } from '@lukochuri/engine';
import type { Lang, Pack } from '@lukochuri/engine';
import { PackSchema } from './schema';

export const MIN_FREE_WORDS = 60;
export const MIN_PREMIUM_WORDS = 30;
export const MIN_CUSTOM_WORDS = 5;

const BANGLA = /[ঀ-৿]/;
const DEVANAGARI = /[ऀ-ॿ]/;
const LATIN = /[A-Za-z]/;
const SCRIPT: Record<Lang, RegExp> = { en: LATIN, bn: BANGLA, hi: DEVANAGARI };
const NAME: Record<Lang, string> = {
  en: 'English letters',
  bn: 'Bangla',
  hi: 'Hindi (Devanagari)',
};

/** Brand and product names that must not appear in built-in packs (case-insensitive, whole word). */
export const BRAND_BLOCKLIST = [
  'coca-cola',
  'coke',
  'pepsi',
  'sprite',
  'fanta',
  'mojo',
  'red bull',
  'nescafe',
  'nestle',
  'horlicks',
  'maggi',
  'kfc',
  'mcdonalds',
  "mcdonald's",
  'pizza hut',
  'dominos',
  'burger king',
  'nike',
  'adidas',
  'puma',
  'gucci',
  'zara',
  'h&m',
  'levis',
  "levi's",
  'iphone',
  'ipad',
  'samsung',
  'xiaomi',
  'walton',
  'nokia',
  'oppo',
  'vivo',
  'huawei',
  'facebook',
  'instagram',
  'tiktok',
  'youtube',
  'whatsapp',
  'google',
  'netflix',
  'bkash',
  'nagad',
  'uber',
  'pathao',
  'foodpanda',
  'daraz',
  'grameenphone',
  'robi',
  'banglalink',
  'aarong',
  'bata',
  'pran',
  'radhuni',
  'lux',
  'sunsilk',
  'pepsodent',
  'colgate',
  'dettol',
  'savlon',
  'lifebuoy',
  'harpic',
  'surf excel',
  'toyota',
  'honda',
  'yamaha',
  'bajaj',
  'suzuki',
  'bmw',
  'mercedes',
  'lego',
  'barbie',
  'pokemon',
  'marvel',
  'disney',
  'batman',
  'superman',
  'spiderman',
  'spider-man',
  'bollywood',
  'dhallywood',
  'tollywood',
  'amul',
  'parle',
  'haldiram',
  'britannia',
  'dabur',
  'patanjali',
  'reliance',
  'jio',
  'airtel',
  'paytm',
  'phonepe',
  'flipkart',
  'amazon',
  'zomato',
  'swiggy',
  'maruti',
  'mahindra',
  'hero honda',
  'royal enfield',
  'starbucks',
  'walmart',
  'costco',
  'ikea',
  'microsoft',
  'xbox',
  'playstation',
  'nintendo',
  'tesla',
  'kleenex',
  'band-aid',
  'post-it',
  'velcro',
  'frisbee',
  'jacuzzi',
  'nutella',
  'oreo',
  'doritos',
  'kitkat',
  'snickers',
  'tupperware',
  'monopoly',
];

export interface ValidateOptions {
  /** Built-in packs: a close word on every word and the minimum sizes are required. */
  builtIn?: boolean;
}

export interface PackCount {
  id: string;
  name: string;
  words: number;
  premium: boolean;
  adult: boolean;
  minimum: number;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  counts: PackCount[];
}

const norm = (s: string) => normalizeGuess(s);

function containsWord(text: string, word: string): boolean {
  const t = text.toLowerCase();
  const w = word.toLowerCase().trim();
  if (!w) return false;
  if (BANGLA.test(w) || DEVANAGARI.test(w)) return t.includes(w);
  return new RegExp(`(^|[^a-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(t);
}

export function minimumFor(pack: Pick<Pack, 'premium'>, builtIn: boolean): number {
  if (!builtIn) return MIN_CUSTOM_WORDS;
  return pack.premium ? MIN_PREMIUM_WORDS : MIN_FREE_WORDS;
}

export function validatePacks(input: unknown[], options: ValidateOptions = {}): ValidationResult {
  const builtIn = options.builtIn ?? false;
  const errors: string[] = [];
  const counts: PackCount[] = [];
  const packIds = new Set<string>();
  // A word may be in one pack only among the packs of the same language.
  const seen = new Map<string, string>();

  input.forEach((raw, i) => {
    const parsed = PackSchema.safeParse(raw);
    if (!parsed.success) {
      const where = (raw as { id?: string })?.id ?? `#${i}`;
      for (const issue of parsed.error.issues) {
        errors.push(`${where}: ${issue.path.join('.')}: ${issue.message}`);
      }
      return;
    }
    const pack = parsed.data;
    const L = pack.lang;
    const script = SCRIPT[L];
    const at = (wordId: string, msg: string) => errors.push(`${pack.id}/${wordId}: ${msg}`);

    if (packIds.has(pack.id)) errors.push(`${pack.id}: duplicate pack id`);
    packIds.add(pack.id);
    if (!pack.name.en) errors.push(`${pack.id}: name.en is missing`);
    if (!script.test(pack.name[L] ?? '')) errors.push(`${pack.id}: name.${L} is not in ${NAME[L]}`);
    if (pack.adult && !pack.premium) errors.push(`${pack.id}: an adult pack must be premium`);
    if (builtIn) {
      // Built-in packs carry only their own language (and English spellings for Bangla and Hindi).
      for (const other of LANGS) {
        if (other !== L && other !== 'en' && JSON.stringify(pack).includes(`"${other}":`)) {
          errors.push(`${pack.id}: a ${L} pack has "${other}" text`);
        }
      }
    }

    const minimum = minimumFor(pack, builtIn);
    counts.push({
      id: pack.id,
      name: pack.name.en ?? pack.id,
      words: pack.words.length,
      premium: pack.premium,
      adult: pack.adult === true,
      minimum,
    });
    if (pack.words.length < minimum) {
      errors.push(`${pack.id}: ${pack.words.length} words, needs at least ${minimum}`);
    }

    const ids = new Set<string>();
    const inPack = new Map<string, string>();
    for (const w of pack.words) {
      if (ids.has(w.id)) at(w.id, 'duplicate word id');
      ids.add(w.id);

      const word = w[L] ?? '';
      if (!script.test(word)) at(w.id, `${L} "${word}" is not in ${NAME[L]}`);
      if (!LATIN.test(w.en)) at(w.id, `en "${w.en}" has no Latin letters`);
      if (builtIn && !w.close) at(w.id, 'missing close word (blind mode)');
      if (w.close) {
        const close = w.close[L] ?? '';
        if (!script.test(close)) at(w.id, `close.${L} is not in ${NAME[L]}`);
        if (norm(close) === norm(word) || (w.close.en && norm(w.close.en) === norm(w.en))) {
          at(w.id, 'close word is the same as the word');
        }
      }
      w.hints.forEach((h, n) => {
        const hint = h[L] ?? '';
        if (!script.test(hint)) at(w.id, `hints[${n}].${L} is not in ${NAME[L]}`);
        if (
          containsWord(hint, word) ||
          containsWord(hint, w.en) ||
          containsWord(h.en ?? '', w.en)
        ) {
          at(w.id, `hints[${n}] gives the word away`);
        }
      });

      for (const form of [w.en, word, ...(w.aliases ?? [])]) {
        const key = norm(form);
        const other = inPack.get(key);
        if (other && other !== w.id) at(w.id, `"${form}" duplicates ${other}`);
        inPack.set(key, w.id);
      }

      for (const form of new Set([norm(w.en), norm(word)])) {
        const key = `${L}:${form}`;
        const prev = seen.get(key);
        if (prev && !prev.startsWith(`${pack.id}/`)) at(w.id, `"${form}" is also in ${prev}`);
        else seen.set(key, `${pack.id}/${w.id}`);
      }

      if (builtIn) {
        const texts = [
          w.en,
          word,
          ...(w.aliases ?? []),
          ...Object.values(w.close ?? {}),
          ...w.hints.flatMap((h) => Object.values(h)),
        ].filter((t): t is string => typeof t === 'string');
        for (const brand of BRAND_BLOCKLIST) {
          if (texts.some((t) => containsWord(t, brand))) at(w.id, `brand name "${brand}"`);
        }
      }
    }
  });

  return { ok: errors.length === 0, errors, counts };
}
