import { describe, expect, it } from 'vitest';
import { viewFor } from '../src';
import {
  act,
  civilians,
  fail,
  finishClues,
  imposters,
  revealAll,
  round,
  start,
  startWhere,
  T0,
  toVote,
  voteFor,
} from './helpers';

const online = { online: true };

describe('connections and pausing', () => {
  it('pauses with fewer than 3 connected players and resumes with a fresh timer', () => {
    let s = finishClues(revealAll(start(3, online)));
    expect(s.phaseEndsAt).toBe(T0 + 90_000);
    s = act(s, { type: 'playerDisconnected', playerId: 'p3' }, { now: T0 + 1000 });
    expect(s.paused).toBe(true);
    expect(s.phaseEndsAt).toBeUndefined();
    expect(viewFor(s, 'p1').paused).toBe(true);
    expect(fail(s, { type: 'endDiscussion' }).code).toBe('PAUSED');
    expect(fail(s, { type: 'timeUp' }).code).toBe('PAUSED');
    s = act(s, { type: 'playerReconnected', playerId: 'p3' }, { now: T0 + 5000 });
    expect(s.paused).toBe(false);
    expect(s.phaseEndsAt).toBe(T0 + 5000 + 90_000);
  });

  it('ignores repeated connection events and checks they come from the system', () => {
    const s = start(3, online);
    expect(act(s, { type: 'playerReconnected', playerId: 'p1' })).toEqual(s);
    expect(fail(s, { type: 'playerDisconnected', playerId: 'p1' }, { actorId: 'p1' }).code).toBe(
      'NOT_ALLOWED',
    );
    expect(fail(s, { type: 'playerDisconnected', playerId: 'zz' }).code).toBe('UNKNOWN_PLAYER');
  });

  it('the reveal waits only for connected players', () => {
    let s = start(4, online);
    s = act(s, { type: 'playerDisconnected', playerId: 'p4' });
    for (const id of ['p1', 'p2', 'p3']) s = act(s, { type: 'revealDone', playerId: id });
    expect(s.phase).toBe('clues');
  });

  it('skips a disconnected speaker', () => {
    let s = revealAll(start(4, online));
    const [first, second, third] = round(s).order as [string, string, string];
    s = act(s, { type: 'playerDisconnected', playerId: second });
    s = act(s, { type: 'nextClue' }, { actorId: first });
    expect(viewFor(s, null).round?.currentSpeakerId).toBe(third);
    // The current speaker dropping moves the turn on at once.
    s = act(s, { type: 'playerReconnected', playerId: second });
    s = act(s, { type: 'playerDisconnected', playerId: third });
    expect(viewFor(s, null).round?.currentSpeakerId).not.toBe(third);
  });

  it('the vote closes when every connected player has voted', () => {
    let s = toVote(start(5, online));
    s = act(s, { type: 'playerDisconnected', playerId: 'p5' });
    for (const [v, t] of [
      ['p1', 'p2'],
      ['p2', 'p1'],
      ['p3', 'p2'],
    ] as const) {
      s = act(s, { type: 'castVote', voterId: v, targetId: t });
    }
    expect(s.phase).toBe('vote');
    s = act(s, { type: 'castVote', voterId: 'p4', targetId: 'p2' });
    expect(s.phase).toBe('result');
    expect(round(s).eliminatedId).toBe('p2');
  });

  it('a disconnect can complete the vote', () => {
    let s = toVote(start(4, online));
    for (const [v, t] of [
      ['p1', 'p2'],
      ['p2', 'p1'],
      ['p3', 'p2'],
    ] as const) {
      s = act(s, { type: 'castVote', voterId: v, targetId: t });
    }
    s = act(s, { type: 'playerDisconnected', playerId: 'p4' });
    expect(s.phase).toBe('result');
  });
});

describe('late joiners', () => {
  it('watch the current round and play from the next', () => {
    let s = start(3, online);
    s = act(s, { type: 'addPlayer', id: 'late', name: 'Late' });
    const late = s.players.find((p) => p.id === 'late');
    expect(late?.spectator).toBe(true);
    expect(viewFor(s, 'late').me?.card).toEqual({ kind: 'spectator' });
    expect(round(s).order).not.toContain('late');
    s = revealAll(s);
    expect(s.phase).toBe('clues');
    expect(fail(s, { type: 'revealDone', playerId: 'late' }).code).toBe('WRONG_PHASE');
    s = toVote(start(3, online));
    s = act(s, { type: 'addPlayer', id: 'late', name: 'Late' });
    expect(fail(s, { type: 'castVote', voterId: 'late', targetId: 'p1' }).code).toBe(
      'UNKNOWN_PLAYER',
    );
    expect(fail(s, { type: 'castVote', voterId: 'p1', targetId: 'late' }).code).toBe(
      'INVALID_TARGET',
    );
    s = voteFor(s, imposters(s)[0] as string);
    s = act(act(s, { type: 'advance' }), { type: 'submitLastGasp', guess: 'x' });
    expect(round(s).deltas.late).toBeUndefined();
    s = act(s, { type: 'nextRound' });
    expect(s.players.find((p) => p.id === 'late')?.spectator).toBe(false);
    expect(round(s).order).toContain('late');
  });
});

