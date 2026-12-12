// @lukochuri/content: the built-in word packs, their validation and the UI dictionaries.

import type { Catalog, Lang, Pack } from '@lukochuri/engine';
import animals from '../packs/animals.json';
import campus from '../packs/campus.json';
import cricket from '../packs/cricket.json';
import deshiFood from '../packs/deshi-food.json';
import dhakaLife from '../packs/dhaka-life.json';
import eidFestivals from '../packs/eid-festivals.json';
import jobs from '../packs/jobs.json';
import moviesDrama from '../packs/movies-drama.json';
import objects from '../packs/objects.json';
import places from '../packs/places.json';
import spicy from '../packs/spicy.json';
import streetwear from '../packs/streetwear.json';

export * from './custom';
export * from './schema';
export * from './validate';

/**
 * Premium packs are marked "Party Pass". In v1 every pack is open: this flag stays false and
 * there is no payment code anywhere.
 */
export const PARTY_PASS_ENFORCED = false;

/** Built-in packs in display order: free first, then premium. Checked by the tests. */
export const BUILT_IN_PACKS: readonly Pack[] = [
  deshiFood,
  dhakaLife,
  animals,
  cricket,
  campus,
  eidFestivals,
  jobs,
  places,
  objects,
  streetwear,
  moviesDrama,
  spicy,
] as Pack[];

/** Packs chosen for a brand-new game, per language. */
export const DEFAULT_PACKS: Record<Lang, readonly string[]> = {
  en: ['en-food', 'en-animals', 'en-everyday'],
  bn: ['deshi-food', 'dhaka-life', 'animals'],
  hi: ['hi-khana', 'hi-shahar', 'hi-janwar'],
};

/** The ready-made packs for one language (Bangladesh, India, or the English ones). */
export function packsFor(lang: Lang): readonly Pack[] {
  return BUILT_IN_PACKS.filter((p) => p.lang === lang);
}

export function isPackLocked(pack: Pick<Pack, 'premium'>): boolean {
  return PARTY_PASS_ENFORCED && pack.premium;
}

export interface CatalogOptions {
  /** Show 18+ packs (Settings → Show 18+ packs). Off by default. */
  adult?: boolean;
  /** The player's own packs (phase 7). */
  custom?: readonly Pack[];
  /** Only the ready-made packs of this language. All languages when not given (the server). */
  lang?: Lang;
}

/** The packs a game may use: built-in ones (adult ones only when enabled) and custom ones. */
export function catalogFor(options: CatalogOptions = {}): Catalog {
  const builtIn = BUILT_IN_PACKS.filter(
    (p) => (options.adult || !p.adult) && (!options.lang || p.lang === options.lang),
  );
  return { packs: [...builtIn, ...(options.custom ?? [])].filter((p) => !isPackLocked(p)) };
}
