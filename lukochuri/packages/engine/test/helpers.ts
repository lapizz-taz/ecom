import {
  applyAction,
  createGame,
  type Action,
  type ActionContext,
  type Catalog,
  type GameError,
  type GameState,
  type Round,
  type Settings,
  type Word,
} from '../src';

// Fixture words: no word's English or Bangla form appears inside any other fixture text,
// so "the view does not contain the word" checks are meaningful.
export const HOME_WORDS: Word[] = [
  {
    id: 'kettle',
    en: 'Kettle',
    bn: 'কেটলি',
    close: { en: 'Teapot', bn: 'টিপট' },
    hints: [
      { en: 'Boils water', bn: 'পানি ফোটায়' },
      { en: 'Whistles on the stove', bn: 'চুলায় শিস দেয়' },
    ],
    aliases: ['tea kettle'],
  },
  {
    id: 'umbrella',
    en: 'Umbrella',
    bn: 'ছাতা',
    close: { en: 'Raincoat', bn: 'রেইনকোট' },
    hints: [{ en: 'Rainy day', bn: 'বৃষ্টির দিন' }],
  },
  {
    id: 'lantern',
    en: 'Lantern',
    bn: 'লণ্ঠন',
    close: { en: 'Torch', bn: 'টর্চ' },
    hints: [
      { en: 'Old light', bn: 'পুরোনো আলো' },
      { en: 'Burns kerosene', bn: 'কেরোসিন জ্বলে' },
    ],
  },
  {
    id: 'bicycle',
    en: 'Bicycle',
    bn: 'সাইকেল',
    close: { en: 'Rickshaw', bn: 'রিকশা' },
    hints: [{ en: 'Two wheels', bn: 'দুই চাকা' }],
    aliases: ['cycle'],
  },
  {
    id: 'pillow',
    en: 'Pillow',
    bn: 'বালিশ',
    close: { en: 'Blanket', bn: 'কম্বল' },
    hints: [{ en: 'Bedtime', bn: 'ঘুমের সময়' }],
  },
  {
    id: 'mirror',
    en: 'Mirror',
    bn: 'আয়না',
    close: { en: 'Window', bn: 'জানালা' },
    hints: [{ en: 'Reflection', bn: 'প্রতিফলন' }],
  },
  {
    id: 'ladder',
    en: 'Ladder',
    bn: 'মই',
    close: { en: 'Stairs', bn: 'সিঁড়ি' },
    hints: [{ en: 'Climb up', bn: 'উপরে ওঠা' }],
  },
  {
    id: 'bucket',
    en: 'Bucket',
    bn: 'বালতি',
    close: { en: 'Mug', bn: 'মগ' },
    hints: [{ en: 'Holds water', bn: 'পানি রাখে' }],
  },
  {
    id: 'comb',
    en: 'Comb',
    bn: 'চিরুনি',
    close: { en: 'Brush', bn: 'ব্রাশ' },
    hints: [{ en: 'For hair', bn: 'চুলের জন্য' }],
  },
  {
    id: 'spoon',
    en: 'Spoon',
    bn: 'চামচ',
    close: { en: 'Ladle', bn: 'হাতা' },
    hints: [{ en: 'For soup', bn: 'স্যুপের জন্য' }],
  },
];

export const ODD_WORDS: Word[] = [
  { id: 'button', en: 'Button', bn: 'বোতাম', hints: [{ en: 'On a shirt', bn: 'জামায়' }] },
  { id: 'coin', en: 'Coin', bn: 'মুদ্রা', hints: [{ en: 'Small money', bn: 'খুচরো' }] },
  { id: 'rope', en: 'Rope', bn: 'দড়ি', hints: [{ en: 'Tie it', bn: 'বাঁধো' }] },
];

export const catalog: Catalog = {
  packs: [
    {
      id: 'home-things',
      name: { en: 'Home things', bn: 'ঘরের জিনিস' },
      lang: 'bn',
      emoji: '🏠',
      premium: false,
      words: HOME_WORDS,
    },
    {
      id: 'odd-bits',
      name: { en: 'Odd bits', bn: 'টুকিটাকি' },
      lang: 'bn',
      emoji: '🧷',
      premium: false,
      words: ODD_WORDS,
    },
  ],
};

