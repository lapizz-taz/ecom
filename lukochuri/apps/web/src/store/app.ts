// The app's one store. Everything that must survive a refresh or a locked phone is persisted to
// localStorage after every change: preferences, saved groups, the setup draft and the one-phone
// game itself (the whole GameState: on one phone the device is the table, so it holds the truth).

import {
  applyAction,
  viewFor,
  type Action,
  type GameError,
  type GameState,
} from '@lukochuri/engine';
import {
  catalogFor,
  DEFAULT_PACKS,
  MAX_CUSTOM_PACKS,
  parseCustomPack,
  toEnginePack,
  type CustomPack,
} from '@lukochuri/content';
import type { MessageKey, UiLang } from '@lukochuri/content/i18n';
import { useMemo } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { buildGame, defaultDraft, type Draft } from '../lib/onePhone';
import { useOnline } from './online';

export type Screen =
  | 'home'
  | 'setup'
  | 'game'
  | 'how'
  | 'settings'
  | 'online'
  | 'room'
  | 'packs'
  | 'packEdit'
  | 'packImport';

export interface Group {
  id: string;
  name: string;
  names: string[];
}

export type Theme = 'dark' | 'light' | 'system';

/** Where the players are, asked once on first launch: it picks the language and its packs. */
export type Country = 'bd' | 'in' | 'us' | 'gb' | 'ca' | 'au' | 'other';

export const COUNTRIES: readonly Country[] = ['bd', 'in', 'us', 'gb', 'ca', 'au', 'other'];

export const COUNTRY_LANG: Record<Country, UiLang> = {
  bd: 'bn',
  in: 'hi',
  us: 'en',
  gb: 'en',
  ca: 'en',
  au: 'en',
  other: 'en',
};

/** The languages a country may play in: its own first, then English. Elsewhere English only. */
export const COUNTRY_LANGS: Record<Country, readonly UiLang[]> = {
  bd: ['bn', 'en'],
  in: ['hi', 'en'],
  us: ['en'],
  gb: ['en'],
  ca: ['en'],
  au: ['en'],
  other: ['en'],
};

/** The languages this phone may switch to (all three before the country is known). */
export function langsFor(country: Country | null): readonly UiLang[] {
  return country ? COUNTRY_LANGS[country] : ['en', 'bn', 'hi'];
}

export interface Prefs {
  lang: UiLang;
  /** Null until the first-launch question is answered. */
  country: Country | null;
  adult: boolean;
  sound: boolean;
  vibration: boolean;
  theme: Theme;
}

export const DEFAULT_PREFS: Prefs = {
  lang: 'en',
  country: null,
  adult: false,
  sound: true,
  vibration: true,
  theme: 'dark',
};

export interface AppState {
  screen: Screen;
  prefs: Prefs;
  draft: Draft;
  groups: Group[];
  game: GameState | null;
  /** Secret ballot or show of hands, fixed when the game starts. */
  voteStyle: Draft['voteStyle'];
  /** The last refused action, shown once as a toast. Not persisted. */
  error: GameError | null;
  /** The "Leave game?" dialog is open. Not persisted. */
  leaveOpen: boolean;
  /** The online room this phone is in (its code), kept so a refresh goes back to it. */
  room: string | null;
  /** The name last used online. */
  onlineName: string;
  /** A code from a /join/CODE link, to fill in on the Online screen. Not persisted. */
  joinCode: string | null;
  enterRoom: (code: string, name: string) => void;
  /** Leave the online room for good (gives the seat up) and go home or to another screen. */
  exitRoom: (next?: Screen) => void;
  setJoinCode: (code: string | null) => void;
  /** The player's own packs, made in the pack editor or imported from a link. */
  customPacks: CustomPack[];
  /** The pack open in the editor (null: a new one). Not persisted. */
  editingPackId: string | null;
  /** A pack from a share link, waiting for "Add this pack". Not persisted. */
  importPack: CustomPack | null;
  /** Where the pack screens go back to. Not persisted. */
  packsBack: Screen;
  openPacks: (from: Screen) => void;
  editPack: (id: string | null) => void;
  saveCustomPack: (pack: CustomPack) => void;
  deleteCustomPack: (id: string) => void;
  setImportPack: (pack: CustomPack | null) => void;
  /** A short confirmation shown once as a toast. Not persisted. */
  notice: MessageKey | null;
  setNotice: (notice: MessageKey | null) => void;

  go: (screen: Screen) => void;
  /** Settings → Language: the app and the cards change, and so do the ready-made packs. */
  setLang: (lang: UiLang) => void;
  /** The first-launch answer, or Settings → Country: sets the language and its packs. */
  chooseCountry: (country: Country, notice?: boolean) => void;
  setPrefs: (patch: Partial<Prefs>) => void;
  /** Settings → Reset all data: back to a fresh install on this phone. */
  resetAll: () => void;
  setDraft: (change: (draft: Draft) => Draft) => void;
  saveGroup: (name: string, names: string[]) => void;
  deleteGroup: (id: string) => void;
  startGame: (names: string[]) => boolean;
  dispatch: (action: Action) => boolean;
  /** Play again with the same players and settings. */
  rematch: () => boolean;
  leaveGame: () => void;
  clearError: () => void;
  askLeave: (open: boolean) => void;
}

