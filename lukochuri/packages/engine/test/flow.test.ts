import { describe, expect, it } from 'vitest';
import { viewFor } from '../src';
import {
  act,
  civilians,
  fail,
  finishClues,
  imposters,
  lobby,
  revealAll,
  round,
  start,
  T0,
  toVote,
  voteAll,
  voteFor,
} from './helpers';

describe('secret reveal', () => {
  it('moves to clues once everyone has seen their card', () => {
    let s = start(4);
    const order = round(s).order;
    s = act(s, { type: 'revealDone', playerId: order[0] as string });
    expect(s.phase).toBe('reveal');
    expect(fail(s, { type: 'revealDone', playerId: order[0] as string }).code).toBe('ALREADY_DONE');
    for (const id of order.slice(1)) s = act(s, { type: 'revealDone', playerId: id });
    expect(s.phase).toBe('clues');
  });

  it('checks who may reveal', () => {
    const s = start(3);
    expect(fail(s, { type: 'revealDone', playerId: 'p2' }, { actorId: 'p1' }).code).toBe(
      'NOT_ALLOWED',
    );
    expect(fail(s, { type: 'revealDone', playerId: 'zz' }).code).toBe('UNKNOWN_PLAYER');
    expect(
      act(s, { type: 'revealDone', playerId: 'p2' }, { actorId: 'p2' }).round?.revealed,
    ).toEqual(['p2']);
    expect(fail(lobby(3), { type: 'revealDone', playerId: 'p1' }).code).toBe('WRONG_PHASE');
  });
});

describe('clue rounds', () => {
  it('goes through every player for each clue round in order, then discussion', () => {
    let s = revealAll(start(3, { settings: { clueRounds: 2 } }));
    const order = round(s).order;
    const speakers: string[] = [];
    while (s.phase === 'clues') {
      speakers.push(viewFor(s, null).round?.currentSpeakerId as string);
      s = act(s, { type: 'nextClue' });
    }
    expect(speakers).toEqual([...order, ...order]);
    expect(s.phase).toBe('discussion');
    expect(round(s).clues.map((c) => c.round)).toEqual([1, 1, 1, 2, 2, 2]);
  });

  it('lets the speaker type a clue on their turn only, cleaned and cut to 40 characters', () => {
    let s = revealAll(start(3, { settings: { clueRounds: 1 } }));
    const [first, second] = round(s).order as [string, string];
    expect(fail(s, { type: 'submitClue', playerId: second, text: 'hot' }).code).toBe(
      'NOT_YOUR_TURN',
    );
    expect(fail(s, { type: 'submitClue', playerId: first, text: '  ' }).code).toBe('EMPTY_CLUE');
    expect(
      fail(s, { type: 'submitClue', playerId: first, text: 'x' }, { actorId: second }).code,
    ).toBe('NOT_ALLOWED');
    expect(fail(s, { type: 'submitClue', playerId: 'zz', text: 'x' }).code).toBe('UNKNOWN_PLAYER');
    s = act(s, { type: 'submitClue', playerId: first, text: `<b>steam</b> ${'a'.repeat(60)}` });
    const clue = round(s).clues[0];
    expect(clue?.text?.startsWith('steam a')).toBe(true);
    expect(Array.from(clue?.text ?? '').length).toBe(40);
    expect(viewFor(s, null).round?.currentSpeakerId).toBe(second);
  });

  it('next clue: the speaker or the host, not others', () => {
    const s = revealAll(start(4));
    const speaker = round(s).order[0] as string;
    const host = 'p1';
    const bystander = round(s).order.find((id) => id !== speaker && id !== host) as string;
    expect(act(s, { type: 'nextClue' }, { actorId: speaker }).round?.clueTurn).toBe(1);
    expect(act(s, { type: 'nextClue' }, { actorId: host }).round?.clueTurn).toBe(1);
    expect(fail(s, { type: 'nextClue' }, { actorId: bystander }).code).toBe('NOT_ALLOWED');
  });

  it('the host can skip to discussion', () => {
    const s = revealAll(start(3));
    expect(act(s, { type: 'startDiscussion' }).phase).toBe('discussion');
    expect(fail(s, { type: 'startDiscussion' }, { actorId: 'p2' }).code).toBe('NOT_ALLOWED');
  });

  it('runs the per-turn timer', () => {
    let s = revealAll(start(3, { settings: { clueTimerSec: 15, clueRounds: 1 } }));
    expect(s.phaseEndsAt).toBe(T0 + 15_000);
    expect(fail(s, { type: 'timeUp' }, { now: T0 + 14_999 }).code).toBe('TIMER_NOT_DONE');
    expect(fail(s, { type: 'timeUp' }, { now: T0 + 20_000, actorId: 'p1' }).code).toBe(
      'NOT_ALLOWED',
    );
    s = act(s, { type: 'timeUp' }, { now: T0 + 15_000 });
    expect(round(s).clueTurn).toBe(1);
    expect(s.phaseEndsAt).toBe(T0 + 30_000);
    expect(round(s).clues).toHaveLength(1);
  });

  it('has no timer when the clue timer is off', () => {
    const s = revealAll(start(3));
    expect(s.phaseEndsAt).toBeUndefined();
    expect(fail(s, { type: 'timeUp' }).code).toBe('TIMER_NOT_DONE');
  });
});