describe('leaving mid-round', () => {
  it('an imposter leaving voids the round and deals a new one', () => {
    let s = revealAll(start(4, online));
    const imp = imposters(s)[0] as string;
    s = act(s, { type: 'removePlayer', playerId: imp }, { actorId: imp });
    expect(s.roundHistory).toHaveLength(1);
    expect(s.roundHistory[0]?.voided).toBe(true);
    expect(s.phase).toBe('reveal');
    expect(round(s).number).toBe(1);
    expect(round(s).index).toBe(1);
    expect(s.players.every((p) => p.score === 0)).toBe(true);
    expect(viewFor(s, 'p1').history[0]?.voided).toBe(true);
  });

  it('an imposter leaving with too few players left waits on the scoreboard', () => {
    let s = revealAll(startWhere(3, online, (x) => imposters(x)[0] === 'p1'));
    s = act(s, { type: 'removePlayer', playerId: 'p1' });
    expect(s.phase).toBe('scoreboard');
    expect(s.players.find((p) => p.isHost)?.id).toBe('p2');
    expect(fail(s, { type: 'nextRound' }).code).toBe('NOT_ENOUGH_PLAYERS');
  });

  it('a civilian leaving is taken out of the order', () => {
    let s = revealAll(start(5, online));
    const order = round(s).order;
    const speakerNow = order[1] as string;
    s = act(s, { type: 'nextClue' });
    const civ = civilians(s).find((id) => id !== speakerNow && id !== order[0]) as string;
    s = act(s, { type: 'removePlayer', playerId: civ });
    expect(round(s).order).not.toContain(civ);
    expect(viewFor(s, null).round?.currentSpeakerId).toBe(speakerNow);
    expect(s.phase).toBe('clues');
  });

  it('the current speaker leaving passes the turn and restarts the clue timer', () => {
    let s = revealAll(start(5, { ...online, settings: { clueTimerSec: 30 } }));
    const order = round(s).order;
    const first = order[0] as string;
    expect(imposters(s)).not.toContain(first); // imposterNeverFirst
    s = act(s, { type: 'removePlayer', playerId: first }, { now: T0 + 10_000 });
    expect(viewFor(s, null).round?.currentSpeakerId).toBe(order[1]);
    expect(s.phaseEndsAt).toBe(T0 + 40_000);
  });

  it('the last speaker of a clue round leaving starts the next clue round', () => {
    const opts = { ...online, settings: { clueRounds: 2 as const } };
    let s = revealAll(
      startWhere(5, opts, (x) => !imposters(x).includes(round(x).order[4] as string)),
    );
    const order = round(s).order;
    for (let i = 0; i < 4; i++) s = act(s, { type: 'nextClue' });
    const last = order[4] as string;
    s = act(s, { type: 'removePlayer', playerId: last });
    expect(round(s).clueTurn).toBe(4);
    expect(viewFor(s, null).round?.currentSpeakerId).toBe(order[0]);
    expect(viewFor(s, null).round?.clueRound).toBe(2);
  });

  it('the last speaker of the last clue round leaving starts the discussion', () => {
    const opts = { ...online, settings: { clueRounds: 1 as const } };
    let s = revealAll(
      startWhere(4, opts, (x) => !imposters(x).includes(round(x).order[3] as string)),
    );
    const order = round(s).order;
    for (let i = 0; i < 3; i++) s = act(s, { type: 'nextClue' });
    const last = order[3] as string;
    s = act(s, { type: 'removePlayer', playerId: last });
    expect(s.phase).toBe('discussion');
  });

  it('a civilian leaving during the vote takes their vote and the votes for them away', () => {
    let s = toVote(start(5, online));
    const [c1, c2] = civilians(s) as [string, string];
    const imp = imposters(s)[0] as string;
    s = act(s, { type: 'castVote', voterId: c1, targetId: imp });
    s = act(s, { type: 'castVote', voterId: imp, targetId: c2 });
    s = act(s, { type: 'removePlayer', playerId: c2 });
    expect(round(s).votes).toEqual({ [c1]: imp });
    expect(fail(s, { type: 'castVote', voterId: c1, targetId: imp }).code).toBe('ALREADY_VOTED');
    s = act(s, { type: 'castVote', voterId: imp, targetId: c1 });
    expect(s.phase).toBe('vote');
  });

  it('a tied candidate leaving during the revote decides it', () => {
    let s = toVote(start(5, online));
    const imp = imposters(s)[0] as string;
    const [c1, c2, c3, c4] = civilians(s) as [string, string, string, string];
    const plan: Record<string, string> = { [imp]: c1, [c1]: imp, [c2]: imp, [c3]: c1, [c4]: c2 };
    for (const [v, t] of Object.entries(plan))
      s = act(s, { type: 'castVote', voterId: v, targetId: t });
    expect(s.phase).toBe('revote');
    s = act(s, { type: 'removePlayer', playerId: c1 });
    expect(s.phase).toBe('result');
    expect(round(s).eliminatedId).toBe(imp);
  });

  it('pauses when a leave drops the room below 3', () => {
    let s = revealAll(start(3, online));
    const civ = civilians(s)[0] as string;
    s = act(s, { type: 'removePlayer', playerId: civ });
    expect(s.paused).toBe(true);
    s = act(s, { type: 'addPlayer', id: 'new', name: 'New' });
    expect(s.paused).toBe(true);
  });

  it('everyone leaving ends the game', () => {
    let s = start(3, online);
    for (const id of civilians(s)) s = act(s, { type: 'removePlayer', playerId: id });
    expect(s.paused).toBe(true);
    s = act(s, { type: 'removePlayer', playerId: imposters(s)[0] as string });
    expect(s.players).toEqual([]);
    expect(s.phase).toBe('scoreboard');
    let t = start(3, online);
    t = act(t, { type: 'endGame' });
    for (const id of ['p1', 'p2', 'p3']) t = act(t, { type: 'removePlayer', playerId: id });
    expect(t.phase).toBe('gameOver');
  });

  it('a civilian leaving on the result screen keeps the round', () => {
    let s = toVote(start(4, online));
    s = voteFor(s, imposters(s)[0] as string);
    const civ = civilians(s)[0] as string;
    s = act(s, { type: 'removePlayer', playerId: civ });
    expect(s.phase).toBe('result');
    s = act(act(s, { type: 'advance' }), { type: 'submitLastGasp', guess: 'x' });
    expect(round(s).deltas[civ]).toBeUndefined();
  });
});

