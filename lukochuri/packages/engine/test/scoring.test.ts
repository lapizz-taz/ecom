import { describe, expect, it } from 'vitest';
import { computeDeltas, topBy } from '../src';
import { act, civilians, imposters, round, start, toVote, voteAll, voteFor } from './helpers';

function deltasOf(s: ReturnType<typeof start>) {
  return round(s).deltas;
}

describe('scoring table', () => {
  it('caught + Last Gasp wrong: civilians +2, imposter 0', () => {
    let s = toVote(start(4));
    const imp = imposters(s)[0] as string;
    s = act(act(voteFor(s, imp), { type: 'advance' }), { type: 'submitLastGasp', guess: 'wrong' });
    for (const c of civilians(s)) expect(deltasOf(s)[c]).toBe(2);
    expect(deltasOf(s)[imp]).toBe(0);
    expect(s.players.find((p) => p.id === imp)?.score).toBe(0);
  });

  it('caught + Last Gasp right: civilians +1, imposter +2', () => {
    let s = toVote(start(4));
    const imp = imposters(s)[0] as string;
    s = act(voteFor(s, imp), { type: 'advance' });
    s = act(s, { type: 'submitLastGasp', guess: round(s).word.en });
    for (const c of civilians(s)) expect(deltasOf(s)[c]).toBe(1);
    expect(deltasOf(s)[imp]).toBe(2);
    const p = s.players.find((x) => x.id === imp);
    expect(p?.stats.imposterPoints).toBe(2);
  });

  it('not caught: imposter +3, civilians who voted for the imposter +1', () => {
    let s = toVote(start(5));
    const imp = imposters(s)[0] as string;
    const [c1, c2, c3, c4] = civilians(s) as [string, string, string, string];
    // c1 is eliminated (3 votes); c2 votes for the imposter.
    const plan: Record<string, string> = { [imp]: c1, [c1]: c2, [c2]: imp, [c3]: c1, [c4]: c1 };
    s = act(
      voteAll(s, (v) => plan[v] as string),
      { type: 'advance' },
    );
    expect(round(s).eliminatedId).toBe(c1);
    expect(deltasOf(s)).toEqual({ [imp]: 3, [c1]: 0, [c2]: 1, [c3]: 0, [c4]: 0 });
    expect(s.players.find((p) => p.id === c2)?.stats.correctVotes).toBe(1);
    expect(s.players.find((p) => p.id === c1)?.stats.correctVotes).toBe(0);
  });

  it('a tie: the imposter survives with +3', () => {
    let s = toVote(start(4));
    const plan: Record<string, string> = { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p2' };
    s = voteAll(s, (v) => plan[v] as string);
    s = voteAll(s, (v) => plan[v] as string);
    s = act(s, { type: 'advance' });
    expect(round(s).eliminatedId).toBeNull();
    expect(deltasOf(s)[imposters(s)[0] as string]).toBe(3);
  });

  it('a caught imposter in blind mode has no Last Gasp: civilians +2', () => {
    let s = toVote(start(4, { settings: { mode: 'blind' } }));
    const imp = imposters(s)[0] as string;
    s = act(voteFor(s, imp), { type: 'advance' });
    expect(s.phase).toBe('scoreboard');
    for (const c of civilians(s)) expect(deltasOf(s)[c]).toBe(2);
    expect(deltasOf(s)[imp]).toBe(0);
  });

  it('two imposters are resolved one by one against the single vote', () => {
    let s = toVote(start(7, { settings: { mode: 'doubleTrouble' } }));
    const [a, b] = imposters(s) as [string, string];
    const civs = civilians(s);
    // Everyone votes a, except one civilian who votes b and a votes for a civilian.
    const lone = civs[0] as string;
    s = voteAll(s, (v) => (v === a ? lone : v === lone ? b : a));
    expect(round(s).eliminatedId).toBe(a);
    s = act(act(s, { type: 'advance' }), { type: 'submitLastGasp', guess: 'no idea' });
    const d = deltasOf(s);
    expect(d[a]).toBe(0);
    expect(d[b]).toBe(3);
    expect(d[lone]).toBe(2 + 1);
    for (const c of civs.slice(1)) expect(d[c]).toBe(2);
  });

  it('two imposters, neither caught: +3 each', () => {
    let s = toVote(start(7, { settings: { imposterCount: 2 } }));
    const [a, b] = imposters(s) as [string, string];
    const victim = civilians(s)[0] as string;
    s = voteAll(s, (v) => (v === victim ? a : victim));
    s = act(s, { type: 'advance' });
    expect(deltasOf(s)[a]).toBe(3);
    expect(deltasOf(s)[b]).toBe(3);
    expect(deltasOf(s)[victim]).toBe(1);
  });

  it('computeDeltas ignores players who left', () => {
    let s = toVote(start(4));
    const imp = imposters(s)[0] as string;
    s = voteFor(s, imp);
    const without = { ...s, players: s.players.filter((p) => p.id !== imp) };
    const d = computeDeltas(without, round(s));
    expect(d[imp]).toBeUndefined();
  });
});

describe('awards', () => {
  it('picks everyone tied for the top, and nobody when the top is 0', () => {
    const items = [
      { id: 'a', n: 3 },
      { id: 'b', n: 3 },
      { id: 'c', n: 1 },
    ];
    expect(topBy(items, (i) => i.n)).toEqual({ ids: ['a', 'b'], value: 3 });
    expect(topBy(items, () => 0)).toEqual({ ids: [], value: 0 });
    expect(topBy([], () => 1)).toEqual({ ids: [], value: 0 });
  });
});
