// Spec section 5: viewFor never leaks a role, the word to an imposter, the imposter ids, or
// other players' votes before the reveal. Every view of every player (and the shared table
// screen) is serialized in every phase of games in every mode.

import { describe, expect, it } from 'vitest';
import { viewFor, type GameState, type Phase, type Settings } from '../src';
import { act, civilians, imposters, round, start, voteAll } from './helpers';

const BEFORE_RESULT: Phase[] = ['reveal', 'clues', 'discussion', 'vote', 'revote'];

interface Config {
  name: string;
  players: number;
  online?: boolean;
  settings: Partial<Settings>;
}

const CONFIGS: Config[] = [
  { name: 'classic', players: 4, settings: { mode: 'classic' } },
  { name: 'easy (vague hint)', players: 5, settings: { mode: 'easy' } },
  { name: 'strong hint', players: 5, settings: { mode: 'easy', hint: 'strong' } },
  { name: 'blind', players: 4, settings: { mode: 'blind' } },
  { name: 'double trouble', players: 8, settings: { mode: 'doubleTrouble' } },
  { name: 'chaos', players: 6, settings: { mode: 'chaos' } },
  {
    name: 'ghost round',
    players: 5,
    online: true,
    settings: { mode: 'ghostRound', clueTimerSec: 30 },
  },
  { name: 'Bangla words', players: 4, online: true, settings: { language: 'bn', voteSec: 30 } },
  { name: 'Hindi words', players: 4, online: true, settings: { language: 'hi', voteSec: 30 } },
];

/** Plays one round per seed, keeping a snapshot in every phase it passes. */
function snapshots(cfg: Config, seed: number): GameState[] {
  const out: GameState[] = [];
  let s = start(cfg.players, {
    seed,
    online: cfg.online ?? false,
    settings: { rounds: 3, ...cfg.settings },
  });
  out.push(s);
  const order = round(s).order;
  s = act(s, { type: 'revealDone', playerId: order[0] as string });
  out.push(s);
  for (const id of order.slice(1)) s = act(s, { type: 'revealDone', playerId: id });
  // clues: give one typed clue, then move on
  if (cfg.settings.mode === 'ghostRound') {
    s = act(s, { type: 'submitClue', playerId: order[0] as string, text: 'cold' });
    out.push(s);
    s = act(s, { type: 'nextClue' });
  } else {
    s = act(s, { type: 'submitClue', playerId: order[0] as string, text: 'cold' });
  }
  out.push(s);
  while (s.phase === 'clues') s = act(s, { type: 'nextClue' });
  out.push(s); // discussion
  s = act(s, { type: 'endDiscussion' });
  // vote: half vote, then a tie for a revote
  const ids = s.players.map((p) => p.id);
  const [a, b] = ids as [string, string];
  const half = ids.slice(0, Math.floor(ids.length / 2));
  for (const v of half) s = act(s, { type: 'castVote', voterId: v, targetId: v === a ? b : a });
  out.push(s);
  s = voteAll(s, (v) => (ids.indexOf(v) % 2 === 0 ? (v === b ? a : b) : v === a ? b : a));
  if (s.phase === 'revote') {
    out.push(s);
    s = act(s, { type: 'castVote', voterId: a, targetId: b });
    out.push(s);
    // then catch an imposter if one is a candidate, else finish the revote
    const candidates = round(s).revoteCandidates ?? [];
    const imp = imposters(s).find((id) => candidates.includes(id));
    s = voteAll(s, (v) => {
      const target = imp && v !== imp ? imp : (candidates.find((c) => c !== v) as string);
      return target;
    });
  }
  out.push(s); // result
  s = act(s, { type: 'advance' });
  out.push(s);
  if (s.phase === 'lastGasp') {
    s = act(s, { type: 'submitLastGasp', guess: 'pumpkin' });
    out.push(s);
  }
  s = act(s, { type: 'nextRound' });
  out.push(s); // next round's reveal, with history
  s = act(s, { type: 'endGame' });
  out.push(s);
  return out;
}