describe('Ghost Round', () => {
  const ghost = { online: true, settings: { mode: 'ghostRound' as const, clueRounds: 2 as const } };

  it('everyone types at once; clues show together when all are in', () => {
    let s = revealAll(start(4, ghost));
    const v0 = viewFor(s, 'p1');
    expect(v0.round?.currentSpeakerId).toBeNull();
    expect(v0.round?.clueTurnsTotal).toBe(2);
    s = act(s, { type: 'submitClue', playerId: 'p1', text: 'warm' }, { actorId: 'p1' });
    expect(fail(s, { type: 'submitClue', playerId: 'p1', text: 'again' }).code).toBe(
      'ALREADY_DONE',
    );
    s = act(s, { type: 'submitClue', playerId: 'p2', text: 'metal' }, { actorId: 'p2' });
    const forP3 = viewFor(s, 'p3').round?.clues ?? [];
    expect(forP3.map((c) => c.text)).toEqual([null, null]);
    expect(forP3.every((c) => c.hidden)).toBe(true);
    const forP1 = viewFor(s, 'p1').round?.clues ?? [];
    expect(forP1.map((c) => c.text)).toEqual(['warm', null]);
    expect(viewFor(s, 'p1').me?.hasSubmittedClue).toBe(true);
    s = act(s, { type: 'submitClue', playerId: 'p3', text: 'shiny' });
    s = act(s, { type: 'submitClue', playerId: 'p4', text: 'round' });
    expect(viewFor(s, 'p2').round?.clueRound).toBe(2);
    expect((viewFor(s, 'p3').round?.clues ?? []).map((c) => c.text)).toEqual([
      'warm',
      'metal',
      'shiny',
      'round',
    ]);
    for (const id of ['p1', 'p2', 'p3', 'p4'])
      s = act(s, { type: 'submitClue', playerId: id, text: 'x' });
    expect(s.phase).toBe('discussion');
  });

  it('the timer reveals what is in', () => {
    let s = revealAll(
      start(3, { online: true, settings: { mode: 'ghostRound', clueTimerSec: 30, clueRounds: 1 } }),
    );
    s = act(s, { type: 'submitClue', playerId: 'p1', text: 'warm' });
    s = act(s, { type: 'timeUp' }, { now: T0 + 30_000 });
    expect(s.phase).toBe('discussion');
    expect(viewFor(s, 'p2').round?.clues.map((c) => c.text)).toEqual(['warm']);
  });

  it('the host can move on early; leaving players do not hold it up', () => {
    let s = revealAll(startWhere(4, ghost, (x) => !imposters(x).includes('p4')));
    s = act(s, { type: 'nextClue' });
    expect(round(s).clueTurn).toBe(1);
    expect(round(s).clues).toEqual([]);
    for (const id of ['p1', 'p2', 'p3'])
      s = act(s, { type: 'submitClue', playerId: id, text: 'y' });
    s = act(s, { type: 'removePlayer', playerId: 'p4' });
    expect(s.phase).toBe('discussion');
  });
});
