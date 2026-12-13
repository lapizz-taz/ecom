import { describe, expect, it } from 'vitest';
import { viewFor } from '../src';
import { act, catalog, fail, imposters, lobby, playRound, round, start } from './helpers';

describe('dealing a round', () => {
  it('starts in reveal with one imposter, every player in the order and a word from the pack', () => {
    const s = start(5);
    const r = round(s);
    expect(s.phase).toBe('reveal');
    expect(r.imposterIds).toHaveLength(1);
    expect(r.order.slice().sort()).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
    expect(r.wordId.startsWith('home-things/')).toBe(true);
    expect(r.pack.name.en).toBe('Home things');
    expect(r.number).toBe(1);
    expect(r.index).toBe(0);
  });

  it('is deterministic for a seed', () => {
    expect(start(6, { seed: 9 }).round).toEqual(start(6, { seed: 9 }).round);
    const words = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => start(4, { seed }).round?.wordId));
    expect(words.size).toBeGreaterThan(1);
  });

  it('never lets an imposter speak first when imposterNeverFirst is on', () => {
    for (let seed = 0; seed < 200; seed++) {
      const r = round(start(4, { seed }));
      expect(r.imposterIds).not.toContain(r.order[0]);
    }
    let imposterFirst = 0;
    for (let seed = 0; seed < 200; seed++) {
      const r = round(start(4, { seed, settings: { imposterNeverFirst: false } }));
      if (r.imposterIds.includes(r.order[0] as string)) imposterFirst++;
    }
    expect(imposterFirst).toBeGreaterThan(20);
  });

  it('two imposters need 4 players: falls back to 1 with a notice', () => {
    const three = round(start(3, { settings: { mode: 'doubleTrouble' } }));
    expect(three.imposterIds).toHaveLength(1);
    expect(three.notices).toEqual(['TWO_IMPOSTERS_NEED_4']);
    const four = round(start(4, { settings: { mode: 'doubleTrouble' } }));
    expect(four.imposterIds).toHaveLength(2);
    expect(new Set(four.imposterIds).size).toBe(2);
    expect(four.notices).toEqual([]);
    expect(imposters(start(4, { settings: { imposterCount: 2 } }))).toHaveLength(2);
  });

  it('three imposters need 6 players: 2 from 4, otherwise 1, with a notice', () => {
    const six = round(start(6, { settings: { imposterCount: 3 } }));
    expect(six.imposterIds).toHaveLength(3);
    expect(new Set(six.imposterIds).size).toBe(3);
    expect(six.notices).toEqual([]);
    const five = round(start(5, { settings: { imposterCount: 3 } }));
    expect(five.imposterIds).toHaveLength(2);
    expect(five.notices).toEqual(['THREE_IMPOSTERS_NEED_6']);
    const three = round(start(3, { settings: { imposterCount: 3 } }));
    expect(three.imposterIds).toHaveLength(1);
    expect(three.notices).toEqual(['THREE_IMPOSTERS_NEED_6']);
  });

  it('auto picks 2 imposters from 7 players', () => {
    expect(imposters(start(6, { settings: { imposterCount: 'auto' } }))).toHaveLength(1);
    expect(imposters(start(7, { settings: { imposterCount: 'auto' } }))).toHaveLength(2);
  });

  it('chaos picks 1 or 2 (2 only from 6 players) and hides the count', () => {
    const counts = new Set<number>();
    for (let seed = 0; seed < 60; seed++) {
      expect(imposters(start(5, { seed, settings: { mode: 'chaos' } }))).toHaveLength(1);
      counts.add(imposters(start(6, { seed, settings: { mode: 'chaos' } })).length);
    }
    expect([...counts].sort()).toEqual([1, 2]);
    const s = start(6, { settings: { mode: 'chaos' } });
    expect(viewFor(s, 'p1').round?.imposterCount).toBeNull();
    expect(viewFor(start(6), 'p1').round?.imposterCount).toBe(1);
  });

  it('deals every word once before reshuffling, then says so', () => {
    let s = start(3, { settings: { rounds: 'endless' } });
    const seen: string[] = [round(s).wordId];
    for (let i = 0; i < 9; i++) {
      s = playRound(s, { catch: true });
      s = act(s, { type: 'nextRound' });
      seen.push(round(s).wordId);
      expect(round(s).deckReshuffled).toBeUndefined();
    }
    expect(new Set(seen).size).toBe(10);
    const last = round(s).wordId;
    s = playRound(s, { catch: true });
    s = act(s, { type: 'nextRound' });
    expect(round(s).deckReshuffled).toBe(true);
    expect(round(s).wordId).not.toBe(last);
    expect(viewFor(s, 'p1').round?.deckReshuffled).toBe(true);
  });

  it('never repeats a word across a reshuffle', () => {
    for (let seed = 0; seed < 30; seed++) {
      let s = start(3, { seed, settings: { rounds: 'endless', packIds: ['odd-bits'] } });
      let prev = round(s).wordId;
      for (let i = 0; i < 8; i++) {
        s = act(playRound(s, { catch: true }), { type: 'nextRound' });
        expect(round(s).wordId).not.toBe(prev);
        prev = round(s).wordId;
      }
    }
  });

  it('blind mode deals only words that have a close word', () => {
    const s = lobby(3, { settings: { mode: 'blind', packIds: ['odd-bits'] } });
    expect(fail(s, { type: 'startGame' }).code).toBe('NO_WORDS');
    const both = start(3, { settings: { mode: 'blind', packIds: ['odd-bits', 'home-things'] } });
    expect(both.deck.every((k) => k.startsWith('home-things/'))).toBe(true);
  });

  it('skips deck entries whose word is no longer in the catalog', () => {
    let s = start(3, { settings: { packIds: ['home-things', 'odd-bits'], rounds: 'endless' } });
    const homeOnly = { packs: catalog.packs.filter((p) => p.id === 'home-things') };
    for (let i = 0; i < 5; i++) {
      s = act(playRound(s, { catch: true }), { type: 'nextRound' }, { catalog: homeOnly });
      expect(round(s).wordId.startsWith('home-things/')).toBe(true);
    }
    const empty = { packs: [] };
    expect(
      fail(playRound(s, { catch: true }), { type: 'nextRound' }, { catalog: empty }).code,
    ).toBe('NO_WORDS');
    expect(
      fail(playRound(s, { catch: true }), { type: 'nextRound' }, { catalog: undefined }).code,
    ).toBe('NO_CATALOG');
  });
});