/** A state where the result has a caught imposter with Last Gasp pending. */
function lastGaspStates(cfg: Config, seed: number): GameState[] {
  let s = start(cfg.players, { seed, online: cfg.online ?? false, settings: cfg.settings });
  for (const id of round(s).order) s = act(s, { type: 'revealDone', playerId: id });
  s = act(s, { type: 'startDiscussion' });
  s = act(s, { type: 'endDiscussion' });
  const imp = imposters(s)[0] as string;
  s = voteAll(s, (v) => (v === imp ? (civilians(s)[0] as string) : imp));
  const result = s;
  return result.phase === 'result' ? [result, act(result, { type: 'advance' })] : [result];
}

function secretStrings(s: GameState): string[] {
  const w = round(s).word;
  return [w.en, w.bn, w.hi, ...(w.aliases ?? [])].filter((x): x is string => !!x);
}

function containsAny(json: string, needles: string[]): string | null {
  return needles.find((n) => json.includes(n)) ?? null;
}

describe('secrecy', () => {
  for (const cfg of CONFIGS) {
    describe(cfg.name, () => {
      const seeds = [1, 2, 3, 4, 5, 6];
      const all = seeds.flatMap((seed) => [...snapshots(cfg, seed), ...lastGaspStates(cfg, seed)]);

      it('covers every phase', () => {
        const phases = new Set(all.map((s) => s.phase));
        for (const p of [
          'reveal',
          'clues',
          'discussion',
          'vote',
          'result',
          'scoreboard',
          'gameOver',
        ]) {
          expect(phases).toContain(p);
        }
      });

      it("an imposter's view never contains the word until the round is over", () => {
        let checked = 0;
        for (const s of all) {
          if (!s.round || s.phase === 'scoreboard' || s.phase === 'gameOver') continue;
          const lastGaspOpen = s.phase === 'result' || s.phase === 'lastGasp';
          if (lastGaspOpen && viewFor(s, null).round?.outcome?.lastGaspPending === false) continue;
          for (const imp of round(s).imposterIds) {
            const json = JSON.stringify(viewFor(s, imp));
            expect(containsAny(json, secretStrings(s)), `${s.phase}: ${json}`).toBeNull();
            checked++;
          }
        }
        expect(checked).toBeGreaterThan(10);
      });

      it('the shared table screen never shows the word before the result', () => {
        for (const s of all) {
          if (
            !BEFORE_RESULT.includes(s.phase) &&
            !viewFor(s, null).round?.outcome?.lastGaspPending
          ) {
            continue;
          }
          const json = JSON.stringify(viewFor(s, null));
          expect(containsAny(json, secretStrings(s)), s.phase).toBeNull();
        }
      });

      it('no view holds imposter ids, roles or vote targets before the result', () => {
        for (const s of all) {
          if (!BEFORE_RESULT.includes(s.phase)) continue;
          for (const viewer of [null, ...s.players.map((p) => p.id)]) {
            const view = viewFor(s, viewer);
            // History lists finished rounds only; the round in play is never in it.
            expect(view.history).toHaveLength(s.roundHistory.length);
            expect(s.roundHistory.some((r) => r.index === round(s).index)).toBe(false);
            const json = JSON.stringify({ ...view, history: [] });
            expect(json).not.toContain('imposterIds');
            expect(json).not.toContain('"votes"');
            expect(json).not.toContain('wordId');
            expect(json).not.toContain('timesImposter');
            expect(json).not.toContain('imposterStreak');
            expect(json).not.toContain('rngState');
            expect(json).not.toContain('"deck"');
            expect(view.round?.outcome ?? null).toBeNull();
          }
        }
      });

      it('a civilian cannot tell who the imposter is (views identical when roles swap)', () => {
        let compared = 0;
        for (const s of all) {
          if (!BEFORE_RESULT.includes(s.phase) || !s.round) continue;
          const imps = round(s).imposterIds;
          const civs = civilians(s);
          for (const viewer of civs) {
            const swapIn = civs.find((c) => c !== viewer);
            if (!swapIn) continue;
            const alt = JSON.parse(JSON.stringify(s)) as GameState;
            const r = alt.round as NonNullable<GameState['round']>;
            r.imposterIds = imps.map((id, i) => (i === 0 ? swapIn : id));
            expect(viewFor(alt, viewer)).toEqual(viewFor(s, viewer));
            compared++;
          }
          if (imps.length === 2) {
            const [x, y] = imps as [string, string];
            const swapIn = civs[0] as string;
            const clone = (g: GameState) => JSON.parse(JSON.stringify(g)) as GameState;
            const alt = clone(s);
            (alt.round as NonNullable<GameState['round']>).imposterIds = [x, swapIn];
            // Outside their own card, an imposter learns nothing about the other one.
            const strip = (v: ReturnType<typeof viewFor>) => ({ ...v, me: null });
            expect(strip(viewFor(alt, x))).toEqual(strip(viewFor(s, x)));
            // Imposters know each other (the default): the card names exactly the other one.
            const card = viewFor(s, x).me?.card;
            if (card?.kind === 'imposter') expect(card.partnerIds).toEqual([y]);
            // Switched off, neither can tell who the other one is.
            const off = (g: GameState) => {
              const c = clone(g);
              c.settings.imposterTeam = false;
              return c;
            };
            expect(viewFor(off(alt), x).me?.card).toEqual(viewFor(off(s), x).me?.card);
          }
        }
        expect(compared).toBeGreaterThan(10);
      });

      it("nobody sees other players' vote targets before the result", () => {
        let compared = 0;
        for (const s of all) {
          if ((s.phase !== 'vote' && s.phase !== 'revote') || !s.round) continue;
          const votes = round(s).votes;
          for (const viewer of s.players.map((p) => p.id)) {
            const alt = JSON.parse(JSON.stringify(s)) as GameState;
            const r = alt.round as NonNullable<GameState['round']>;
            for (const voter of Object.keys(votes)) {
              if (voter === viewer) continue;
              r.votes[voter] = voter; // a different target: the view must not change
            }
            expect(viewFor(alt, viewer)).toEqual(viewFor(s, viewer));
            compared++;
          }
        }
        if (all.some((s) => s.phase === 'vote')) expect(compared).toBeGreaterThan(0);
      });

      it("a blind imposter's card looks like a civilian's", () => {
        for (const s of all) {
          if (!s.round || !BEFORE_RESULT.includes(s.phase)) continue;
          const imp = round(s).imposterIds[0] as string;
          const civ = civilians(s)[0] as string;
          const impCard = viewFor(s, imp).me?.card;
          const civCard = viewFor(s, civ).me?.card;
          if (cfg.settings.mode === 'blind') {
            expect(impCard?.kind).toBe('word');
            expect(Object.keys(impCard ?? {})).toEqual(Object.keys(civCard ?? {}));
            expect(impCard).not.toEqual(civCard);
          } else {
            expect(impCard?.kind).toBe('imposter');
          }
        }
      });
    });
  }

  it('hints: vague gives hints[0], strong gives hints[1] or hints[0], off gives none', () => {
    const cases: [Partial<Settings>, number | null][] = [
      [{ mode: 'classic' }, null],
      [{ mode: 'easy' }, 0],
      [{ mode: 'easy', hint: 'strong' }, 1],
    ];
    for (const [settings, idx] of cases) {
      for (let seed = 0; seed < 20; seed++) {
        const s = start(4, { seed, settings });
        const card = viewFor(s, imposters(s)[0] as string).me?.card;
        if (card?.kind !== 'imposter') throw new Error('expected an imposter card');
        const hints = round(s).word.hints;
        const expected = idx === null ? null : (hints[idx] ?? hints[0]);
        expect(card.hint).toEqual(expected ?? null);
        expect(card.pack.name.en).toBe('Home things');
      }
    }
  });

  it('the word is shown to everyone once the Last Gasp is over', () => {
    for (let seed = 0; seed < 10; seed++) {
      const [, gasp] = lastGaspStates(CONFIGS[0] as Config, seed);
      if (!gasp || gasp.phase !== 'lastGasp') continue;
      const done = act(gasp, { type: 'submitLastGasp', guess: 'nope' });
      const view = viewFor(done, null);
      expect(view.round?.outcome?.word).toEqual({
        en: round(done).word.en,
        bn: round(done).word.bn,
      });
      expect(view.round?.outcome?.deltas).not.toBeNull();
      expect(view.history.at(-1)?.word.en).toBe(round(done).word.en);
    }
  });

  it('result with no Last Gasp shows the word, votes and roles at once', () => {
    let s = start(4, { seed: 2 });
    for (const id of round(s).order) s = act(s, { type: 'revealDone', playerId: id });
    s = act(act(s, { type: 'startDiscussion' }), { type: 'endDiscussion' });
    const civ = civilians(s)[0] as string;
    s = voteAll(s, (v) => (v === civ ? (imposters(s)[0] as string) : civ));
    const outcome = viewFor(s, imposters(s)[0] as string).round?.outcome;
    expect(outcome?.word?.en).toBe(round(s).word.en);
    expect(outcome?.eliminatedId).toBe(civ);
    expect(outcome?.eliminatedWasImposter).toBe(false);
    expect(outcome?.imposterIds).toEqual(imposters(s));
    expect(Object.keys(outcome?.votes ?? {})).toHaveLength(4);
  });

  it('two imposters see each other on their own cards, and nobody else sees either', () => {
    const s = start(8, { seed: 3, settings: { mode: 'doubleTrouble' } });
    const [a, b] = imposters(s) as [string, string];
    expect(viewFor(s, a).me?.card).toMatchObject({ kind: 'imposter', partnerIds: [b] });
    expect(viewFor(s, b).me?.card).toMatchObject({ kind: 'imposter', partnerIds: [a] });
    for (const viewer of [null, ...civilians(s)]) {
      const json = JSON.stringify(viewFor(s, viewer));
      expect(json).not.toContain('partnerIds');
    }
    // Switched off: an imposter is alone, as before.
    const off = start(8, { seed: 3, settings: { mode: 'doubleTrouble', imposterTeam: false } });
    for (const id of imposters(off)) {
      expect(viewFor(off, id).me?.card).toMatchObject({ kind: 'imposter', partnerIds: [] });
    }
  });

  it('three imposters each see the other two, and nobody else sees any', () => {
    const s = start(7, { seed: 5, settings: { imposterCount: 3 } });
    const team = imposters(s);
    expect(team).toHaveLength(3);
    for (const id of team) {
      const card = viewFor(s, id).me?.card;
      expect(card?.kind).toBe('imposter');
      if (card?.kind === 'imposter') {
        expect(card.partnerIds.slice().sort()).toEqual(team.filter((x) => x !== id).sort());
      }
    }
    for (const viewer of [null, ...civilians(s)]) {
      expect(JSON.stringify(viewFor(s, viewer))).not.toContain('partnerIds');
    }
  });

  it('blind imposters never learn of a partner: they do not know they are imposters', () => {
    const s = start(8, { seed: 3, settings: { mode: 'blind', imposterCount: 2 } });
    expect(imposters(s)).toHaveLength(2);
    for (const id of imposters(s)) {
      const json = JSON.stringify(viewFor(s, id));
      expect(viewFor(s, id).me?.card?.kind).toBe('word');
      expect(json).not.toContain('partnerIds');
    }
  });

  it('blind mode reveals the close word at the result', () => {
    let s = start(4, { seed: 2, settings: { mode: 'blind' } });
    for (const id of round(s).order) s = act(s, { type: 'revealDone', playerId: id });
    s = act(act(s, { type: 'startDiscussion' }), { type: 'endDiscussion' });
    const imp = imposters(s)[0] as string;
    s = voteAll(s, (v) => (v === imp ? (civilians(s)[0] as string) : imp));
    expect(viewFor(s, null).round?.outcome?.closeWord).toEqual(round(s).word.close);
  });
});
