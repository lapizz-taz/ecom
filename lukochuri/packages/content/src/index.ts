// @lukochuri/content: the built-in word packs, their validation and the UI dictionaries.

import type { Catalog, Lang, Pack } from '@lukochuri/engine';
import animals from '../packs/animals.json';
import campus from '../packs/campus.json';
import cricket from '../packs/cricket.json';
import deshiFood from '../packs/deshi-food.json';
import dhakaLife from '../packs/dhaka-life.json';
import enFood from '../packs/en-food.json';
import enAnimals from '../packs/en-animals.json';
import enEveryday from '../packs/en-everyday.json';
import enJobs from '../packs/en-jobs.json';
import enPlaces from '../packs/en-places.json';
import enSports from '../packs/en-sports.json';
import enTravel from '../packs/en-travel.json';
import enNature from '../packs/en-nature.json';
import enMovies from '../packs/en-movies.json';
import enFashion from '../packs/en-fashion.json';
import enSpicy from '../packs/en-spicy.json';
import enCrazy from '../packs/en-crazy.json';
import hiKhana from '../packs/hi-khana.json';
import hiShahar from '../packs/hi-shahar.json';
import hiJanwar from '../packs/hi-janwar.json';
import hiCricket from '../packs/hi-cricket.json';
import hiCollege from '../packs/hi-college.json';
import hiTyohar from '../packs/hi-tyohar.json';
import hiKaam from '../packs/hi-kaam.json';
import hiJagah from '../packs/hi-jagah.json';
import hiCheezein from '../packs/hi-cheezein.json';
import hiFilmy from '../packs/hi-filmy.json';
import hiFashion from '../packs/hi-fashion.json';
import hiMasala from '../packs/hi-masala.json';
import hiPagalpan from '../packs/hi-pagalpan.json';
import eidFestivals from '../packs/eid-festivals.json';
import jobs from '../packs/jobs.json';
import moviesDrama from '../packs/movies-drama.json';
import objects from '../packs/objects.json';
import places from '../packs/places.json';
import spicy from '../packs/spicy.json';
import pagla from '../packs/pagla.json';
import dushtu from '../packs/dushtu.json';
import streetwear from '../packs/streetwear.json';

export * from './custom';
export * from './schema';
export * from './validate';

/**
 * Premium packs are marked "Party Pass". In v1 every pack is open: this flag stays false and
 * there is no payment code anywhere.
 */
export const PARTY_PASS_ENFORCED = false;

/**
 * Built-in packs in display order, one language after another (Bangla, English, Hindi), each
 * free first, then premium. A game only ever lists one language's packs. Checked by the tests.
 */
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
  pagla,
  dushtu,
  enFood,
  enAnimals,
  enEveryday,
  enJobs,
  enPlaces,
  enSports,
  enTravel,
  enNature,
  enMovies,
  enFashion,
  enSpicy,
  enCrazy,
  hiKhana,
  hiShahar,
  hiJanwar,
  hiCricket,
  hiCollege,
  hiTyohar,
  hiKaam,
  hiJagah,
  hiCheezein,
  hiFilmy,
  hiFashion,
  hiMasala,
  hiPagalpan,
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
