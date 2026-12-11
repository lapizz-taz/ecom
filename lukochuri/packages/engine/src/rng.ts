// mulberry32: a tiny, fast 32-bit seeded PRNG. The engine keeps its state inside GameState
// (rngState), so the same seed and the same actions always give the same game.

/** One step of mulberry32: returns [value in [0, 1), next state]. */
export function mulberry32Step(state: number): [number, number] {
  const next = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(next ^ (next >>> 15), 1 | next);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, next];
}

/** A seeded random function, as in the reference implementation. */
export function mulberry32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    const [value, next] = mulberry32Step(state);
    state = next;
    return value;
  };
}

/** A small helper around a mulberry32 state that can be written back to the game. */
export class Rng {
  constructor(public state: number) {}

  next(): number {
    const [value, next] = mulberry32Step(this.state);
    this.state = next;
    return value;
  }

  /** Integer in [0, n). */
  int(n: number): number {
    return Math.floor(this.next() * n);
  }

  /** A shuffled copy (Fisher-Yates). */
  shuffle<T>(items: readonly T[]): T[] {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      const tmp = out[i] as T;
      out[i] = out[j] as T;
      out[j] = tmp;
    }
    return out;
  }

  /** `count` distinct items chosen uniformly. */
  sample<T>(items: readonly T[], count: number): T[] {
    return this.shuffle(items).slice(0, count);
  }
}