export const NAMES = [
  'Ana',
  'Bo',
  'Cy',
  'Di',
  'Ed',
  'Fay',
  'Gus',
  'Hal',
  'Ivy',
  'Jo',
  'Ken',
  'Lu',
  'Max',
  'Nia',
  'Oz',
  'Pia',
  'Quin',
  'Ray',
  'Sol',
  'Tia',
];

export const T0 = 1_000_000;

export function run(
  s: GameState,
  action: Action,
  ctx: Partial<ActionContext> = {},
): ReturnType<typeof applyAction> {
  return applyAction(s, action, { now: T0, catalog, ...ctx });
}

/** Applies an action that must succeed. */
export function act(s: GameState, action: Action, ctx: Partial<ActionContext> = {}): GameState {
  const r = run(s, action, ctx);
  if (!r.ok) throw new Error(`${action.type} failed: ${r.error.code} ${r.error.message}`);
  return r.state;
}

/** Applies an action that must fail, and returns the error. */
export function fail(s: GameState, action: Action, ctx: Partial<ActionContext> = {}): GameError {
  const r = run(s, action, ctx);
  if (r.ok) throw new Error(`${action.type} was expected to fail`);
  return r.error;
}

export interface SetupOptions {
  seed?: number;
  online?: boolean;
  settings?: Partial<Settings>;
}

export function lobby(n: number, opts: SetupOptions = {}): GameState {
  let s = createGame({
    id: 'g1',
    seed: opts.seed ?? 42,
    createdAt: T0,
    online: opts.online ?? false,
    settings: { packIds: ['home-things'], ...opts.settings },
  });
  for (let i = 0; i < n; i++)
    s = act(s, { type: 'addPlayer', id: `p${i + 1}`, name: NAMES[i] as string });
  return s;
}

export function start(n: number, opts: SetupOptions = {}): GameState {
  return act(lobby(n, opts), { type: 'startGame' });
}

export function round(s: GameState): Round {
  if (!s.round) throw new Error('no round');
  return s.round;
}

export const imposters = (s: GameState) => round(s).imposterIds;
export const civilians = (s: GameState) =>
  s.players.filter((p) => !p.spectator && !imposters(s).includes(p.id)).map((p) => p.id);

export function revealAll(s: GameState): GameState {
  for (const id of round(s).order) s = act(s, { type: 'revealDone', playerId: id });
  return s;
}

export function finishClues(s: GameState): GameState {
  let guard = 0;
  while (s.phase === 'clues' && guard++ < 200) s = act(s, { type: 'nextClue' });
  return s;
}

export function toVote(s: GameState): GameState {
  s = finishClues(revealAll(s));
  return act(s, { type: 'endDiscussion' });
}

/** Every active player votes; `pick` chooses the target for each voter. */
export function voteAll(s: GameState, pick: (voterId: string) => string): GameState {
  for (const p of s.players.filter((x) => !x.spectator)) {
    if (s.phase !== 'vote' && s.phase !== 'revote') break;
    if (p.id in round(s).votes) continue;
    s = act(s, { type: 'castVote', voterId: p.id, targetId: pick(p.id) });
  }
  return s;
}

/** Everyone votes for `target`; the target votes for someone else. */
export function voteFor(s: GameState, target: string): GameState {
  const other = s.players.find((p) => !p.spectator && p.id !== target)?.id as string;
  return voteAll(s, (voter) => (voter === target ? other : target));
}

/** Plays a whole round to the scoreboard. */
export function playRound(s: GameState, opts: { catch: boolean; guess?: string }): GameState {
  s = toVote(s);
  const imp = imposters(s)[0] as string;
  const target = opts.catch ? imp : (civilians(s)[0] as string);
  s = voteFor(s, target);
  s = act(s, { type: 'advance' });
  if (s.phase === 'lastGasp') s = act(s, { type: 'submitLastGasp', guess: opts.guess ?? 'nope' });
  return s;
}

/** Starts with the first seed whose opening deal satisfies `pred`. */
export function startWhere(
  n: number,
  opts: SetupOptions,
  pred: (s: GameState) => boolean,
): GameState {
  for (let seed = 0; seed < 500; seed++) {
    const s = start(n, { ...opts, seed });
    if (pred(s)) return s;
  }
  throw new Error('no seed matched');
}
