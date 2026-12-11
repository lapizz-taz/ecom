import { describe, expect, it } from 'vitest';
import { MAX_IMPOSTER_STREAK } from '../src';
import { act, imposters, playRound, start } from './helpers';

describe('imposter fairness', () => {
  it('nobody is imposter more than 2 rounds in a row, over 1,000 seeded games', () => {
    let rounds = 0;
    const times = new Map<string, number>();
    for (let seed = 0; seed < 1000; seed++) {
      const players = 3 + (seed % 6);
      const settings = seed % 5 === 0 ? { mode: 'chaos' as const } : {};
      let s = start(players, { seed, settings: { rounds: 'endless', ...settings } });
      const streak = new Map<string, number>();
      for (let r = 0; r < 12; r++) {
        const imps = imposters(s);
        for (const p of s.players) {
          const n = imps.includes(p.id) ? (streak.get(p.id) ?? 0) + 1 : 0;
          streak.set(p.id, n);
          expect(n).toBeLessThanOrEqual(MAX_IMPOSTER_STREAK);
        }
        if (players === 4 && !settings.mode) {
          for (const id of imps) times.set(id, (times.get(id) ?? 0) + 1);
        }
        rounds++;
        s = act(playRound(s, { catch: r % 2 === 0 }), { type: 'nextRound' });
      }
    }
    expect(rounds).toBe(12_000);
    // With 4 players everyone is imposter about a quarter of the time.
    const counts = [...times.values()];
    const total = counts.reduce((a, b) => a + b, 0);
    for (const c of counts) expect(Math.abs(c / total - 0.25)).toBeLessThan(0.03);
  }, 120_000);
});
