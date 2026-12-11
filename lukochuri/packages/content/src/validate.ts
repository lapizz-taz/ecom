// Pack validation beyond the schema: Bangla present, close words and hints, duplicates,
// minimum sizes, brand names. Used by `npm run validate:packs`, the tests and (later) the
// custom pack editor.

import { normalizeGuess } from '@lukochuri/engine';
import type { Pack } from '@lukochuri/engine';
import { PackSchema } from './schema';

export const MIN_FREE_WORDS = 60;
export const MIN_PREMIUM_WORDS = 30;
export const MIN_CUSTOM_WORDS = 5;

const BANGLA = /[ঀ-৿]/;
const LATIN = /[A-Za-z]/;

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
  if (BANGLA.test(w)) return t.includes(w);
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
  const seenEn = new Map<string, string>();
  const seenBn = new Map<string, string>();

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
    const at = (wordId: string, msg: string) => errors.push(`${pack.id}/${wordId}: ${msg}`);

    if (packIds.has(pack.id)) errors.push(`${pack.id}: duplicate pack id`);
    packIds.add(pack.id);
    if (!BANGLA.test(pack.name.bn)) errors.push(`${pack.id}: name.bn has no Bangla`);
    if (pack.adult && !pack.premium) errors.push(`${pack.id}: an adult pack must be premium`);

    const minimum = minimumFor(pack, builtIn);
    counts.push({
      id: pack.id,
      name: pack.name.en,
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

      if (!BANGLA.test(w.bn)) at(w.id, `bn "${w.bn}" has no Bangla`);
      if (!LATIN.test(w.en)) at(w.id, `en "${w.en}" has no English letters`);
      if (builtIn && !w.close) at(w.id, 'missing close word (blind mode)');
      if (w.close) {
        if (!BANGLA.test(w.close.bn)) at(w.id, 'close.bn has no Bangla');
        if (norm(w.close.en) === norm(w.en) || norm(w.close.bn) === norm(w.bn)) {
          at(w.id, 'close word is the same as the word');
        }
      }
      w.hints.forEach((h, n) => {
        if (!BANGLA.test(h.bn)) at(w.id, `hints[${n}].bn has no Bangla`);
        if (containsWord(h.en, w.en) || containsWord(h.bn, w.bn)) {
          at(w.id, `hints[${n}] gives the word away`);
        }
      });

      for (const form of [w.en, ...(w.aliases ?? [])]) {
        const key = norm(form);
        const other = inPack.get(key);
        if (other && other !== w.id) at(w.id, `"${form}" duplicates ${other}`);
        inPack.set(key, w.id);
      }

      const enKey = norm(w.en);
      const bnKey = norm(w.bn);
      const prevEn = seenEn.get(enKey);
      if (prevEn && !prevEn.startsWith(`${pack.id}/`)) at(w.id, `"${w.en}" is also in ${prevEn}`);
      else seenEn.set(enKey, `${pack.id}/${w.id}`);
      const prevBn = seenBn.get(bnKey);
      if (prevBn && !prevBn.startsWith(`${pack.id}/`)) at(w.id, `"${w.bn}" is also in ${prevBn}`);
      else seenBn.set(bnKey, `${pack.id}/${w.id}`);

      if (builtIn) {
        const texts = [w.en, ...(w.aliases ?? []), w.close?.en ?? '', ...w.hints.map((h) => h.en)];
        for (const brand of BRAND_BLOCKLIST) {
          if (texts.some((t) => containsWord(t, brand))) at(w.id, `brand name "${brand}"`);
        }
      }
    }
  });

  return { ok: errors.length === 0, errors, counts };
}
