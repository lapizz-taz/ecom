import { describe, expect, it } from 'vitest';
import { mulberry32, mulberry32Step, Rng } from '../src';

describe('mulberry32', () => {
  it('is deterministic for a seed and stays in [0, 1)', () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    const values = Array.from({ length: 1000 }, () => a());
    expect(values).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(new Set(values).size).toBeGreaterThan(990);
  });

  it('gives different sequences for different seeds', () => {
    expect(mulberry32(1)()).not.toEqual(mulberry32(2)());
  });

  it('matches the stepping form', () => {
    const f = mulberry32(99);
    const [v1, s1] = mulberry32Step(99);
    const [v2] = mulberry32Step(s1);
    expect([f(), f()]).toEqual([v1, v2]);
  });
});

describe('Rng', () => {
  it('shuffles into a permutation without touching the input', () => {
    const rng = new Rng(5);
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const out = rng.shuffle(input);
    expect(out.slice().sort()).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('int and sample stay in range and sample has no repeats', () => {
    const rng = new Rng(11);
    for (let i = 0; i < 500; i++) {
      const n = rng.int(6);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(6);
    }
    const picked = rng.sample(['a', 'b', 'c', 'd'], 2);
    expect(new Set(picked).size).toBe(2);
  });

  it('is roughly uniform', () => {
    const rng = new Rng(123);
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < 40000; i++) counts[rng.int(4)]! += 1;
    for (const c of counts) expect(Math.abs(c - 10000)).toBeLessThan(500);
  });
});