describe('discussion', () => {
  it('runs its timer and moves to the vote when it ends or is skipped', () => {
    let s = finishClues(revealAll(start(3)));
    expect(s.phase).toBe('discussion');
    expect(s.phaseEndsAt).toBe(T0 + 90_000);
    expect(act(s, { type: 'endDiscussion' }).phase).toBe('vote');
    expect(fail(s, { type: 'endDiscussion' }, { actorId: 'p3' }).code).toBe('NOT_ALLOWED');
    s = act(s, { type: 'timeUp' }, { now: T0 + 90_000 });
    expect(s.phase).toBe('vote');
    expect(s.phaseEndsAt).toBeUndefined();
  });

  it('has no timer when discussion is off', () => {
    const s = finishClues(revealAll(start(3, { settings: { discussionSec: 0 } })));
    expect(s.phase).toBe('discussion');
    expect(s.phaseEndsAt).toBeUndefined();
  });
});

describe('voting', () => {
  it('rejects self votes, double votes and unknown players', () => {
    const s = toVote(start(4));
    expect(fail(s, { type: 'castVote', voterId: 'p1', targetId: 'p1' }).code).toBe('SELF_VOTE');
    expect(fail(s, { type: 'castVote', voterId: 'p1', targetId: 'zz' }).code).toBe(
      'INVALID_TARGET',
    );
    expect(fail(s, { type: 'castVote', voterId: 'zz', targetId: 'p1' }).code).toBe(
      'UNKNOWN_PLAYER',
    );
    expect(
      fail(s, { type: 'castVote', voterId: 'p1', targetId: 'p2' }, { actorId: 'p2' }).code,
    ).toBe('NOT_ALLOWED');
    const once = act(s, { type: 'castVote', voterId: 'p1', targetId: 'p2' }, { actorId: 'p1' });
    expect(fail(once, { type: 'castVote', voterId: 'p1', targetId: 'p3' }).code).toBe(
      'ALREADY_VOTED',
    );
  });

  it('eliminates the player with the most votes', () => {
    let s = toVote(start(4));
    s = voteFor(s, 'p3');
    expect(s.phase).toBe('result');
    expect(round(s).eliminatedId).toBe('p3');
  });

  it('a tie goes to one revote among the tied players only', () => {
    let s = toVote(start(4));
    // p1->p2, p2->p1, p3->p1, p4->p2: tie between p1 and p2.
    const plan: Record<string, string> = { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p2' };
    s = voteAll(s, (v) => plan[v] as string);
    expect(s.phase).toBe('revote');
    expect(round(s).revoteCandidates?.slice().sort()).toEqual(['p1', 'p2']);
    expect(round(s).firstVotes).toEqual(plan);
    expect(fail(s, { type: 'castVote', voterId: 'p1', targetId: 'p3' }).code).toBe(
      'INVALID_TARGET',
    );
    s = voteAll(s, (v) => (v === 'p1' ? 'p2' : 'p1'));
    expect(s.phase).toBe('result');
    expect(round(s).eliminatedId).toBe('p1');
  });

  it('a second tie means nobody is eliminated', () => {
    let s = toVote(start(4));
    const plan: Record<string, string> = { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p2' };
    s = voteAll(s, (v) => plan[v] as string);
    s = voteAll(s, (v) => plan[v] as string);
    expect(s.phase).toBe('result');
    expect(round(s).eliminatedId).toBeNull();
  });

  it('everyone voting for one person eliminates them', () => {
    let s = toVote(start(5));
    s = voteFor(s, 'p5');
    expect(round(s).eliminatedId).toBe('p5');
    expect(Object.values(round(s).votes).filter((t) => t === 'p5')).toHaveLength(4);
  });

  it('closes when the vote timer ends: missing votes are no vote', () => {
    let s = toVote(start(4, { online: true }));
    expect(s.phaseEndsAt).toBe(T0 + 60_000);
    s = act(s, { type: 'castVote', voterId: 'p1', targetId: 'p3' });
    s = act(s, { type: 'timeUp' }, { now: T0 + 60_000 });
    expect(s.phase).toBe('result');
    expect(round(s).eliminatedId).toBe('p3');
  });

  it('nobody voting before the timer ends eliminates nobody', () => {
    let s = toVote(start(4, { online: true }));
    s = act(s, { type: 'timeUp' }, { now: T0 + 60_000 });
    expect(round(s).eliminatedId).toBeNull();
  });

  it('a revote that times out with a tie eliminates nobody', () => {
    let s = toVote(start(4, { online: true }));
    const plan: Record<string, string> = { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p2' };
    s = voteAll(s, (v) => plan[v] as string);
    expect(s.phase).toBe('revote');
    s = act(s, { type: 'timeUp' }, { now: T0 + 60_000 });
    expect(round(s).eliminatedId).toBeNull();
  });

  it('quick mode: the host enters the result', () => {
    const s = toVote(start(4));
    const imp = imposters(s)[0] as string;
    const decided = act(s, { type: 'decideVote', targetId: imp });
    expect(decided.phase).toBe('result');
    expect(round(decided).eliminatedId).toBe(imp);
    expect(round(act(s, { type: 'decideVote', targetId: null })).eliminatedId).toBeNull();
    expect(fail(s, { type: 'decideVote', targetId: 'zz' }).code).toBe('INVALID_TARGET');
    expect(fail(s, { type: 'decideVote', targetId: imp }, { actorId: 'p2' }).code).toBe(
      'NOT_ALLOWED',
    );
  });
});

describe('result and Last Gasp', () => {
  function caught(settings = {}) {
    let s = toVote(start(4, { settings }));
    s = voteFor(s, imposters(s)[0] as string);
    return s;
  }

  it('a caught imposter gets a Last Gasp with a 20 second timer', () => {
    let s = act(caught(), { type: 'advance' });
    expect(s.phase).toBe('lastGasp');
    expect(s.phaseEndsAt).toBe(T0 + 20_000);
    const imp = imposters(s)[0] as string;
    expect(viewFor(s, imp).me?.canGuess).toBe(true);
    expect(viewFor(s, civilians(s)[0] as string).me?.canGuess).toBe(false);
    const civ = civilians(s)[0] as string;
    expect(fail(s, { type: 'submitLastGasp', guess: 'x' }, { actorId: civ }).code).toBe(
      'NOT_ALLOWED',
    );
    expect(fail(s, { type: 'submitLastGasp', guess: 'x', playerId: civ }).code).toBe('NOT_ALLOWED');
    s = act(s, { type: 'submitLastGasp', guess: round(s).word.bn! }, { actorId: imp });
    expect(s.phase).toBe('scoreboard');
    expect(round(s).lastGaspCorrect).toBe(true);
  });

  it('the Last Gasp timer running out counts as a wrong guess', () => {
    let s = act(caught(), { type: 'advance' });
    s = act(s, { type: 'timeUp' }, { now: T0 + 20_000 });
    expect(s.phase).toBe('scoreboard');
    expect(round(s).lastGaspCorrect).toBe(false);
  });

  it('accepts aliases', () => {
    let s = act(caught(), { type: 'advance' });
    const alias = round(s).word.aliases?.[0] ?? round(s).word.en.toUpperCase();
    s = act(s, { type: 'submitLastGasp', guess: `${alias}!` });
    expect(round(s).lastGaspCorrect).toBe(true);
  });

  it('no Last Gasp when it is off, when a civilian goes, or in blind mode', () => {
    expect(act(caught({ lastGasp: false }), { type: 'advance' }).phase).toBe('scoreboard');
    expect(act(caught({ mode: 'blind' }), { type: 'advance' }).phase).toBe('scoreboard');
    let s = toVote(start(4));
    s = voteFor(s, civilians(s)[0] as string);
    expect(act(s, { type: 'advance' }).phase).toBe('scoreboard');
    expect(fail(s, { type: 'advance' }, { actorId: 'p2' }).code).toBe('NOT_ALLOWED');
  });
});

describe('rounds and the end of the game', () => {
  it('ends after the chosen number of rounds', () => {
    let s = start(3, { settings: { rounds: 3 } });
    for (let i = 1; i <= 3; i++) {
      expect(round(s).number).toBe(i);
      s = toVote(s);
      s = voteFor(s, imposters(s)[0] as string);
      s = act(s, { type: 'advance' });
      s = act(s, { type: 'submitLastGasp', guess: 'wrong' });
      expect(s.roundsPlayed).toBe(i);
      s = act(s, { type: 'nextRound' });
    }
    expect(s.phase).toBe('gameOver');
    expect(s.roundHistory).toHaveLength(3);
    expect(fail(s, { type: 'nextRound' }).code).toBe('WRONG_PHASE');
  });

  it('endless keeps going until the host ends it', () => {
    let s = start(3, { settings: { rounds: 'endless' } });
    for (let i = 0; i < 12; i++) {
      s = toVote(s);
      s = voteFor(s, civilians(s)[0] as string);
      s = act(act(s, { type: 'advance' }), { type: 'nextRound' });
    }
    expect(s.phase).toBe('reveal');
    expect(fail(s, { type: 'endGame' }, { actorId: 'p2' }).code).toBe('NOT_ALLOWED');
    s = act(s, { type: 'endGame' });
    expect(s.phase).toBe('gameOver');
    expect(s.roundHistory.at(-1)?.voided).toBe(true);
    expect(fail(lobby(3), { type: 'endGame' }).code).toBe('WRONG_PHASE');
  });

  it('play again returns to the lobby with scores reset', () => {
    let s = start(3, { settings: { rounds: 3 } });
    s = act(s, { type: 'endGame' });
    expect(fail(s, { type: 'playAgain' }, { actorId: 'p3' }).code).toBe('NOT_ALLOWED');
    s = act(s, { type: 'playAgain' });
    expect(s.phase).toBe('lobby');
    expect(s.players.every((p) => p.score === 0 && p.stats.timesImposter === 0)).toBe(true);
    expect(s.roundHistory).toEqual([]);
    expect(act(s, { type: 'startGame' }).phase).toBe('reveal');
  });

  it('the end screen names the MVP, Best Liar and Sharp Eye', () => {
    let s = start(4, { seed: 3, settings: { rounds: 3 } });
    while (s.phase !== 'gameOver') {
      s = toVote(s);
      s = voteFor(
        s,
        s.roundsPlayed % 2 === 0 ? (civilians(s)[0] as string) : (imposters(s)[0] as string),
      );
      s = act(s, { type: 'advance' });
      if (s.phase === 'lastGasp') s = act(s, { type: 'submitLastGasp', guess: 'no' });
      s = act(s, { type: 'nextRound' });
    }
    const summary = viewFor(s, 'p1').summary;
    expect(summary).not.toBeNull();
    const best = Math.max(...s.players.map((p) => p.score));
    expect(summary?.mvpIds).toEqual(s.players.filter((p) => p.score === best).map((p) => p.id));
    const liar = Math.max(...s.players.map((p) => p.stats.imposterPoints));
    expect(summary?.bestLiarIds).toEqual(
      s.players.filter((p) => p.stats.imposterPoints === liar).map((p) => p.id),
    );
    const eye = Math.max(...s.players.map((p) => p.stats.correctVotes));
    expect(summary?.sharpEyeIds.slice().sort()).toEqual(
      s.players
        .filter((p) => p.stats.correctVotes === eye)
        .map((p) => p.id)
        .sort(),
    );
    expect(summary?.players.map((p) => p.score)).toEqual(
      s.players.map((p) => p.score).sort((a, b) => b - a),
    );
  });
});

describe('showAnswer (one phone, talk it out)', () => {
  it('goes from the clues straight to the result: the answer shown, nobody out, no points', () => {
    const s = revealAll(start(5, { settings: { imposterCount: 2 } }));
    expect(s.phase).toBe('clues');
    const shown = act(s, { type: 'showAnswer' });
    expect(shown.phase).toBe('result');
    expect(round(shown).eliminatedId).toBeNull();
    expect(round(shown).answerOnly).toBe(true);
    const outcome = viewFor(shown, null).round?.outcome;
    expect(outcome?.imposterIds.slice().sort()).toEqual(imposters(s).slice().sort());
    expect(outcome?.word).toBeTruthy();
    const scored = act(shown, { type: 'advance' });
    expect(scored.phase).toBe('scoreboard');
    expect(scored.players.every((p) => p.score === 0)).toBe(true);
    expect(scored.roundsPlayed).toBe(1);
    expect(act(scored, { type: 'nextRound' }).phase).toBe('reveal');
  });

  it('works from discussion and vote too, but not before everyone has seen their card', () => {
    const clues = revealAll(start(4));
    const discussion = act(clues, { type: 'startDiscussion' });
    expect(act(discussion, { type: 'showAnswer' }).phase).toBe('result');
    const vote = act(discussion, { type: 'endDiscussion' });
    expect(act(vote, { type: 'showAnswer' }).phase).toBe('result');
    expect(fail(start(4), { type: 'showAnswer' }).code).toBe('WRONG_PHASE');
    expect(fail(clues, { type: 'showAnswer' }, { actorId: 'p2' }).code).toBe('NOT_ALLOWED');
  });
});