function randomId(): string {
  return crypto.randomUUID();
}

function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] as number;
}

/** The packs a game may use: the ready-made ones of one language plus the player's own. */
export function catalogOf(prefs: Prefs, custom: CustomPack[] = [], lang: UiLang = prefs.lang) {
  return catalogFor({ adult: prefs.adult, custom: custom.map(toEnginePack), lang });
}

/** The draft after a language change: that language's packs (own packs kept), cards in it. */
function draftFor(draft: Draft, lang: UiLang, custom: CustomPack[]): Draft {
  const own = new Set(custom.map((p) => p.id));
  const packIds = [...DEFAULT_PACKS[lang], ...draft.settings.packIds.filter((id) => own.has(id))];
  return { ...draft, settings: { ...draft.settings, packIds, language: lang } };
}

export const STORAGE_KEY = 'lukochuri:v1';

export const useApp = create<AppState>()(
  persist(
    (set, get) => ({
      screen: 'home',
      prefs: DEFAULT_PREFS,
      draft: defaultDraft(DEFAULT_PACKS.en, 'en'),
      groups: [],
      game: null,
      voteStyle: 'quick',
      error: null,
      leaveOpen: false,
      notice: null,
      setNotice: (notice) => set({ notice }),
      room: null,
      onlineName: '',
      joinCode: null,
      enterRoom: (room, onlineName) => set({ room, onlineName, screen: 'room', joinCode: null }),
      setJoinCode: (joinCode) => set({ joinCode }),
      customPacks: [],
      editingPackId: null,
      importPack: null,
      packsBack: 'home',
      openPacks: (packsBack) => set({ packsBack, screen: 'packs' }),
      editPack: (editingPackId) => set({ editingPackId, screen: 'packEdit' }),
      saveCustomPack: (pack) =>
        set((s) => {
          const others = s.customPacks.filter((p) => p.id !== pack.id);
          return { customPacks: [pack, ...others].slice(0, MAX_CUSTOM_PACKS) };
        }),
      deleteCustomPack: (id) =>
        set((s) => ({
          customPacks: s.customPacks.filter((p) => p.id !== id),
          draft: {
            ...s.draft,
            settings: {
              ...s.draft.settings,
              packIds: s.draft.settings.packIds.filter((x) => x !== id),
            },
          },
        })),
      setImportPack: (importPack) => set({ importPack }),
      exitRoom: (next = 'home') => {
        useOnline.getState().leave();
        set({ room: null, screen: next, leaveOpen: false });
      },

      go: (screen) => set({ screen }),
      setLang: (lang) =>
        set((s) =>
          // Only the country's own languages: outside Bangladesh no Bangla, outside India no Hindi.
          s.prefs.lang === lang || !langsFor(s.prefs.country).includes(lang)
            ? {}
            : {
                prefs: { ...s.prefs, lang },
                draft: draftFor(s.draft, lang, s.customPacks),
                notice: 'settings.languageChanged',
              },
        ),
      chooseCountry: (country, notice = false) =>
        set((s) => {
          if (s.prefs.country === country) return {};
          const lang = COUNTRY_LANG[country];
          return {
            prefs: { ...s.prefs, country, lang },
            draft: draftFor(s.draft, lang, s.customPacks),
            ...(notice ? { notice: 'settings.countryChanged' as const } : {}),
          };
        }),
      setPrefs: (patch) =>
        set((s) => {
          const prefs = { ...s.prefs, ...patch };
          // Turning 18+ packs off takes them out of the next game too.
          if (patch.adult === false) {
            const adultIds = new Set(
              catalogFor({ adult: true })
                .packs.filter((p) => p.adult)
                .map((p) => p.id),
            );
            const packIds = s.draft.settings.packIds.filter((id) => !adultIds.has(id));
            return { prefs, draft: { ...s.draft, settings: { ...s.draft.settings, packIds } } };
          }
          return { prefs };
        }),
      resetAll: () => {
        // Online seats too: this phone forgets every room it was in.
        useOnline.getState().reset();
        localStorage.removeItem('lukochuri:seats');
        set((s) => ({
          // The language and country stay: a reset is not a new phone.
          prefs: { ...DEFAULT_PREFS, lang: s.prefs.lang, country: s.prefs.country },
          draft: defaultDraft(DEFAULT_PACKS[s.prefs.lang], s.prefs.lang),
          groups: [],
          game: null,
          voteStyle: 'quick',
          screen: 'home',
          room: null,
          onlineName: '',
          customPacks: [],
          notice: 'settings.resetDone',
        }));
      },
      setDraft: (change) => set((s) => ({ draft: change(s.draft) })),

      saveGroup: (name, names) =>
        set((s) => {
          const existing = s.groups.find((g) => g.name.toLowerCase() === name.toLowerCase());
          const group = { id: existing?.id ?? randomId(), name, names: names.slice() };
          return { groups: [group, ...s.groups.filter((g) => g.id !== group.id)].slice(0, 12) };
        }),
      deleteGroup: (id) => set((s) => ({ groups: s.groups.filter((g) => g.id !== id) })),

      startGame: (names) => {
        const { draft, prefs, customPacks } = get();
        const result = buildGame(draft, names, catalogOf(prefs, customPacks), {
          id: randomId(),
          seed: randomSeed(),
          now: Date.now(),
        });
        if (!result.ok) {
          set({ error: result.error });
          return false;
        }
        set({ game: result.state, voteStyle: draft.voteStyle, screen: 'game', error: null });
        return true;
      },

      dispatch: (action) => {
        const { game, prefs, customPacks } = get();
        if (!game) return false;
        const r = applyAction(game, action, {
          now: Date.now(),
          // The game's own card language, so a language change never strands a running game.
          catalog: catalogOf(prefs, customPacks, game.settings.language),
        });
        if (!r.ok) {
          set({ error: r.error });
          return false;
        }
        set({ game: r.state, error: null });
        return true;
      },

      rematch: () => {
        const { dispatch } = get();
        return dispatch({ type: 'playAgain' }) && dispatch({ type: 'startGame' });
      },

      leaveGame: () => {
        if (get().screen === 'room') {
          // In the lobby the seat is given up. Mid-game it is kept: the server holds it for a few
          // minutes, so joining with the same code again takes this player back to it.
          const online = useOnline.getState();
          const phase = online.view?.phase;
          if (!phase || phase === 'lobby' || phase === 'gameOver') online.leave();
          else online.reset();
          set({ room: null, screen: 'home', leaveOpen: false });
          return;
        }
        set({ game: null, screen: 'home', leaveOpen: false });
      },
      clearError: () => set({ error: null }),
      askLeave: (leaveOpen) => set({ leaveOpen }),
    }),
    {
      name: STORAGE_KEY,
      version: 2,
      storage: createJSONStorage(() => localStorage),
      // Version 2: voting together became the default, also for phones that kept the old one.
      migrate: (saved, version) => {
        const s = saved as Partial<AppState>;
        if (version < 2 && s.draft) s.draft = { ...s.draft, voteStyle: 'quick' };
        return s as AppState;
      },
      partialize: (s) => ({
        screen: s.screen,
        prefs: s.prefs,
        draft: s.draft,
        groups: s.groups,
        game: s.game,
        voteStyle: s.voteStyle,
        room: s.room,
        onlineName: s.onlineName,
        customPacks: s.customPacks,
      }),
      // A saved game screen with no game (or the reverse) falls back to a safe screen.
      merge: (saved, current) => {
        const merged = { ...current, ...(saved as Partial<AppState>) };
        merged.prefs = { ...DEFAULT_PREFS, ...merged.prefs };
        // Saved before languages were per country: 'both' and Bangla-only cards become the
        // phone's language, and the first-launch question is asked once.
        if (!['en', 'bn', 'hi'].includes(merged.prefs.lang)) merged.prefs.lang = 'en';
        // A language the country does not offer (set before countries limited it) goes back to
        // the country's own, with its packs.
        if (!langsFor(merged.prefs.country).includes(merged.prefs.lang)) {
          merged.prefs.lang = merged.prefs.country ? COUNTRY_LANG[merged.prefs.country] : 'en';
          if (merged.draft) merged.draft = draftFor(merged.draft, merged.prefs.lang, []);
        }
        if (merged.draft && !['en', 'bn', 'hi'].includes(merged.draft.settings.language)) {
          merged.draft = draftFor(merged.draft, merged.prefs.lang, []);
        }
        if (merged.game && !['en', 'bn', 'hi'].includes(merged.game.settings.language)) {
          merged.game = null;
          if (merged.screen === 'game') merged.screen = 'home';
        }
        if (merged.screen === 'game' && !merged.game) merged.screen = 'home';
        if (merged.screen === 'room' && !merged.room) merged.screen = 'home';
        if (merged.screen === 'packEdit' || merged.screen === 'packImport') merged.screen = 'packs';
        // Packs from storage are checked like any other: a damaged one is dropped.
        merged.customPacks = (Array.isArray(merged.customPacks) ? merged.customPacks : [])
          .map((p) => parseCustomPack(p))
          .filter((p): p is CustomPack => p !== null);
        return merged;
      },
    },
  ),
);

/** The shared table screen's view: never a single player's secrets. */
export function useTableView() {
  const game = useApp((s) => s.game);
  return useMemo(() => (game ? viewFor(game, null) : null), [game]);
}

/** One player's private view, for the moment they hold the phone. */
export function usePrivateView(playerId: string | null) {
  const game = useApp((s) => s.game);
  return useMemo(() => (game && playerId ? viewFor(game, playerId) : null), [game, playerId]);
}
