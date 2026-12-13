// Scoring (spec section 2.8). Each imposter is resolved on its own against the one vote result.

import type { GameState, Round } from './types';

/**
 * Points for one round:
 * - Imposter caught, Last Gasp wrong (or no Last Gasp): each civilian +2, that imposter 0.
 * - Imposter caught, Last Gasp right: each civilian +1, that imposter +2.
 * - Imposter not caught: that imposter +3; each civilian who voted for them +1.
 */
export function computeDeltas(s: GameState, round: Round): Record<string, number> {
  const present = new Set(s.players.filter((p) => !p.spectator).map((p) => p.id));
  const imposters = round.imposterIds.filter((id) => present.has(id));
  const civilians = [...present].filter((id) => !round.imposterIds.includes(id));
  const deltas: Record<string, number> = {};
  for (const id of present) deltas[id] = 0;
  const add = (id: string, n: number) => {
    deltas[id] = (deltas[id] ?? 0) + n;
  };

  for (const imposter of imposters) {
    if (imposter === round.eliminatedId) {
      const guessed = round.lastGaspCorrect === true;
      for (const c of civilians) add(c, guessed ? 1 : 2);
      add(imposter, guessed ? 2 : 0);
    } else {
      add(imposter, 3);
      for (const c of civilians) if (round.votes[c] === imposter) add(c, 1);
    }
  }
  return deltas;
}

/** Applies a round's points and stats to the players. */
export function scoreRound(s: GameState, round: Round): void {
  if (round.answerOnly) {
    // Shown without a vote: nobody earns or loses anything.
    round.deltas = Object.fromEntries(s.players.filter((p) => !p.spectator).map((p) => [p.id, 0]));
    return;
  }
  round.deltas = computeDeltas(s, round);
  for (const p of s.players) {
    const delta = round.deltas[p.id] ?? 0;
    p.score += delta;
    if (round.imposterIds.includes(p.id)) {
      p.stats.imposterPoints += delta;
    } else {
      const vote = round.votes[p.id];
      if (vote && round.imposterIds.includes(vote)) p.stats.correctVotes += 1;
    }
  }
}

export interface Award {
  ids: string[];
  value: number;
}

/** Highest value of `pick` among players (ids of everyone tied); none when the best is 0. */
export function topBy<T extends { id: string }>(items: T[], pick: (item: T) => number): Award {
  const value = Math.max(0, ...items.map(pick));
  return { ids: value > 0 ? items.filter((i) => pick(i) === value).map((i) => i.id) : [], value };
}
